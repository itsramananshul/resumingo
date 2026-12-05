import { sectionTitles, templateSections, type TemplateDefaults, type TemplateOptions } from '../../shared/template'
import { rewriteTemplateQr, templateQrLink } from './qr'
import { makeAtsSafe, nativeQr, rebuildTemplateContacts, setTemplateFooter, splitTemplate,
  templateFooterText, templateHeaderName } from './template'
import { setTemplateSections } from './template-sections'

export const activeTemplatePath = 'template/resume_template.tex'
export const sourceTemplatePath = 'template/source.tex'

export function normalizeTemplateOptions(input: unknown): TemplateOptions {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid template options.')
  const options = input as TemplateOptions
  const result: TemplateOptions = {}
  for (const key of ['footer_enabled', 'qr_enabled', 'contact_icons', 'underline_links'] as const) {
    if (options[key] === undefined) continue
    if (typeof options[key] !== 'boolean') throw new Error('Invalid template toggle.')
    result[key] = options[key]
  }
  for (const key of ['footer_text', 'qr_code_link'] as const) {
    const value = options[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.length > 1200 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
      throw new Error('Invalid template text.')
    }
    result[key] = value.trim()
  }
  if (result.qr_code_link && (!/^https?:\/\/\S+$/i.test(result.qr_code_link) || !URL.canParse(result.qr_code_link))) {
    throw new Error('Enter an HTTP or HTTPS QR code link.')
  }
  const lines = options.contact_lines
  if (lines !== undefined) {
    if (!Array.isArray(lines) || lines.length > 8 ||
      !lines.every((line) => typeof line === 'string' && line.length <= 240 && !/[\x00-\x1f]/.test(line))) {
      throw new Error('Use up to eight contact lines of at most 240 characters each.')
    }
    result.contact_lines = lines.map((line) => line.trim()).filter(Boolean)
  }
  const order = options.section_order
  if (order !== undefined) {
    if (!Array.isArray(order) || order.length !== templateSections.length || new Set(order).size !== order.length ||
      !order.every((section) => templateSections.includes(section))) throw new Error('Choose an order for all five sections.')
    result.section_order = order
  }
  const titles = options.section_titles
  if (titles !== undefined) {
    if (!titles || typeof titles !== 'object' || Array.isArray(titles)) throw new Error('Invalid section titles.')
    result.section_titles = {}
    for (const key of templateSections) {
      const title = titles[key]
      if (title === undefined) continue
      if (typeof title !== 'string' || title.length > 70 || /[\x00-\x1f]/.test(title)) throw new Error('Invalid section title.')
      if (title.trim() && title.trim() !== sectionTitles[key]) result.section_titles[key] = title.trim()
    }
    if (!Object.keys(result.section_titles).length) delete result.section_titles
  }
  return result
}

export function templateQrUrl(template: string): string {
  return templateQrLink(template) || [...splitTemplate(template).header.matchAll(nativeQr)][0]?.[0]
    .match(/\{([^{}\r\n]+)\}$/)?.[1].replace(/\\([%#])/g, '$1') || ''
}

export function templateDefaults(tex: string, contactLines: string[]): TemplateDefaults {
  const { header } = splitTemplate(tex)
  return { contact_lines: contactLines, footer_text: templateFooterText(tex), qr_code_link: templateQrUrl(tex),
    contact_icons: /\\fa(?:MapMarker|Phone|Envelope|Linkedin|Github|Globe)\b/.test(header),
    underline_links: /\\underline\{/.test(header) }
}

export function applyTemplateOptions(source: string, options: TemplateOptions, contactLines: string[] = []): string {
  let tex = source
  const defaults = templateDefaults(source, contactLines)
  const rebuild = options.contact_lines !== undefined || (options.contact_icons === true && !defaults.contact_icons) ||
    (options.underline_links === true && !defaults.underline_links)
  if (rebuild) {
    const packageLine = (pkg: string, option = '') => new RegExp('\\\\usepackage(?:\\[[^\\]]*\\])?\\{[^}]*\\b' + pkg + '\\b[^}]*\\}').test(source)
      ? '' : '\\usepackage' + option + '{' + pkg + '}\n'
    const dependencies = packageLine('fontawesome5') + packageLine('hyperref', '[hidelinks]')
    tex = source.replace(/\\begin\s*\{document\}/, (line) => dependencies + line)
    tex = rebuildTemplateContacts(tex, { name: templateHeaderName(source), contact_lines: options.contact_lines ?? contactLines },
      { preserveRows: true, updateQr: false })
  }
  if (!(options.contact_icons ?? defaults.contact_icons)) tex = makeAtsSafe(tex)
  if (!(options.underline_links ?? defaults.underline_links)) {
    const { header, body, footer } = splitTemplate(tex)
    tex = header.replace(/\\underline(?=\{)/g, '') + body + footer
  }
  if (options.footer_enabled === false) tex = setTemplateFooter(tex, [])
  else if (options.footer_text !== undefined) tex = setTemplateFooter(tex, options.footer_text.split(/\r?\n/))

  if (options.qr_enabled === false || options.qr_enabled === true || options.qr_code_link !== undefined) {
    const url = options.qr_enabled === false ? '' : options.qr_code_link ?? templateQrUrl(source)
    if (options.qr_enabled === true && !url) throw new Error('Enter a link to show a QR code.')
    const { header, body, footer } = splitTemplate(tex)
    const withoutNative = header.replace(new RegExp('^[ \\t]*(?:\\\\\\\\[ \\t]*)?' + nativeQr.source + '[ \\t]*(?:\\r?\\n|$)', 'gm'), '')
      .replace(nativeQr, '')
    tex = rewriteTemplateQr(withoutNative + body + footer, url || null)
  }
  return setTemplateSections(tex, options)
}
