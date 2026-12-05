import { rewriteTemplateQr } from './qr'
import { esc } from './render'
import type { KnobRange, LayoutKnobs, Margins } from '../../shared/types'
import { customizeBody } from './template-sections'

export interface KnobValues {
  line_spacing: number
  bullet_gap_pt: number
  entry_gap_pt: number
  section_spacing_pt: number
  margins_in: Partial<Margins>
}

export interface BodyLines {
  startLine: number
  endLine: number
}

export interface AssembledResume {
  tex: string
  bodyLines: BodyLines
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || Number.isNaN(max) || min > max) {
    throw new Error('Invalid LaTeX layout knob or bounds.')
  }
  return Math.min(Math.max(value, min), max)
}

function knob(value: number | undefined, range: KnobRange): number {
  return clamp(value ?? range.default, range.min, range.max)
}

const number = '-?\\d+(?:\\.\\d+)?'
const bodyPlaceholder = /^[ \t]*%%RESUME_BODY%%[ \t]*(?=\r?$)/gm

export function applyKnobs(template: string, limits: LayoutKnobs, values: Partial<KnobValues> = {}): string {
  const preserveDefaults = /^% Resumingo source spacing\r?$/m.test(template)
  const overrides: Record<string, unknown> = { line_spacing: values.line_spacing, section_spacing: values.section_spacing_pt,
    bullet_gap: values.bullet_gap_pt, entry_gap: values.entry_gap_pt, margins: values.margins_in }
  return template.replace(/^.*% @knob:([a-z_]+).*$/gm, (line: string, name: string) => {
    if (preserveDefaults && overrides[name] === undefined) return line
    switch (name) {
      case 'line_spacing':
        return line.replace(new RegExp('(\\\\linespread\\{)' + number + '(\\})'),
          (_, prefix, suffix) => prefix + knob(values.line_spacing, limits.line_spacing) + suffix)
      case 'section_spacing':
        return line.replace(new RegExp('(\\\\titlespacing\\*\\{\\\\section\\}\\{[^}]+\\}\\{)' + number + '(pt\\})'),
          (_, prefix, suffix) => prefix + knob(values.section_spacing_pt, limits.section_spacing_pt) + suffix)
      case 'bullet_gap':
        return line.replace(new RegExp('(itemsep=)' + number + '(pt)'),
          (_, prefix, suffix) => prefix + knob(values.bullet_gap_pt, limits.bullet_gap_pt) + suffix)
      case 'entry_gap':
        return line.replace(new RegExp('(\\\\vspace\\{)' + number + '(pt\\})'),
          (_, prefix, suffix) => prefix + knob(values.entry_gap_pt, limits.entry_gap_pt) + suffix)
      case 'margins':
        return line.replace(new RegExp('(left|right|top|bottom)=' + number + 'in', 'g'),
          (original, side: keyof Margins) => {
            const value = values.margins_in?.[side] ?? (preserveDefaults ? undefined : limits.margins_in[side])
            return value === undefined ? original : side + '=' + clamp(value,
              limits.margins_in.min_any, limits.margins_in.max_any ?? Infinity) + 'in'
          })
      default:
        return line
    }
  })
}

