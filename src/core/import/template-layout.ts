import { mkdir, mkdtemp } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import mammoth from 'mammoth'
import { findExecutable } from '../doctor/executable'
import { extractPdf, type PdfText } from '../pdf'
import { groupLines, standardHeading } from '../pdf/layout'
import { runCommand } from '../process'

const rounded = (value: number) => Math.round(value * 10) / 10

function pdfLayout(pdf: PdfText, name: string) {
  return pdf.pages.slice(0, 4).map((page) => {
    const lines = groupLines({ ...page, items: page.items.filter(({ invisible }) => !invisible) })
    const section = lines.findIndex(({ text }) => standardHeading.test(text))
    const header = section >= 0 ? lines.slice(0, section) : lines.slice(0, 5)
    const footer = lines.slice(-5)
    const body = lines.slice(section >= 0 ? section : header.length)
    const margins = {
      left: Math.min(page.width, ...body.map(({ x }) => x)),
      right: page.width - Math.max(0, ...body.flatMap(({ items }) => items.map(({ x, width }) => x + width))),
      top: Math.max(0, (lines[0]?.y ?? 0) - (lines[0]?.items[0]?.fontSize ?? 0)),
      bottom: Math.max(0, page.height - (lines.at(-1)?.y ?? 0))
    }
    const lineLayout = (line: typeof lines[number]) => ({
      text: line.text.slice(0, 350), x: rounded(line.x), y: rounded(line.y),
      runs: line.items.slice(0, 20).map((item) => ({
        x: rounded(item.x), width: rounded(item.width), size: rounded(item.fontSize), ...item.typeface
      }))
    })
    return {
      page: page.number, width: page.width, height: page.height, margins, name,
      header: header.slice(0, 10).map(lineLayout),
      headings: lines.filter(({ text }) => standardHeading.test(text)).map(lineLayout),
      body: body.slice(0, 32).map(lineLayout), footer: footer.map(lineLayout), rules: page.rules?.slice(0, 40)
    }
  })
}

function plainHtml(value: string): string {
  const symbols: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code: string) => {
      if (code[0] !== '#') return symbols[code.toLowerCase()]
      const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return point <= 0x10ffff ? String.fromCodePoint(point) : match
    }).trim()
}

function contactsNearName(lines: string[], name: string) {
  const compact = (text: string) => text.normalize('NFKC').replace(/\s/g, '').toLowerCase()
  const section = lines.findIndex((text) => standardHeading.test(text))
  const header = lines.slice(0, section >= 0 ? section : 8)
    .map((text) => text.replace(/[\p{Co}\p{Cc}]/gu, '').trim()).filter(Boolean)
  const nameLine = header.findIndex((line) => compact(line) === compact(name))
  return nameLine < 0 ? [] : header.slice(nameLine + 1).filter((line) =>
    /@|https?:|www\.|\b[\w-]+\.(?:com|org|net|edu|io|dev|me)\b|\d{3}|\s[|•·]\s/i.test(line) ||
    /^[\p{L} .'-]+,\s*\p{Lu}[\p{L} .'-]*$/u.test(line))
}

export async function readTemplateLayout(buffer: Buffer, format: 'pdf' | 'docx', name: string) {
  if (format === 'pdf') {
    const pdf = await extractPdf(buffer, { includeLayout: true })
    const pages = pdfLayout(pdf, name)
    const first = pdf.pages[0]
    const textLines = first ? groupLines({ ...first, items: first.items.filter((item) =>
      !item.invisible && !/fontawesome|dingbat|wingdings|materialicons/i.test(item.typeface?.family ?? '')) }) : []
    const contactLines = contactsNearName(textLines.map(({ text }) => text), name)
    return { description: JSON.stringify({ format, pages }), pageCount: pdf.pageCount, text: pdf.text, contactLines }
  }
  const { value } = await mammoth.convertToHtml({ buffer }, { styleMap: [
    "p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"
  ] })
  const paragraphs = [...value.matchAll(/<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, 180).flatMap((match) => {
    const text = plainHtml(match[2])
    return text ? [{ style: match[1].toLowerCase(), text,
      bold: /<(?:strong|b)\b/i.test(match[2]), italic: /<(?:em|i)\b/i.test(match[2]) }] : []
  })
  const lines = paragraphs.map(({ text }) => text)
  return { description: JSON.stringify({ format, paragraphs }), pageCount: 0, paragraphs,
    text: lines.join('\n'), contactLines: contactsNearName(lines, name) }
}

/** Mammoth provides the structure even when a local Word-to-PDF renderer is unavailable. */
export async function previewWordPages(source: string, buildDir: string, signal?: AbortSignal) {
  const executable = await findExecutable('soffice').catch(() => undefined)
  if (!executable) return
  await mkdir(buildDir, { recursive: true })
  const directory = await mkdtemp(join(buildDir, 'word-'))
  const profile = pathToFileURL(join(directory, 'profile')).href
  const pdfPath = join(directory, basename(source, '.docx') + '.pdf')
  try {
    const result = await runCommand(executable, ['-env:UserInstallation=' + profile, '--headless', '--convert-to', 'pdf',
      '--outdir', directory, source], { signal, timeoutMs: 25_000 })
    if (result.code === 0 && !result.stopped) return { pdfPath, pageCount: (await extractPdf(pdfPath)).pageCount }
  } catch {
    // Fall back to the structured original when a converter cannot render the file.
  }
  signal?.throwIfAborted()
}
