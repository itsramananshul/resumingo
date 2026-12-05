import type { PdfText } from './index'
import { groupLines, standardHeading } from './layout'

export interface ParseIssue {
  severity: 'blocking' | 'warning'
  rule: string
  detail: string
  page?: number
}

export interface ParseOptions {
  name?: string
  email?: string
  phone?: string
  requiredHeadings?: string[]
}

const emailPattern = /[\p{L}\p{N}.!#$%&'*+/=?^_{}~-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/iu
const phonePattern = /(?:\+\d{1,3}[\s.-]+)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]*\d{3,4}[\s.-]*\d{4}\b/
const headerIcon = /^[*#\u00ef\u00a7\u0080-\u009f]$/u
const digits = (text: string): string => text.replace(/\D/g, '')
const normalizeName = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

function nearWhite(color: string): boolean {
  const hex = /^#([a-f0-9]{6})$/i.exec(color)?.[1]
  return Boolean(hex && [0, 2, 4].every((index) => Number.parseInt(hex.slice(index, index + 2), 16) >= 245))
}

export function checkParseIntegrity(pdf: PdfText, options: ParseOptions = {}): {
  ok: boolean
  issues: ParseIssue[]
} {
  const issues: ParseIssue[] = []
  const add = (rule: string, detail: string, page?: number, severity: ParseIssue['severity'] = 'blocking'): void => {
    issues.push({ rule, detail, severity, ...(page === undefined ? {} : { page }) })
  }

  if (pdf.pageCount !== 1) add('page_count', 'Expected 1 page, found ' + pdf.pageCount + '.')
  const pageLines = pdf.pages.map((page) => groupLines(page))
  const firstPage = pageLines[0] ?? []
  const firstSection = firstPage.findIndex(({ text }) => standardHeading.test(text))
  const header = firstPage.slice(0, firstSection < 0 ? 4 : firstSection)
  const contacts = header.map(({ text }) => text).join('\n')
  const actualName = header[0]?.text ?? ''
  if (options.name ? !normalizeName(actualName).includes(normalizeName(options.name)) :
    !/^\p{L}[\p{L}\p{M}.'’-]*(?:\s+[\p{L}\p{M}.'’-]+)+$/u.test(actualName)) {
    add('missing_name', 'The name could not be extracted from the header.')
  }
  if (options.email ? !contacts.toLowerCase().includes(options.email.toLowerCase()) : !emailPattern.test(contacts)) {
    add('missing_email', 'The email could not be extracted from the header.')
  }
  if (options.phone ? !digits(contacts).includes(digits(options.phone)) : !phonePattern.test(contacts)) {
    add('missing_phone', 'The phone number could not be extracted from the header.')
  }

  const icons = header.filter(({ text }) =>
    emailPattern.test(text) || phonePattern.test(text) || /\b(?:https?:\/\/|www\.|[\w-]+\.(?:com|org|net|dev)\b)/i.test(text)
  ).flatMap(({ items }) => items.map(({ text }) => text.trim()).filter((text) => headerIcon.test(text)))
  if (icons.length) {
    const codes = [...new Set(icons)].map((icon) => 'U+' + icon.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))
    add('header_icon_junk', 'Contact icons extract as ' + codes.join(', ') + '.', 1, 'warning')
  }

  const headings = new Set(pageLines.flat().map(({ text }) => text.toLowerCase().replace(/^technical /, '')))
  for (const required of options.requiredHeadings ?? ['Education', 'Experience', 'Projects', 'Skills']) {
    if (!headings.has(required.toLowerCase().replace(/^technical /, ''))) {
      add('missing_heading', 'Missing heading: ' + required)
    }
  }

  for (const page of pdf.pages) {
    if (/[\uE000-\uF8FF]/u.test(page.text)) add('private_use_glyph', 'Private Use Area glyph found.', page.number)
    if (/\uFFFD/u.test(page.text)) add('replacement_glyph', 'Unicode replacement glyph found.', page.number)
    if (/[\uFB00-\uFB06]/u.test(page.text)) add('ligature', 'A ligature character found in the text layer.', page.number)
    const items = page.items.filter(({ text }) => text.trim())
    if (items.some(({ fillColors }) => fillColors.some(nearWhite))) {
      add('near_white_text', 'Near white text found.', page.number)
    }
    if (items.some(({ invisible }) => invisible)) add('invisible_text', 'Invisible text found.', page.number)
    // The template intentionally renders bullet markers in a small symbol font.
    if (items.some(({ text, fontSize }) => text.trim() !== '\u2022' && fontSize < 6)) {
      add('tiny_text', 'Text smaller than 6 pt found.', page.number)
    }
    if (page.offPageText.length || items.some(({ x, y, width }) =>
      x < -0.5 || y < -0.5 || x + width > page.width + 0.5 || y > page.height + 0.5)) {
      add('off_page_text', 'Text outside the page box found.', page.number)
    }
    const positions = new Map(pageLines[page.number - 1].flatMap((line) => line.items.map((item) => [item, line.y])))
    const ordered = items.map((item) => positions.get(item) ?? item.y)
    if (ordered.some((line, index) => index > 0 && line < ordered[index - 1] - 4)) {
      add('reading_order', 'The text layer moves back up the page.', page.number)
    }
  }

  return { ok: !issues.some(({ severity }) => severity === 'blocking'), issues }
}