export function splitTemplate(tex: string): { header: string; body: string; footer: string } {
  const begin = /^%[^\r\n]*\bBEGIN TAILORED BODY\b[^\r\n]*(?:\r?\n|$)/m.exec(tex)
  const end = /^%[^\r\n]*\bEND TAILORED BODY\b[^\r\n]*$/m.exec(tex)
  if (begin || end) {
    if (!begin || !end || end.index < begin.index + begin[0].length) {
      throw new Error('The LaTeX body markers are incomplete or out of order.')
    }
    const start = begin.index + begin[0].length
    return { header: tex.slice(0, start), body: tex.slice(start, end.index), footer: tex.slice(end.index) }
  }

  // A saved template from an imported Base has a placeholder instead of resume sections.
  const placeholder = [...tex.matchAll(bodyPlaceholder)]
  if (placeholder.length === 1) {
    const start = placeholder[0].index
    const newline = tex.indexOf('\n', start)
    const finish = newline === -1 ? tex.length : newline + 1
    return { header: tex.slice(0, start), body: tex.slice(start, finish), footer: tex.slice(finish) }
  }

  const document = /\\begin\s*\{document\}/.exec(tex)
  const documentStart = document ? document.index + document[0].length : 0
  const content = tex.slice(documentStart)
  const first = /^[ \t]*(?:%-+SUMMARY-+[^\r\n]*|%-+EDUCATION-+[^\r\n]*|\\section\s*\{[^}]+\})/im.exec(content)
  if (!first) throw new Error('No resume section found in the LaTeX document.')
  const start = documentStart + first.index
  const afterStart = tex.slice(start)
  const coOp = /^[ \t]*%-+[ \t]*CO-OP AVAILABILITY\b[^\r\n]*|^[ \t]*\\begin\{center\}[ \t]*\r?\n[^\r\n]*Available for Co-op\b/im.exec(afterStart)
  const endDocument = /^[ \t]*\\end\s*\{document\}/m.exec(afterStart)
  const finish = start + (coOp?.index ?? endDocument?.index ?? afterStart.length)
  return { header: tex.slice(0, start), body: tex.slice(start, finish), footer: tex.slice(finish) }
}

const icon = '\\\\fa(?:MapMarker|Phone|Envelope|Linkedin|Github|Globe)\\b'

export function makeAtsSafe(tex: string): string {
  const { header, body, footer } = splitTemplate(tex)
  const icons = new RegExp(
    '(?:\\\\raisebox\\{[^{}]*\\}(?:\\[[^\\]]*\\]){0,2}[ \\t]*)?' +
    '(?:\\{[ \\t]*' + icon + '[ \\t]*\\}|' + icon + '(?:\\{\\})?)' +
    '(?:\\\\[ \\t]+|[ \\t]+)?', 'g'
  )
  return header.replace(icons, '') + body + footer
}

export function assembleTemplate(
  template: string,
  body: string,
  limits: LayoutKnobs,
  options: { knobs?: Partial<KnobValues>; atsSafe?: boolean } = {}
): AssembledResume {
  const configured = applyKnobs(template, limits, options.knobs)
  const matches = [...configured.matchAll(bodyPlaceholder)]
  if (matches.length !== 1) throw new Error('Expected one %%RESUME_BODY%% line in the LaTeX template.')
  const lineEnding = configured.includes('\r\n') ? '\r\n' : '\n'
  // The placeholder supplies the final newline. The renderer also emits a trailing blank line.
  const inserted = customizeBody(configured, body).replace(/(?:\r?\n)+$/, '').replace(/\r?\n/g, lineEnding)
  const startLine = configured.slice(0, matches[0].index).split('\n').length
  const tex = configured.replace(bodyPlaceholder, () => inserted)
  return {
    tex: options.atsSafe ? makeAtsSafe(tex) : tex,
    bodyLines: { startLine, endLine: startLine + inserted.split('\n').length - 1 }
  }
}

