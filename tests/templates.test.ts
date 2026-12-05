import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import JSZip from 'jszip'
import { ResumeImporter } from '../src/core/import'
import { importSeed } from '../src/core/import/seed-proposals'
import { ResumeTemplates } from '../src/core/import/templates'
import { createModelService } from '../src/core/models'
import { extractPdf, normalizePdfText } from '../src/core/pdf'
import { groupLines } from '../src/core/pdf/layout'
import { ProposalStore } from '../src/core/proposals'
import { assertTemplateHeader } from '../src/core/resume/template'
import { applyTemplateOptions, templateQrUrl } from '../src/core/resume/template-options'
import { openWorkspace, type Workspace } from '../src/core/workspace'
import { latexAvailable, packageDir, templatePath } from './fixtures'

let workspace: Workspace
let importer: ResumeImporter
let templates: ResumeTemplates
let directory: string
const compiling = it.skipIf(!await latexAvailable('Resume template'))

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'resumingo-template-tests-'))
  ;({ workspace } = await openWorkspace(directory, packageDir))
  await importSeed(workspace, new ProposalStore(workspace))
  const models = createModelService({ workspace, packageDir, mockDir: join(packageDir, '..', 'mock'),
    settings: await workspace.read('settings.json'), env: { RESUME_TAILOR_MOCK: '1' } })
  importer = new ResumeImporter(workspace, models)
  templates = new ResumeTemplates(workspace, models, importer)
}, 30_000)
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

compiling('round trips the original LaTeX body and extracted template', async () => {
  const uploaded = await importer.upload(templatePath('resume_baseline_full.tex'))
  const draft = await templates.generate('keep', { id: uploaded.meta.id, version: uploaded.version.id })
  const preview = await templates.preview(draft.id, {})
  expect(preview.pageCount).toBe(1)
  expect(draft.original?.pdfPath).toBeTruthy()
  const pdfs = await Promise.all([extractPdf(draft.original!.pdfPath!), extractPdf(preview.pdfPath)])
  expect(normalizePdfText(pdfs[0].text)).toBe(normalizePdfText(pdfs[1].text))
}, 40_000)

compiling.each(['classic', 'modern', 'compact'] as const)('compiles the %s sample to one text-readable page', async (preset) => {
  const draft = await templates.generate(preset, undefined)
  const preview = await templates.preview(draft.id, {})
  expect(preview.pageCount).toBe(1)
  const text = normalizePdfText((await extractPdf(preview.pdfPath)).text)
  expect(text).toMatch(/Jordan Lee/i)
  expect(text).toMatch(/Education/i)
  expect(text).toMatch(/Technical Skills/i)
}, 20_000)

compiling('matches the PDF header with the mock importer and accepts Base and options in one undoable commit', async () => {
  const uploaded = await importer.upload(templatePath('resume_baseline_reference.pdf'))
  const target = { id: uploaded.meta.id, version: uploaded.version.id }
  const progress: string[] = []
  const draft = await templates.generate('keep', target, undefined, (message) => progress.push(message))
  expect(progress).toContain('Matching the resume layout.')
  const options = { footer_enabled: false, qr_enabled: true, qr_code_link: 'https://example.com/portfolio',
    section_order: ['experience', 'education', 'projects', 'awards', 'skills'] as const,
    section_titles: { experience: 'Work Experience' } }
  const preview = await templates.preview(draft.id, { ...options, section_order: [...options.section_order] })
  const [reference, recreated] = await Promise.all([draft.original!.pdfPath!, preview.pdfPath]
    .map((path) => extractPdf(path, { includeLayout: true })))
  const header = (pdf: typeof reference) => groupLines({ ...pdf.pages[0], items: pdf.pages[0].items
    .filter((item) => !/fontawesome/i.test(item.typeface?.family ?? '')) }).slice(0, 3)
    .map((line) => line.text.toLowerCase().replace(/\s/g, ''))
  expect(header(recreated)).toEqual(header(reference))
  expect(normalizePdfText(recreated.text)).not.toContain('Available for Co-op')
  expect(normalizePdfText(recreated.text).indexOf('Work Experience')).toBeLessThan(normalizePdfText(recreated.text).indexOf('Education'))
  const before = (await workspace.git.log(100)).length
  const saved = await templates.save(draft.id, preview.revision)
  expect(saved.approval?.baseCheck?.onePage).toBe(true)
  expect((await workspace.git.log(100)).length).toBe(before + 1)
  const savedTemplate = await workspace.readText('template/resume_template.tex')
  expect(templateQrUrl(savedTemplate)).toBe(options.qr_code_link)
  expect(templateQrUrl(applyTemplateOptions(savedTemplate, { contact_lines: ['jordan.lee@example.com'] }))).toBe(options.qr_code_link)
  expect(await workspace.read('settings.json')).toMatchObject({ template: options })
  const refreshed = await templates.generate('keep', undefined)
  expect(refreshed.options).toMatchObject(options)
  const withoutQr = await templates.preview(refreshed.id, { ...refreshed.options, qr_enabled: false })
  await templates.save(refreshed.id, withoutQr.revision)
  const tex = await workspace.readText('template/resume_template.tex')
  expect(templateQrUrl(tex)).toBe('')
  expect(tex).not.toContain('\\begin{tikzpicture}[remember picture, overlay]')
  expect(() => assertTemplateHeader(tex, 'A Different Person')).toThrow('profile name')
  const latest = (await workspace.git.log())[0]
  await workspace.git.undo(latest.sha)
  expect(await workspace.readText('template/resume_template.tex')).toBe(savedTemplate)
}, 50_000)

compiling('uses Word paragraphs and emphasis for the mock template conversion', async () => {
  const archive = new JSZip()
  archive.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  archive.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Jordan Lee</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>jordan.lee@example.com</w:t></w:r></w:p></w:body></w:document>')
  const docx = join(directory, 'word-sample.docx')
  await writeFile(docx, await archive.generateAsync({ type: 'nodebuffer' }))
  const resume = await importer.upload(docx)
  const draft = await templates.generate('keep', { id: resume.meta.id, version: resume.version.id })
  expect(draft.original?.paragraphs?.[0]).toMatchObject({ text: 'Jordan Lee', bold: true })
  const preview = await templates.preview(draft.id, {})
  expect(preview.pageCount).toBe(1)
  expect(normalizePdfText((await extractPdf(preview.pdfPath)).text)).toContain('jordan.lee@example.com')
}, 40_000)

it('removes the exact source footer and a native QR code without touching the name', async () => {
  const source = (await readFile(templatePath('resume_template.tex'), 'utf8')).replace('\\end{center}',
    '\\qrcode[height=0.4in]{https://example.com}\n\\end{center}')
  const tex = applyTemplateOptions(source, { footer_enabled: false, qr_enabled: false })
  expect(tex).not.toContain('Available for Co-op')
  expect(tex).not.toContain('\\qrcode[')
  expect(() => assertTemplateHeader(tex, 'Jordan Lee')).not.toThrow()
})
