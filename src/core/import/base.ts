import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Identity, Profile, Proposal, ResumeBody, ResumeBullet, Settings } from '../../shared/types'
import { compileLatex } from '../latex'
import { extractPdf } from '../pdf'
import { bodyBullets } from '../resume/body-paths'
import { renderBody } from '../resume/render'
import { assembleTemplate, rebuildTemplateHeader, sameHeaderName, splitTemplate, templateHeaderName } from '../resume/template'
import { activeTemplatePath, applyTemplateOptions, sourceTemplatePath } from '../resume/template-options'
import { presetTemplate } from '../resume/template-gen'
import type { ActionResult, BaseSelection } from '../proposals/actions'
import { assertExact, Changes, safeId, StaleProposalError } from '../proposals/storage'
import { serializeWorkspace } from '../proposals/storage'
import type { Workspace } from '../workspace'
import { readJsonIfExists, writeJsonAtomic } from '../workspace/storage'

export const BASE_FILE = 'resumes/base.json'

export interface ResumeVersion {
  id: string
  name: string
  uploaded: string
  format: 'tex' | 'pdf' | 'docx'
}

export interface ResumeMeta {
  id: string
  name: string
  uploaded: string
  is_base: boolean
  versions: ResumeVersion[]
}

export interface StoredResumeImport {
  header: { name: string; contact_lines: string[] }
  footer_lines: string[]
  base_body: ResumeBody
  suggestedFactIds?: string[]
  identity: Identity
  proposals: Proposal[]
  warnings: string[]
  questions: string[]
  answers?: { question: string; answer: string }[]
  baseRequested?: boolean
  version: ResumeVersion
}

export interface BaseCheck {
  selection: BaseSelection
  pageCount: number | null
  onePage: boolean
  diagnostics: string[]
  reusedTemplate: boolean
}

export function versionPath(id: string, version: string): string {
  return 'resumes/' + safeId(id) + '/versions/' + safeId(version)
}