const headingName = /(\{\\(?:(?:huge|Huge|LARGE|Large)|fontsize\{\d+(?:\.\d+)?\}\{\d+(?:\.\d+)?\}\\selectfont)(?:\s*\\(?:scshape|bfseries|itshape|sffamily|rmfamily)\b)*\s+)((?:\\[&%$#_{}]|\\(?:textbackslash|textasciitilde|textasciicircum|textbar)\{\}|[^{}\\\r\n])+)(\})/
const nameCommands: Record<string, string> = {
  textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textbar: '|'
}

export function templateHeaderName(template: string): string {
  const preambleEnd = /\\begin\s*\{document\}/.exec(template)
  const header = splitTemplate(template).header.slice(preambleEnd ? preambleEnd.index + preambleEnd[0].length : 0)
  return headingName.exec(header)?.[2]
    .replace(/\\(textbackslash|textasciitilde|textasciicircum|textbar)\{\}/g, (_, command: string) => nameCommands[command])
    .replace(/\\([&%$#_{}])/g, '$1').trim() ?? ''
}

export function sameHeaderName(left: string, right: string): boolean {
  const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
  return normalized(left) === normalized(right)
}

export function assertTemplateHeader(template: string, profileName: string): void {
  const name = templateHeaderName(template)
  if (!sameHeaderName(name, profileName)) {
    throw new Error('Your template header shows ' + (name || '(no name)') + ' but your profile name is ' +
      (profileName || '(blank)') + '. Upload your resume as Base again or fix the template in Settings.')
  }
}

export function contactItems(lines: readonly string[]): string[] {
  return lines.flatMap((line) => line.split(/\s*[|\u2022\u00b7]\s*/).map((value) => value.trim()).filter(Boolean))
}

const emailAddress = /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i
const phoneNumber = /^\+?[\d().\s-]+(?:\s*(?:x|ext\.?)\s*\d+)?$/i
export const isResumeEmail = (value: string): boolean => emailAddress.test(value)
export const isResumePhone = (value: string): boolean => phoneNumber.test(value) && value.replace(/\D/g, '').length >= 7

function webContact(value: string): URL | undefined {
  if (!/^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i.test(value)) return
  const address = /^https?:\/\//i.test(value) ? value : 'https://' + value
  return URL.canParse(address) ? new URL(address) : undefined
}

interface ContactStyle {
  preserveRows: boolean
  separator?: 'dot' | 'bar' | 'space' | 'source'
  size?: number
  gap?: number
}

const contactLayout = /^% Resumingo contact: (dot|bar|space|source) ([\d.]+) ([\d.]+)\r?$/m
export const nativeQr = /\\qrcode(?:\[[^\]\r\n]*\])?\{(?:\\[{}]|[^{}\r\n])*\}/g

export function rebuildTemplateContacts(template: string, header: { name: string; contact_lines: string[] },
  { preserveRows = false, updateQr = true } = {}): string {
  const layout = contactLayout.exec(template)
  const style: ContactStyle = layout ? { preserveRows: true, separator: layout[1] as ContactStyle['separator'],
    size: Number(layout[2]), gap: Number(layout[3]) } : { preserveRows }
  const parts = splitTemplate(template)
  const nl = template.includes('\r\n') ? '\r\n' : '\n'
  const document = /\\begin\s*\{document\}/.exec(parts.header)
  const start = document ? document.index + document[0].length : 0
  const documentHeader = parts.header.slice(start)
  const name = headingName.exec(documentHeader)
  const end = name && /(^[ \t]*\\vspace[^\r\n]*\r?\n)?^[ \t]*\\end\{center\}/m.exec(documentHeader.slice(name.index))
  if (!name || !end || !header.name.trim()) throw new Error('A resume name and a supported LaTeX heading are required to rebuild the template.')
  const nameEnd = name.index + name[0].length
  const newlineAfterName = documentHeader.indexOf('\n', nameEnd)
  const contactEnd = name.index + end.index
  let website: string | undefined
  const contactIcon = (icon: string, height = '-0.2') => '\\raisebox{' + height + '\\height}\\fa' + icon + '\\ '
  const urlArg = (value: string) => value.replace(/[%#]/g, '\\$&')
  const link = (href: string, label: string, icon: string) =>
    '\\href{' + urlArg(href) + '}{' + contactIcon(icon) + '\\underline{' + esc(label) + '}}'
  const details: string[] = []
  const urls: string[] = []
  function renderContact(value: string): string {
    const contact = value.replace(/^(?:email|phone|tel|location|linkedin|github|website):\s*/i, '')
    if (isResumeEmail(contact)) {
      const item = link('mailto:' + contact, contact, 'Envelope')
      details.push(item)
      return item
    }
    if (isResumePhone(contact)) {
      const item = contactIcon('Phone', '-0.1') + esc(contact)
      details.push(item)
      return item
    }
    const url = webContact(contact)
    if (url) {
      const host = url.hostname.toLowerCase()
      const icon = /(^|\.)linkedin\.com$/.test(host) ? 'Linkedin' : /(^|\.)github\.com$/.test(host) ? 'Github' : 'Globe'
      if (icon === 'Globe') website ??= url.href
      const item = link(url.href, contact, icon)
      urls.push(item)
      return item
    }
    const location = /^location:\s*/i.test(value) || /^[\p{L} .'-]+,\s*\p{Lu}[\p{L} .'-]*$/u.test(contact)
    const item = location ? contactIcon('MapMarker', '-0.1') + esc(contact) : esc(value)
    details.push(item)
    return item
  }
  const separators = { dot: ' $\\bullet$ ', bar: ' $|$ ', space: ' \\quad ' }
  const rendered = header.contact_lines.map((line) => {
    const observed = line.includes('|') ? 'bar' : /[\u2022\u00b7]/.test(line) ? 'dot' : 'space'
    const separator = separators[style.separator === 'source' ? observed : style.separator ?? 'dot']
    return contactItems([line]).map(renderContact).join(separator)
  })
  const rows = (style.preserveRows ? rendered : [details.join(' $\\bullet$ '), urls.join(' $|$ ')]).filter(Boolean)
  const size = style.size === undefined ? '\\small' : '\\fontsize{' + style.size + '}{' + (style.size + 2) + '}\\selectfont'
  const rowsTex = rows.map((row, i) =>
    '    ' + size + ' ' + row + (i + 1 < rows.length ? ' \\\\ \\vspace{' + (style.gap ?? 1) + 'pt}' : '') + nl).join('')
  const nameTail = rows.length ? documentHeader.slice(nameEnd, newlineAfterName + 1) : nl
  const heading = parts.header.slice(0, start) + documentHeader.slice(0, name.index) +
    name[1] + esc(header.name.trim()) + name[3] + nameTail +
    rowsTex + documentHeader.slice(contactEnd)
  const oldQr = [...documentHeader.matchAll(nativeQr)][0]?.[0]
  const updatedQr = (command: string) => {
    if (!updateQr) return command
    return website ? command.replace(/\{[^{}]*\}$/, () => '{' + urlArg(website!) + '}') : ''
  }
  const replaced = heading.replace(nativeQr, updatedQr)
  const withQr = oldQr && updatedQr(oldQr) && !replaced.includes('\\qrcode') ? replaced.replace(/^[ \t]*\\end\{center\}/m,
    (line) => '    \\\\ ' + updatedQr(oldQr) + nl + line) : replaced
  const full = withQr + parts.body + parts.footer
  return updateQr ? rewriteTemplateQr(full, website ?? null, false) : full
}

const footerBlock = /(?:^[ \t]*%[-]+[ \t]*(?:CO-OP AVAILABILITY|RESUMINGO FOOTER)[^\r\n]*\r?\n)?^[ \t]*\\begin\{center\}[ \t]*\r?\n[\s\S]*?^[ \t]*\\end\{center\}[ \t]*\r?\n?/m

export function templateFooterText(template: string): string {
  const footer = footerBlock.exec(splitTemplate(template).footer)?.[0] ?? ''
  return [...footer.matchAll(/\\textbf\{((?:\\[&%$#_{}]|[^{}\\])*)\}/g)]
    .map((match) => match[1].replace(/\\([&%$#_{}])/g, '$1')).join('\n')
}

export function setTemplateFooter(template: string, footerLines: readonly string[]): string {
  const parts = splitTemplate(template)
  const nl = template.includes('\r\n') ? '\r\n' : '\n'
  const footer = footerLines.map((value) => value.trim()).filter(Boolean)
  const oldFooter = footerBlock.exec(parts.footer)
  const footerContent = footer.length ? '\\begin{center}' + nl +
    footer.map((line) => '    \\small \\textbf{' + esc(line) + '}').join(' \\\\' + nl) + nl + '\\end{center}' + nl : ''
  const newFooter = oldFooter ? parts.footer.replace(footerBlock, () => footerContent) :
    parts.footer.replace(/^[ \t]*\\end\s*\{document\}/m, (line) => footerContent + line)
  return parts.header + parts.body + newFooter
}

export function rebuildTemplateHeader(template: string, header: { name: string; contact_lines: string[] },
  footerLines: readonly string[]): string {
  return setTemplateFooter(rebuildTemplateContacts(template, header), footerLines)
}
