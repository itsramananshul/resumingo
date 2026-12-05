import type { KnobRange, LayoutKnobs, Margins } from '../../shared/types'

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
  return template.replace(/^.*% @knob:([a-z_]+).*$/gm, (line: string, name: string) => {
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
          (_, side: keyof Margins) => side + '=' + clamp(
            values.margins_in?.[side] ?? limits.margins_in[side],
            limits.margins_in.min_any, limits.margins_in.max_any ?? Infinity
          ) + 'in')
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
  const inserted = body.replace(/(?:\r?\n)+$/, '').replace(/\r?\n/g, lineEnding)
  const startLine = configured.slice(0, matches[0].index).split('\n').length
  const tex = configured.replace(bodyPlaceholder, () => inserted)
  return {
    tex: options.atsSafe ? makeAtsSafe(tex) : tex,
    bodyLines: { startLine, endLine: startLine + inserted.split('\n').length - 1 }
  }
}
