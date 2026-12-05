import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findExecutable } from '../src/core/doctor/executable'
import { compileLatex, parseLatexLog } from '../src/core/latex'
import { latexEnvironment } from '../src/core/latex/environment'
import { extractPdf, normalizePdfText, type PdfText } from '../src/core/pdf'
import { checkParseIntegrity } from '../src/core/pdf/integrity'
import { checkLayout, groupLines } from '../src/core/pdf/layout'
import { assembleTemplate } from '../src/core/resume/template'
import { loadDefaultSettings } from '../src/core/workspace/settings'
import { baselineBody, fixtureText, packageDir, templatePath } from './fixtures'

const latexmk = await findExecutable('latexmk', { env: await latexEnvironment() })
if (!latexmk) console.info('Skipping LaTeX compile tests because latexmk is missing from PATH.')

it('maps latexmk errors into the assembled body and keeps package errors separate', () => {
  const log = 'C:/build/resume.tex:122: Undefined control sequence.\n' +
    '! Missing number.\nl.123 \\badinput\n' +
    'C:/tex/something.sty:122: Package error.\n' +
    'resume.tex:138: Undefined control sequence.\n'
  expect(parseLatexLog(log, 'resume.tex', { startLine: 121, endLine: 136 })).toEqual([
    { file: 'C:/build/resume.tex', line: 122, bodyLine: 2, message: 'Undefined control sequence.' },
    { file: 'resume.tex', line: 123, bodyLine: 3, message: 'Missing number.' },
    { file: 'C:/tex/something.sty', line: 122, message: 'Package error.' },
    { file: 'resume.tex', line: 138, message: 'Undefined control sequence.' }
  ])
})

it('finds real FontAwesome header junk and groups the reference PDF into bullet lines', async () => {
  const [reference, body] = await Promise.all([
    extractPdf(templatePath('resume_baseline_reference.pdf')), baselineBody()
  ])
  const report = checkParseIntegrity(reference)
  expect(report.issues).toEqual([
    expect.objectContaining({ severity: 'warning', rule: 'header_icon_junk',
      detail: expect.stringContaining('U+0083') })
  ])
  expect(groupLines(reference.pages[0]).filter(({ text }) => text.startsWith('\u2022 '))).toHaveLength(
    body.education.bullets.length + [...body.experience, ...body.projects]
      .reduce((sum, entry) => sum + entry.bullets.length, 0)
  )
  const layout = checkLayout(reference, body)
  expect(layout).toMatchObject({ pageCount: 1, overflowLines: 0 })
  expect(layout.freeLinesAtBottom[0].lines).toBeGreaterThanOrEqual(0)
})

it('maps wrapped-line orphans to the matching body bullet path', async () => {
  const body = await baselineBody()
  const page: PdfText['pages'][number] = { number: 1, width: 612, height: 792, offPageText: [], text: '', items: [] }
  const makeItem = (text: string, x: number, y: number) => ({
    text, x, y, width: text.length * 5, height: 10, fontSize: 10, fontName: 'text',
    fillColor: '#000000', fillColors: ['#000000'], invisible: false, hasEol: true
  })
  page.items = [
    makeItem('Education', 36, 50),
    makeItem('\u2022 The first bullet wraps to this', 45, 62),
    makeItem('last line.', 52, 73),
    makeItem('Experience', 36, 90),
    makeItem('\u2022 This bullet fits one line', 45, 105)
  ]
  const result = checkLayout({ pageCount: 1, pages: [page], text: '' }, body)
  expect(result.orphans).toEqual([{ path: 'education.bullets[0]', page: 1, line: 'last line.', words: 2 }])
  expect(result.ok).toBe(false)
})

describe.skipIf(!latexmk)('local LaTeX compile', () => {
  let work: string
  let template: string
  let body: string
  let settings: Awaited<ReturnType<typeof loadDefaultSettings>>

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'resume-tailor-compile-test-'))
    ;[template, body, settings] = await Promise.all([
      fixtureText('resume_template.tex'), fixtureText('body_baseline.tex'), loadDefaultSettings(packageDir)
    ])
  })
  afterAll(async () => { await rm(work, { recursive: true, force: true }) })

  async function render(atsSafe: boolean): Promise<PdfText> {
    const { tex, bodyLines } = assembleTemplate(template, body, settings.layout_knobs, { atsSafe })
    const result = await compileLatex(tex, { buildDir: work, bodyLines, latexmk: latexmk! })
    if (!result.ok) throw new Error(result.diagnostics.map(({ message }) => message).join('\n'))
    return extractPdf(result.pdfPath)
  }

  it('compiles one page with the same whitespace-normalized text as the bundled reference', async () => {
    const local = await render(false)
    const reference = await extractPdf(templatePath('resume_baseline_reference.pdf'))
    expect(local.pageCount).toBe(1)
    expect(normalizePdfText(local.text)).toBe(normalizePdfText(reference.text))
  }, 45_000)

  it('exports an ATS safe PDF without the header warning', async () => {
    const pdf = await render(true)
    expect(checkParseIntegrity(pdf)).toEqual({ ok: true, issues: [] })
  }, 45_000)

  it('detects white, tiny and off-page text in the PDF output', async () => {
    const source = '\\documentclass{article}\n\\usepackage{xcolor}\n\\begin{document}\n' +
      '\\textcolor[RGB]{252,252,252}{Pale words}\\par\n' +
      '{\\fontsize{5}{5}\\selectfont Tiny words}\\par\n' +
      '\\noindent\\hspace*{-4in}Outside the page\\par\n' +
      '\\end{document}\n'
    const result = await compileLatex(source, { buildDir: work, latexmk: latexmk! })
    if (!result.ok) throw new Error(result.diagnostics.map(({ message }) => message).join('\n'))
    const pdf = await extractPdf(result.pdfPath)
    expect(pdf.pages[0].items.find(({ text }) => text === 'Pale words')?.fillColor).toBe('#fcfcfc')
    expect(checkParseIntegrity(pdf, { requiredHeadings: [] }).issues.map(({ rule }) => rule))
      .toEqual(expect.arrayContaining(['near_white_text', 'tiny_text', 'off_page_text']))
  }, 45_000)
})
