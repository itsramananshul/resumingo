import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { builtInTemplates, type TemplateChoice, type TemplateDraft, type TemplateOptions, type TemplatePreview,
  type TemplateResume } from '../../shared/template'
import type { Identity, ResumeBody, Settings } from '../../shared/types'
import { compileLatex } from '../latex'
import type { ModelService } from '../models'
import { extractPdf, normalizePdfText } from '../pdf'
import { Changes, serializeWorkspace } from '../proposals/storage'
import type { ApprovalResult } from '../proposals'
import { parseBody } from '../resume/parse'
import { renderBody } from '../resume/render'
import { assertTemplateHeader, assembleTemplate, rebuildTemplateHeader, splitTemplate } from '../resume/template'
import { generateTemplate, presetTemplate, type TemplateParameters } from '../resume/template-gen'
import { activeTemplatePath, applyTemplateOptions, normalizeTemplateOptions, sourceTemplatePath, templateDefaults } from '../resume/template-options'
import type { Workspace } from '../workspace'
import { readJson, readJsonIfExists } from '../workspace/storage'
import { readBaseSelection, templateFromResume, versionPath, type StoredResumeImport } from './base'
import type { ResumeImporter } from './index'
import { previewWordPages, readTemplateLayout } from './template-layout'

interface Draft {
  details: TemplateDraft
  choice: TemplateChoice
  source: string
  body: string
  name: string
  target?: TemplateResume
  imported?: { path: string; hash: string }
  snapshot: string
  reviewed: Map<string, { options: TemplateOptions; tex: string }>
}