const KNOB_LINES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^[ \t]*\\usepackage\[[^\]]*\]\{geometry\}/, 'margins'],
  [/^[ \t]*\\titlespacing\*\{\\section\}/, 'section_spacing'],
  [/^[ \t]*\\newcommand\{\\resumeItemListStart\}.*\bitemsep=/, 'bullet_gap'],
  [/^[ \t]*\\newcommand\{\\resumeItemListEnd\}.*\\vspace\{/, 'entry_gap'],
  [/^[ \t]*\\linespread\{/, 'line_spacing']
]

export function templateFromResume(source: string): string {
  const { header, footer } = splitTemplate(source)
  const ending = source.includes('\r\n') ? '\r\n' : '\n'
  const tagged = header.replace(/[^\r\n]+/g, (line) => {
    if (/% @knob:/.test(line)) return line
    const knob = KNOB_LINES.find(([pattern]) => pattern.test(line))?.[1]
    return knob ? line + '  % @knob:' + knob : line
  })
  const hasMarkers = /\bBEGIN TAILORED BODY\b/.test(header)
  return tagged + (tagged.endsWith('\n') ? '' : ending) +
    (hasMarkers ? '' : '%=========== BEGIN TAILORED BODY ==========='+ ending) + '%%RESUME_BODY%%' + ending +
    (hasMarkers ? '' : '%=========== END TAILORED BODY ==========='+ ending) + footer
}

export function approvedBulletLibrary(
  body: ResumeBody, profile: Profile, remap: ReadonlyMap<string, string> = new Map()
): ResumeBullet[] {
  const bullets = [...(body.summary ? [body.summary] : []), ...bodyBullets(body)]
  const active = new Set(profile.facts.filter(({ status }) => status === 'active').map(({ id }) => id))
  return bullets.flatMap(({ text, facts }) => {
    const approved = [...new Set(facts.map((id) => remap.get(id) ?? id))]
    return approved.length && approved.every((id) => active.has(id)) ? [{ text, facts: approved }] : []
  })
}

export async function applyBaseResume(proposal: Proposal, changes: Changes): Promise<ActionResult> {
  const id = /^resume:(.+)$/.exec(proposal.target)?.[1]
  if (!id) throw new Error('Expected resume:<id>.')
  safeId(id)
  const current = await changes.readOptionalJson<BaseSelection>(BASE_FILE)
  const selection = current ? current.id + '@' + current.version : null
  const before = proposal.before?.includes('@') ? selection : current?.id ?? null
  const after = proposal.after?.split('@')
  if (!after || after[0] !== id || after.length > 2) throw new Error('The new value must select the target resume.')
  const meta = await changes.readJson<ResumeMeta>('resumes/' + id + '/meta.json')
  const version = after.length === 2 ? meta.versions.find((entry) => entry.id === after[1]) : meta.versions.at(-1)
  if (!version) throw new Error('The selected resume version does not exist.')
  if (current?.id === id && current.version === version.id) {
    throw new StaleProposalError('This resume version is already the base.', selection, true, true)
  }
  if (proposal.before !== before) assertExact(proposal.before, selection)
  const directory = versionPath(id, version.id)
  const data = await changes.readJson<StoredResumeImport>(directory + '/import.json')
  const identity = await changes.readJson<Identity>('profile/identity.json')

  const name = version.format === 'tex' ? data.identity.name : data.header.name.trim()
  const base = { id, version: version.id }
  const paths = [BASE_FILE, 'profile/identity.json']
  if (!changes.hasBaseTemplatePreview) {
    const settings = await changes.readJson<Settings>('settings.json')
    const choice = settings.template?.choice
    const header = { ...data.header, name }
    let source: string
    if (choice === 'classic') {
      const classic = await readFile(join(changes.workspace.packageDir, 'templates', 'resume_template.tex'), 'utf8')
      source = rebuildTemplateHeader(classic, header, data.footer_lines)
    } else if (choice === 'modern' || choice === 'compact') {
      source = presetTemplate(choice, header, data.footer_lines)
    } else if (version.format === 'tex') {
      source = templateFromResume(await changes.readText(directory + '/extracted.txt'))
      if (choice === 'keep') source = '% Resumingo source spacing\n' + source
    } else {
      const current = await changes.readOptionalText(sourceTemplatePath) ?? await changes.readText(activeTemplatePath)
      source = rebuildTemplateHeader(current, header, data.footer_lines)
    }
    changes.setText(activeTemplatePath, settings.template ? applyTemplateOptions(source, settings.template, header.contact_lines) : source)
    paths.push(activeTemplatePath)
    if (settings.template) {
      changes.setText(sourceTemplatePath, source)
      paths.push(sourceTemplatePath)
    }
  }
  changes.setJson(BASE_FILE, base)
  const { education, roles, contact } = data.identity
  const savedContact = { ...identity.contact, ...contact }
  changes.setJson('profile/identity.json', { name, education, roles,
    ...(Object.keys(savedContact).length ? { contact: savedContact } : {}) })
  return { paths, base }
}

export function remapImportedBody(imported: StoredResumeImport, remap: ReadonlyMap<string, string> = new Map()): ResumeBody {
  const body = structuredClone(imported.base_body)
  const proposed = new Set(imported.suggestedFactIds ?? (imported.proposals ?? []).flatMap(({ action, fact }) =>
    fact && (action === 'add_fact' || action === 'update_fact') ? [fact.id_suggestion] : []))
  const replace = (bullet: ResumeBullet) => {
    bullet.facts = [...new Set(bullet.facts.flatMap((id) => {
      const resolved = remap.get(id)
      return resolved ? [resolved] : proposed.has(id) ? [] : [id]
    }))]
  }
  if (body.summary) replace(body.summary)
  for (const entry of [body.education, ...body.experience, ...body.projects]) entry.bullets.forEach(replace)
  return body
}

export async function stageBaseBulletLibrary(changes: Changes, base: BaseSelection): Promise<string[]> {
  const directory = versionPath(base.id, base.version)
  const [profile, imported] = await Promise.all([
    changes.readJson<Profile>('profile/profile.json'),
    changes.readJson<StoredResumeImport>(directory + '/import.json')
  ])
  const bodyPath = directory + '/base_body.json'
  const libraryPath = 'profile/bullet_library.json'
  const body = remapImportedBody(imported, changes.factRemaps.get(directory))
  changes.setJson(bodyPath, body)
  changes.setJson(libraryPath, approvedBulletLibrary(body, profile))
  return [libraryPath, bodyPath]
}

export async function readBaseSelection(workspace: Workspace): Promise<BaseSelection | undefined> {
  return readJsonIfExists<BaseSelection>(join(workspace.directory, BASE_FILE))
}

export async function syncBaseMetadata(workspace: Workspace, previous: BaseSelection | undefined): Promise<void> {
  const selected = await readBaseSelection(workspace)
  const ids = new Set([previous?.id, selected?.id])
  for (const id of ids) {
    if (!id) continue
    const path = join(workspace.directory, 'resumes', safeId(id), 'meta.json')
    const meta = await readJsonIfExists<ResumeMeta>(path)
    const isBase = selected?.id === id
    if (meta && meta.is_base !== isBase) await writeJsonAtomic(path, { ...meta, is_base: isBase })
  }
}

export async function verifyBaseResume(workspace: Workspace, selection: BaseSelection): Promise<BaseCheck> {
  let reusedTemplate = false
  try {
    const directory = versionPath(selection.id, selection.version)
    const input = new Changes(workspace)
    const imported = await input.readJson<StoredResumeImport>(directory + '/import.json')
    reusedTemplate = imported.version.format !== 'tex'
    const [template, settings] = await Promise.all([
      workspace.readText('template/resume_template.tex'), workspace.read('settings.json'),
    ])
    const bodyTex = reusedTemplate || settings.template ? renderBody(imported.base_body) :
      splitTemplate(await input.readText(directory + '/extracted.txt')).body
    reusedTemplate = !settings.template && reusedTemplate
    const { tex, bodyLines } = assembleTemplate(template, bodyTex, settings.layout_knobs)
    const result = await compileLatex(tex, {
      buildDir: join(workspace.directory, directory, 'build'), bodyLines,
      latexmk: settings.paths.latexmk, pdflatex: settings.paths.pdflatex
    })
    const pageCount = result.ok ? (await extractPdf(result.pdfPath)).pageCount : null
    return { selection, pageCount, onePage: pageCount === 1, reusedTemplate,
      diagnostics: result.diagnostics.map(({ message }) => message) }
  } catch (error) {
    return { selection, pageCount: null, onePage: false, reusedTemplate,
      diagnostics: [error instanceof Error ? error.message : String(error)] }
  }
}

export function repairBaseTemplate(workspace: Workspace): Promise<string | undefined> {
  return serializeWorkspace(workspace, async () => {
    const selection = await readBaseSelection(workspace)
    if (!selection) return
    const changes = new Changes(workspace)
    const data = await changes.readOptionalJson<StoredResumeImport>(versionPath(selection.id, selection.version) + '/import.json')
    if (!data?.header?.name?.trim() || (data.version.format !== 'pdf' && data.version.format !== 'docx')) return
    const path = 'template/resume_template.tex'
    const [template, identity, settings] = await Promise.all([
      changes.readText(path), changes.readJson<Identity>('profile/identity.json'), workspace.read('settings.json')
    ])
    if (settings.template) return
    if (sameHeaderName(templateHeaderName(template), identity.name)) return
    changes.setText(path, rebuildTemplateHeader(template, data.header, data.footer_lines ?? []))
    const fileName = data.version.name.replace(/[\r\n]/g, ' ').trim()
    return changes.commit('Rebuilt template header from ' + fileName, await changes.contentChanges())
  })
}
