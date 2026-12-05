import { randomUUID } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import mammoth from 'mammoth'
import type { Identity, Profile, Proposal } from '../../shared/types'
import type { ModelRunOptions, ModelService } from '../models/types'
import { extractPdf } from '../pdf'
import { buildPromptContext } from '../prompts'
import { ProposalStore, TARGET_FORMATS_APPENDIX, type ProposalInput, type ProposalRecord } from '../proposals'
import { safeId, serializeWorkspace } from '../proposals/storage'
import { parseBody } from '../resume/parse'
import { splitTemplate } from '../resume/template'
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
  proposals: ProposalRecord[]
  questions: string[]
  warnings: string[]
  baseProposal?: ProposalRecord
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
  findQuote: (quote: string) => string | undefined, previously: (quote: string) => string | undefined,
  fileName: string, latex: boolean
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
    if (!realQuote || previously(reportedQuote)) continue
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
    if (current && input.fact && input.before && input.after && /[.!?]$/.test(input.before) &&
        extractNumbers(input.before).length && current.text.startsWith(input.before + ' ') &&
        /^ (?:Always|Never|Only|Use|Keep|Include|Avoid)\b/.test(current.text.slice(input.before.length))) {
      const updated = input.after + current.text.slice(input.before.length)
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

  async proposeBase(id: string, versionId?: string): Promise<ProposalRecord> {
    const [meta, current] = await Promise.all([this.get(id), readBaseSelection(this.workspace)])
    const version = versionId ? meta?.versions.find((entry) => entry.id === versionId) : meta?.versions.at(-1)
    if (!meta || !version) throw new Error('The selected resume version does not exist.')
    const [proposal] = await this.proposals.addProposals({ type: 'import', ref: versionPath(id, version.id) }, [{
      action: 'set_base_resume', target: 'resume:' + id,
      before: current ? current.id + '@' + current.version : null, after: id + '@' + version.id,
      summary: 'Set ' + version.name + ' as the base resume', fact: null, confidence: 'high',
      reason: version.format === 'tex'
        ? 'Use the selected resume to regenerate the identity, bullet library and locked template.'
        : 'Use the selected resume to regenerate the identity and bullet library using the current LaTeX template.',
      questions: []
    }])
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
    const meta = await serializeWorkspace(this.workspace, async () => {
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
        writeJsonAtomic(join(directory, 'import.json'), { ...data, proposals: inputs })
      ])
      await writeJsonAtomic(this.metaPath(id), meta)
      return meta
    })
    const proposals = await this.proposals.addProposals({ type: 'import', ref: relative }, inputs)
    await writeJsonAtomic(join(directory, 'import.json'), { ...data, proposals })
    const baseProposal = baseRequested ? await this.proposeBase(id, version.id) : undefined
    return { meta, version, proposals, warnings: data.warnings, questions: data.questions, ...(diff ? { diff } : {}),
      ...(baseProposal ? { baseProposal } : {}) }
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
      if (!current?.questions.includes(question) && !current?.answers?.some((entry) => entry.question === question)) {
        throw new Error('This question does not belong to the selected resume version.')
      }
      const answers = [...(current.answers ?? []).filter((entry) => entry.question !== question), { question, answer: answer.trim() }]
      const answered = { ...current, answers }
      await writeJsonAtomic(path, answered)
      const { data, inputs, diff } = await this.analyze(id, version, meta.versions[index - 1], source,
        current.baseRequested ?? meta.is_base, answers, options)
      let saved = false
      let proposals: ProposalRecord[]
      try {
        proposals = await this.proposals.replaceImportProposals(ref, inputs, async (records) => {
          options.signal?.throwIfAborted()
          const base = await readBaseSelection(this.workspace)
          // An approved base keeps its identity and body until a new base approval.
          const parsed = base?.id === id && base.version === version.id ? answered : data
          await writeJsonAtomic(path, { ...parsed, warnings: data.warnings, questions: data.questions, proposals: records })
          saved = true
        })
      } catch (error) {
        if (saved) await writeJsonAtomic(path, answered)
        throw error
      }
      return { meta: (await this.get(id)) ?? meta, version, proposals, warnings: data.warnings, questions: data.questions,
        ...(diff ? { diff } : {}) }
    } finally {
      this.answering.delete(ref)
    }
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
    const previously = previousText === undefined ? () => undefined : sourceFinder(previousText, previousVersion!.format === 'tex')
    const derived = parsedBody && parts ? deriveIdentity(parsedBody, parts.header, json.header.name) : json.identity
    // Retain separately approved contact fields when the import schema provides no contact fields.
    if (identity.contact) derived.contact = identity.contact
    const quote = (value: string): string => {
      if (!value.includes('\n')) return find(value) ?? ''
      const role = value.split('\n')
      const block = Array.from(source.matchAll(/^[ \t]*\\resumeSubheading\s*(?:\{[^{}\r\n]*\}\s*){4}/gm),
        (match) => match[0].trimEnd()).find((entry) => role.every((field) => sourceFinder(entry, true)(field)))
      return block ?? find(role[0]) ?? ''
    }
    const deterministic = parsedBody ? identityCandidates(identity, derived, quote) : []
    const inputs = [
      ...deterministic.filter((proposal) => proposal.sourceQuote && !previously(proposal.sourceQuote)),
      ...filterProposals(json.proposals, deterministic, identity, profile, find, previously, version.name, !!parsedBody)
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
