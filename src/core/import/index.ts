import { randomUUID } from 'node:crypto'
import { lstat, readFile, readdir, rm } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import mammoth from 'mammoth'
import type { Identity, Profile, Proposal } from '../../shared/types'
import type { ModelRunOptions, ModelService } from '../models/types'
import { extractPdf } from '../pdf'
import { buildPromptContext } from '../prompts'
import { ProposalStore, TARGET_FORMATS_APPENDIX, type ApprovalResult, type ProposalInput, type ProposalRecord } from '../proposals'
import { safeId, serializeWorkspace } from '../proposals/storage'
import { parseBody } from '../resume/parse'
import { contactItems, isResumeEmail, isResumePhone, splitTemplate } from '../resume/template'
import type { Workspace } from '../workspace'
import { readJson, readJsonIfExists, writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { readBaseSelection, versionPath, type ResumeMeta, type ResumeVersion, type StoredResumeImport } from './base'
import { cleanText, deriveIdentity, sourceFinder, withModelFactIds } from './resume-source'
import { identityCandidates } from './seed-proposals'
import { extractNumbers } from './seed'

export { proposeSeedImport } from './seed-proposals'
export type { BaseCheck, ResumeMeta, ResumeVersion, StoredResumeImport } from './base'
export { loadSeed } from './seed'

type ModelImport = Pick<StoredResumeImport, 'header' | 'footer_lines' | 'base_body' | 'identity' | 'proposals' | 'warnings'>
type ImportRunOptions = Pick<ModelRunOptions, 'signal' | 'onLog' | 'timeoutMs'>

export interface UploadOptions extends ImportRunOptions {
  resumeId?: string
  name?: string
  isBase?: boolean
}

export interface ImportResult {
  meta: ResumeMeta
  version: ResumeVersion
  approval: ApprovalResult
  questions: string[]
  warnings: string[]
  diff?: string
}

function identityKey(target: string, identity: Identity): string {
  const match = /^identity\.roles\[org=(.+)\]\.(title|dates)$/.exec(target)
  if (!match) return target
  const positions = identity.roles.flatMap((role, index) => role.org === match[1] ? [index] : [])
  return positions.length === 1 ? 'identity.roles[' + positions[0] + '].' + match[2] : target
}

function contradiction(current: string, quote: string): boolean {
  const normalize = (value: string): string => cleanText(value).toLowerCase().replace(/[.!?]+$/, '')
  const before = normalize(current)
  const after = normalize(quote)
  const maskNumber = (value: string): string => value.replace(/\d[\d,.]*\+?/g, '#')
  const differentNumber = (a: string, b: string): boolean => {
    const left = extractNumbers(a)
    const right = extractNumbers(b)
    return left.length === right.length && left.filter((number, index) => right[index] !== number).length === 1
  }
  const negative = /\b(?:not|never|no longer)\s+/g
  return (maskNumber(before) === maskNumber(after) && differentNumber(before, after)) ||
    (before !== after && before.replace(negative, '') === after.replace(negative, ''))
}

function supportingText(proposal: Proposal, find: (value: string) => string | undefined): string | undefined {
  if (proposal.fact) return proposal.fact.source.quote
  if (proposal.after === null) return undefined
  if (proposal.action === 'update_identity' && proposal.target !== 'identity.roles') return proposal.after
  if (proposal.action !== 'add_skill' && proposal.target !== 'identity.roles') return undefined
  const value = proposal.after
  if (proposal.action === 'add_skill' && !/^[{"]/.test(value.trimStart())) return value
  try {
    const parsed = JSON.parse(value) as { org?: string; title?: string; dates?: string; skill?: string; competency?: string } | string | null
    if (typeof parsed === 'string') return parsed
    if (proposal.action === 'add_skill') {
      const name = parsed?.skill ?? parsed?.competency
      return typeof name === 'string' ? name : undefined
    }
    const fields = [parsed?.org, parsed?.title, parsed?.dates]
    if (fields.every((field): field is string => typeof field === 'string' && !!find(field))) {
      return fields.join(' ')
    }
  } catch {
    return undefined
  }
  return undefined
}

function filterProposals(
  model: Proposal[], deterministic: ProposalInput[], identity: Identity, profile: Profile,
  findQuote: (quote: string) => string | undefined, fileName: string, latex: boolean
): ProposalInput[] {
  const changes = new Set(deterministic.map(({ target }) => identityKey(target, identity)))
  const byId = new Map(profile.facts.map((fact) => ['fact:' + fact.id, fact]))
  const seen = new Set<string>()
  const output: ProposalInput[] = []
  for (const proposal of model) {
    const { action, target } = proposal
    if (!['update_identity', 'add_fact', 'update_fact', 'archive_fact', 'add_skill'].includes(action)) continue
    if (action === 'update_identity' && (changes.has(identityKey(target, identity)) ||
      (latex && (/^identity\.education\./.test(target) || /^identity\.roles\b/.test(target) || target === 'identity.name')))) continue

    const reportedQuote = supportingText(proposal, findQuote)
    if (!reportedQuote) continue
    const realQuote = findQuote(reportedQuote)
    if (!realQuote) continue
    if (action === 'archive_fact') {
      const current = byId.get(target)
      if (!current || current.status !== 'active' || !reportedQuote ||
        !/\b(?:contradict\w*|conflict\w*|correct\w*|instead of|differs?)\b/i.test(proposal.reason) ||
        !contradiction(current.text, reportedQuote)) continue
    }

    let input: ProposalInput = { ...proposal, sourceQuote: realQuote }
    if (proposal.fact) {
      input.fact = { ...proposal.fact, source: { type: 'resume', ref: fileName, quote: realQuote } }
    }
    // A model may quote the complete first sentence of a fact and omit a trailing usage instruction.
    // Keep that instruction verbatim and validate approval against the entire current fact.
    const current = action === 'update_fact' ? byId.get(target) : undefined
    const usagePrefix = current && input.before && input.after && /[.!?]$/.test(input.before) &&
      extractNumbers(input.before).length ? [input.before, input.after].find((prefix) =>
        current.text.startsWith(prefix + ' ') &&
        /^ (?:Always|Never|Only|Use|Keep|Include|Avoid)\b/.test(current.text.slice(prefix.length))) : undefined
    if (current && input.fact && input.after && usagePrefix) {
      const updated = input.after + current.text.slice(usagePrefix.length)
      input = { ...input, before: current.text, after: updated, fact: {
        ...input.fact, text: updated, numbers: [...new Set(extractNumbers(updated))]
      } }
    }
    const signature = JSON.stringify([action, identityKey(target, identity), input.before, input.after])
    if (seen.has(signature)) continue
    seen.add(signature)
    output.push(input)
  }
  return output
}

export async function extractResumeText(filePath: string): Promise<string> {
  return extractText(await readFile(filePath), resumeFormat(filePath))
}

function resumeFormat(filePath: string): ResumeVersion['format'] {
  const format = extname(filePath).toLowerCase().slice(1)
  if (format === 'tex' || format === 'pdf' || format === 'docx') return format
  throw new Error('Choose a .tex, .pdf or .docx resume.')
}

async function extractText(data: Buffer, format: ResumeVersion['format']): Promise<string> {
  if (format === 'tex') return data.toString('utf8')
  if (format === 'pdf') return (await extractPdf(data)).text
  return (await mammoth.extractRawText({ buffer: data })).value
}

export class ResumeImporter {
  private readonly answering = new Set<string>()

  constructor(readonly workspace: Workspace, readonly models: ModelService,
    readonly proposals = new ProposalStore(workspace)) {}

  private metaPath(id: string): string {
    return join(this.workspace.directory, 'resumes', safeId(id), 'meta.json')
  }

  async list(): Promise<ResumeMeta[]> {
    const root = join(this.workspace.directory, 'resumes')
    const directories = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory())
    const metas = await Promise.all(directories.map(({ name }) =>
      readJsonIfExists<ResumeMeta>(join(root, name, 'meta.json'))))
    const base = await readBaseSelection(this.workspace)
    return metas.flatMap((meta) => meta ? [{ ...meta, is_base: base?.id === meta.id }] : [])
      .sort((left, right) => right.uploaded.localeCompare(left.uploaded))
  }

  async get(id: string): Promise<ResumeMeta | undefined> {
    const [meta, base] = await Promise.all([
      readJsonIfExists<ResumeMeta>(this.metaPath(id)), readBaseSelection(this.workspace)
    ])
    return meta && { ...meta, is_base: base?.id === id }
  }

  getVersion(id: string, version: string): Promise<StoredResumeImport | undefined> {
    return readJsonIfExists<StoredResumeImport>(join(this.workspace.directory, versionPath(id, version), 'import.json'))
  }

  private baseInput(id: string, version: ResumeVersion, current: Awaited<ReturnType<typeof readBaseSelection>>): ProposalInput {
    return {
      action: 'set_base_resume', target: 'resume:' + id,
      before: current ? current.id + '@' + current.version : null, after: id + '@' + version.id,
      summary: 'Set ' + version.name + ' as the base resume', fact: null, confidence: 'high',
      reason: 'Use the selected resume as the base for tailoring.', questions: []
    }
  }

  async setBase(id: string, versionId?: string, stageTemplate?: Parameters<ProposalStore['applyImport']>[4]): Promise<ApprovalResult> {
    const meta = await this.get(id)
    const version = versionId ? meta?.versions.find((entry) => entry.id === versionId) : meta?.versions.at(-1)
    if (!meta || !version) throw new Error('The selected resume version does not exist.')
    const result = await this.proposals.applyImport({ type: 'import', ref: versionPath(id, version.id) }, version.name,
      async () => [this.baseInput(id, version, await readBaseSelection(this.workspace))], undefined, stageTemplate)
    if (result.rejectedAsInvalid.length) throw new Error(result.rejectedAsInvalid[0].reasons.join(' '))
    return result
  }

  async proposeBase(id: string, versionId?: string): Promise<ProposalRecord> {
    const [meta, current] = await Promise.all([this.get(id), readBaseSelection(this.workspace)])
    const version = versionId ? meta?.versions.find((entry) => entry.id === versionId) : meta?.versions.at(-1)
    if (!meta || !version) throw new Error('The selected resume version does not exist.')
    const [proposal] = await this.proposals.addProposals({ type: 'import', ref: versionPath(id, version.id) },
      [this.baseInput(id, version, current)])
    return proposal
  }

  async upload(filePath: string, options: UploadOptions = {}): Promise<ImportResult> {
    const { signal, resumeId, isBase = false } = options
    signal?.throwIfAborted()
    if (typeof filePath !== 'string') throw new Error('Choose an existing regular resume file.')
    const format = resumeFormat(filePath)
    const file = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
      throw error
    })
    if (!file?.isFile()) throw new Error('Choose an existing regular resume file.')
    const id = resumeId ? safeId(resumeId) : randomUUID()
    const previous = resumeId ? await this.get(id) : undefined
    if (resumeId && !previous) throw new Error('The resume to update does not exist.')
    const previousVersion = previous?.versions.at(-1)
    const version: ResumeVersion = {
      id: randomUUID(), name: options.name?.trim() || basename(filePath), format, uploaded: new Date().toISOString()
    }
    const relative = versionPath(id, version.id)
    const directory = join(this.workspace.directory, relative)
    const contents = await readFile(filePath)
    const source = await extractText(contents, version.format)
    const baseRequested = isBase || previous?.is_base === true
    const { data, inputs, diff } = await this.analyze(id, version, previousVersion, source, baseRequested, [], options)
    let savedMeta: ResumeMeta | undefined
    const approval = await this.proposals.applyImport({ type: 'import', ref: relative }, version.name, async () => {
      signal?.throwIfAborted()
      const current = await this.get(id)
      if (current?.versions.at(-1)?.id !== previousVersion?.id) {
        throw new Error('A newer version was uploaded while this resume was processing. Try the upload again.')
      }
      const meta: ResumeMeta = {
        id, name: version.name, uploaded: version.uploaded, is_base: current?.is_base ?? false,
        versions: [...(current?.versions ?? []), version]
      }
      await Promise.all([
        writeAtomic(join(directory, 'original.' + version.format), contents),
        writeAtomic(join(directory, 'extracted.txt'), source),
        writeJsonAtomic(join(directory, 'import.json'), data)
      ])
      await writeJsonAtomic(this.metaPath(id), meta)
      savedMeta = meta
      return baseRequested ? [...inputs, this.baseInput(id, version, await readBaseSelection(this.workspace))] : inputs
    }, async () => {
      if (!savedMeta) return
      if (previous) await writeJsonAtomic(this.metaPath(id), previous)
      else await rm(this.metaPath(id), { force: true })
    })
    return this.importResult((await this.get(id))!, version, data, approval, diff)
  }

  async answer(id: string, versionId: string | undefined, question: string, answer: string,
    options: ImportRunOptions = {}): Promise<ImportResult> {
    if (typeof question !== 'string' || typeof answer !== 'string' || !answer.trim()) {
      throw new Error('Enter an answer to an import question.')
    }
    const meta = await this.get(id)
    const index = versionId === undefined ? (meta?.versions.length ?? 0) - 1 :
      meta?.versions.findIndex((version) => version.id === versionId) ?? -1
    const version = meta?.versions[index]
    if (!meta || !version) throw new Error('The selected resume version does not exist.')
    const ref = versionPath(id, version.id)
    if (this.answering.has(ref)) throw new Error('This resume version is already reviewing an answer.')
    this.answering.add(ref)
    try {
      const directory = join(this.workspace.directory, ref)
      const path = join(directory, 'import.json')
      const [current, source] = await Promise.all([
        this.getVersion(id, version.id), readFile(join(directory, 'extracted.txt'), 'utf8')
      ])
      if (!current?.questions?.includes(question) && !current?.answers?.some((entry) => entry.question === question)) {
        throw new Error('This question does not belong to the selected resume version.')
      }
      const answers = [...(current.answers ?? []).filter((entry) => entry.question !== question), { question, answer: answer.trim() }]
      const answered = { ...current, answers }
      await serializeWorkspace(this.workspace, () => writeJsonAtomic(path, answered))
      const { data, inputs, diff } = await this.analyze(id, version, meta.versions[index - 1], source,
        current.baseRequested ?? meta.is_base, answers, options)
      const approval = await this.proposals.applyImport({ type: 'import', ref }, version.name, async () => {
        options.signal?.throwIfAborted()
        await writeJsonAtomic(path, data)
        return inputs
      }, () => writeJsonAtomic(path, answered))
      return this.importResult((await this.get(id)) ?? meta, version, data, approval, diff)
    } finally {
      this.answering.delete(ref)
    }
  }

  dismissQuestions(id: string, version: string): Promise<void> {
    const ref = versionPath(id, version)
    return serializeWorkspace(this.workspace, async () => {
      if (this.answering.has(ref)) throw new Error('Wait for the current answer before dismissing questions.')
      const data = await this.getVersion(id, version)
      if (!data) throw new Error('The selected resume version does not exist.')
      await writeJsonAtomic(join(this.workspace.directory, ref, 'import.json'), { ...data, questions: [] })
    })
  }

  private importResult(meta: ResumeMeta, version: ResumeVersion, data: StoredResumeImport, approval: ApprovalResult,
    diff?: string): ImportResult {
    return { meta, version, approval, questions: data.questions,
      warnings: [...data.warnings, ...approval.warnings, ...approval.rejectedAsInvalid.flatMap(({ reasons }) => reasons)],
      ...(diff ? { diff } : {}) }
  }

  private async analyze(id: string, version: ResumeVersion, previousVersion: ResumeVersion | undefined, source: string,
    baseRequested: boolean, answers: NonNullable<StoredResumeImport['answers']>, { signal, onLog, timeoutMs }: ImportRunOptions) {
    signal?.throwIfAborted()
    const directory = join(this.workspace.directory, versionPath(id, version.id))
    const previousText = previousVersion ? await readFile(join(this.workspace.directory,
      versionPath(id, previousVersion.id), 'extracted.txt'), 'utf8') : undefined
    const diff = previousText === undefined ? undefined :
      createTwoFilesPatch(previousVersion!.name, version.name, previousText, source)
    const isTex = version.format === 'tex'
    let parts: ReturnType<typeof splitTemplate> | undefined
    let parsedBody: ReturnType<typeof parseBody> | undefined
    let parserWarning: string | undefined
    if (isTex) {
      try {
        parts = splitTemplate(source)
        parsedBody = parseBody(parts.body)
      } catch (error) {
        parserWarning = 'The LaTeX body did not match the app template. The import uses the model’s parse. ' +
          (error instanceof Error ? error.message : String(error))
      }
    }
    const [context, identity, profile] = await Promise.all([
      buildPromptContext(this.workspace), this.workspace.read('profile/identity.json'), this.workspace.read('profile/profile.json')
    ])
    const appendix = TARGET_FORMATS_APPENDIX + (diff ? '\n\nChanges since the previous version\n\n' + diff : '') +
      (answers.length ? '\n\nUser answers to import questions\n\nUse these clarifications when interpreting the resume. ' +
        'Keep exact source quotes from the resume and do not repeat answered questions.\n\n' + JSON.stringify(answers, null, 2) : '')
    const { json } = await this.models.runRole<ModelImport>('importer', '07_import_resume', {
      ...context, FILE_NAME: version.name, IS_BASE: baseRequested ? 'true' : 'false', RESUME_SOURCE: source
    }, { cwd: this.workspace.directory, signal, onLog, timeoutMs, appendix, logDir: join(directory, 'logs'),
      label: answers.length ? 'answer-' + randomUUID() : 'import' })
    signal?.throwIfAborted()

    const find = sourceFinder(source, isTex)
    const derived = parsedBody && parts ? deriveIdentity(parsedBody, parts.header, json.header.name) : json.identity
    if (!parsedBody && json.header.name.trim()) derived.name = json.header.name.trim()
    const contact = contactItems(json.header.contact_lines).map((value) => value.replace(/^(?:email|phone|tel):\s*/i, ''))
    const email = contact.find(isResumeEmail)
    const phone = contact.find(isResumePhone)
    if (email || phone) derived.contact = { ...derived.contact, ...(email ? { email } : {}), ...(phone ? { phone } : {}) }
    const quote = (value: string): string => {
      if (!value.includes('\n')) return find(value) ?? ''
      const role = value.split('\n')
      if (!isTex) return role.every((field) => find(field)) ? find(role[0]) ?? '' : ''
      const block = Array.from(source.matchAll(/^[ \t]*\\resumeSubheading\s*(?:\{[^{}\r\n]*\}\s*){4}/gm),
        (match) => match[0].trimEnd()).find((entry) => role.every((field) => sourceFinder(entry, true)(field)))
      return block ?? find(role[0]) ?? ''
    }
    const deterministic = identityCandidates(identity, derived, quote)
    const inputs = [
      ...deterministic.filter((proposal) => proposal.sourceQuote),
      ...filterProposals(json.proposals, deterministic, identity, profile, find, version.name, !!parsedBody)
    ].map((proposal) => answers.length ? { ...proposal, questions: proposal.questions.filter((question) =>
      !answers.some((entry) => entry.question === question)) } : proposal)
    const warnings = parserWarning ? [...json.warnings, parserWarning] : [...json.warnings]
    if (isTex && deterministic.some((proposal) => !proposal.sourceQuote)) {
      warnings.push('Some identity fields could not be matched to an exact quote in the LaTeX source.')
    }
    const questions = [...new Set(json.proposals.flatMap((proposal) => proposal.questions))]
      .filter((question) => !answers.some((entry) => entry.question === question))
    const data: StoredResumeImport = {
      ...json, identity: derived, base_body: parsedBody ? withModelFactIds(parsedBody, json.base_body) : json.base_body,
      suggestedFactIds: [...new Set(json.proposals.flatMap(({ action, fact }) =>
        fact && (action === 'add_fact' || action === 'update_fact') ? [fact.id_suggestion] : []))],
      proposals: [], warnings, questions, version, baseRequested, ...(answers.length ? { answers } : {})
    }
    return { data, inputs, diff }
  }
}