const presetLabels = {
  classic: { name: 'Classic', description: 'Serif type, centered header and black section rules' },
  modern: { name: 'Modern', description: 'Sans serif type, left-aligned header and light rules' },
  compact: { name: 'Compact', description: 'Tighter spacing for a dense one-page resume' }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const normalize = (value: string) => normalizePdfText(value.normalize('NFKC')).replace(/\p{Co}/gu, '')

export class ResumeTemplates {
  private readonly drafts = new Map<string, Draft>()

  constructor(private readonly workspace: Workspace, private readonly models: ModelService,
    private readonly importer: ResumeImporter) {}

  async list() {
    const [base, settings, presets] = await Promise.all([
      readBaseSelection(this.workspace), this.workspace.read('settings.json'),
      Promise.all(builtInTemplates.map(async (id) => {
        const thumbnail = await readFile(join(this.workspace.packageDir, 'templates', 'thumbnails', id + '.png'))
        return { id, ...presetLabels[id], thumbnail: 'data:image/png;base64,' + thumbnail.toString('base64') }
      }))
    ])
    return { base, choice: settings.template?.choice ?? 'current', presets }
  }

  private async state() {
    const [base, identity, settings, tex, source] = await Promise.all([
      readBaseSelection(this.workspace), this.workspace.read('profile/identity.json'),
      this.workspace.read('settings.json'), this.workspace.readText(activeTemplatePath),
      new Changes(this.workspace).readOptionalText(sourceTemplatePath)
    ])
    const snapshot = hash(JSON.stringify([base, identity, settings.template, settings.paths, settings.layout_knobs, tex, source]))
    return { base, identity, settings, tex, source, snapshot }
  }

  private async compile(tex: string, settings: Settings, signal?: AbortSignal) {
    const result = await compileLatex(tex, {
      latexmk: settings.paths.latexmk, pdflatex: settings.paths.pdflatex, signal,
      buildDir: join(this.workspace.directory, 'resumes', '.template-previews')
    })
    if (!result.ok) throw new Error(result.diagnostics.map(({ message }) => message).join('\n') || 'The template PDF could not compile.')
    return { path: result.pdfPath, pdf: await extractPdf(result.pdfPath) }
  }

  async generate(choice: TemplateChoice, target: TemplateResume | undefined, signal?: AbortSignal,
    progress: (message: string) => void = () => {}): Promise<TemplateDraft> {
    if (!['keep', 'current', ...builtInTemplates].includes(choice) || (choice === 'current' && target)) {
      throw new Error('Choose a template for this resume.')
    }
    const { base, identity, settings, tex, source: savedSource, snapshot } = await this.state()
    const selection = target ?? base
    const directory = selection && join(this.workspace.directory, versionPath(selection.id, selection.version))
    const importedPath = directory && join(directory, 'import.json')
    const imported = importedPath ? await readJsonIfExists<StoredResumeImport>(importedPath) : undefined
    if (selection && !imported) throw new Error('The selected resume version does not exist.')
    if (choice === 'keep' && (!directory || !imported)) throw new Error('Choose a Base resume to reuse its format.')
    if (target && base?.id === target.id && base.version === target.version) throw new Error('This resume is already the Base.')

    progress('Reading the resume layout.')
    const file = (name: string) => join(this.workspace.packageDir, 'templates', name)
    const body = imported?.base_body ?? await readJson<ResumeBody>(file('body_baseline.json'))
    const contactsFromIdentity = (person: Identity) => [person.contact?.email, person.contact?.phone].filter((value): value is string => !!value)
    const name = target && imported ? (imported.version.format === 'tex' ? imported.identity.name : imported.header.name.trim()) : identity.name
    const footer = imported?.footer_lines ?? []
    let contacts = imported?.header.contact_lines ?? contactsFromIdentity(identity)
    let renderedBody = renderBody(body)
    let original: TemplateDraft['original'] = null
    let source: string

    if (choice === 'keep' && imported && directory) {
      const format = imported.version.format
      if (format === 'tex') {
        const originalTex = await readFile(join(directory, 'extracted.txt'), 'utf8')
        renderedBody = renderBody(parseBody(splitTemplate(originalTex).body))
        source = '% Resumingo source spacing\n' + templateFromResume(originalTex)
        assertTemplateHeader(source, name)
        progress('Checking the LaTeX round trip.')
        const [baseline, rebuilt] = await Promise.all([
          this.compile(originalTex, settings, signal),
          this.compile(assembleTemplate(source, renderedBody, settings.layout_knobs).tex, settings, signal)
        ])
        if (normalize(baseline.pdf.text) !== normalize(rebuilt.pdf.text)) {
          throw new Error('The LaTeX round trip changed the resume text. Choose a Resumingo template for this file.')
        }
        original = { pdfPath: baseline.path, pageCount: baseline.pdf.pageCount }
      } else {
        const originalPath = join(directory, 'original.' + format)
        const layout = await readTemplateLayout(await readFile(originalPath), format, name)
        if (layout.contactLines?.length) contacts = layout.contactLines
        progress('Matching the resume layout.')
        const [{ json }, word] = await Promise.all([
          this.models.runRole<TemplateParameters>('importer', '10_template_from_pdf',
            { RESUME_LAYOUT: layout.description }, { cwd: this.workspace.directory, signal }),
          format === 'docx' ? previewWordPages(originalPath, join(this.workspace.directory, 'resumes', '.template-previews'), signal) : undefined
        ])
        const sourceText = normalize(layout.text)
        const footerText = json.footer_text && sourceText.includes(normalize(json.footer_text))
          ? json.footer_text : footer.filter((line) => sourceText.includes(normalize(line))).join('\n')
        source = generateTemplate({ ...json, footer_text: footerText }, { name, contact_lines: contacts })
        original = { pdfPath: format === 'pdf' ? originalPath : word?.pdfPath ?? null, pageCount: word?.pageCount ?? layout.pageCount,
          ...('paragraphs' in layout ? { paragraphs: layout.paragraphs } : {}) }
      }
    } else if (choice === 'current') {
      source = savedSource ?? tex
    } else if (choice !== 'keep') {
      const header = { name, contact_lines: contacts }
      source = choice === 'classic'
        ? rebuildTemplateHeader(await readFile(file('resume_template.tex'), 'utf8'), header, footer)
        : presetTemplate(choice, header, footer)
    } else {
      throw new Error('Choose a Base resume to reuse its format.')
    }
    assertTemplateHeader(source, name)
    const details = { id: randomUUID(), defaults: templateDefaults(source, contacts), original,
      options: normalizeTemplateOptions(settings.template ?? {}) }
    const chosen = choice === 'current' ? settings.template?.choice ?? 'current' : choice
    this.drafts.set(details.id, { details, source, body: renderedBody, name, choice: chosen, snapshot, target,
      ...(imported && importedPath ? { imported: { path: importedPath, hash: hash(JSON.stringify(imported)) } } : {}),
      reviewed: new Map() })
    if (this.drafts.size > 12) this.drafts.delete(this.drafts.keys().next().value!)
    progress('Template ready to preview.')
    return details
  }

  private draft(id: string): Draft {
    const draft = this.drafts.get(id)
    if (!draft) throw new Error('This template preview expired. Open the template picker again.')
    return draft
  }

  async preview(id: string, input: unknown, signal?: AbortSignal): Promise<TemplatePreview> {
    const draft = this.draft(id)
    const options = normalizeTemplateOptions(input)
    const settings = await this.workspace.read('settings.json')
    const tex = applyTemplateOptions(draft.source, options, draft.details.defaults.contact_lines)
    assertTemplateHeader(tex, draft.name)
    const { path, pdf } = await this.compile(assembleTemplate(tex, draft.body, settings.layout_knobs).tex, settings, signal)
    const revision = hash(JSON.stringify(options))
    draft.reviewed.set(revision, { options, tex })
    if (draft.reviewed.size > 6) draft.reviewed.delete(draft.reviewed.keys().next().value!)
    return { pdfPath: path, pageCount: pdf.pageCount, revision }
  }

  async save(id: string, revision: string): Promise<{ sha: string | null; approval?: ApprovalResult }> {
    const draft = this.draft(id)
    const reviewed = draft.reviewed.get(revision)
    if (!reviewed) throw new Error('Preview these options before saving the template.')
    const stage = async (changes: Changes, name: string) => {
      if ((await this.state()).snapshot !== draft.snapshot) throw new Error('The workspace changed. Open a new template preview.')
      if (draft.imported && hash(JSON.stringify(await readJsonIfExists(draft.imported.path) ?? null)) !== draft.imported.hash) {
        throw new Error('The imported resume changed. Open a new template preview.')
      }
      assertTemplateHeader(reviewed.tex, name)
      const settings = await changes.readJson<Settings>('settings.json')
      changes.setJson('settings.json', { ...settings, template: { choice: draft.choice, ...reviewed.options } })
      changes.setText(sourceTemplatePath, draft.source)
      changes.setText(activeTemplatePath, reviewed.tex)
      return ['settings.json', sourceTemplatePath, activeTemplatePath]
    }
    let result
    if (draft.target) {
      const approval = await this.importer.setBase(draft.target.id, draft.target.version, async (changes) =>
        stage(changes, (await changes.readJson<Identity>('profile/identity.json')).name))
      result = { sha: approval.sha, approval }
    } else {
      result = await serializeWorkspace(this.workspace, async () => {
        const changes = new Changes(this.workspace)
        await stage(changes, (await changes.readJson<Identity>('profile/identity.json')).name)
        const sha = await changes.commit('Updated resume template', await changes.contentChanges())
        return { sha: sha ?? null }
      })
    }
    this.drafts.delete(id)
    return result
  }
}
