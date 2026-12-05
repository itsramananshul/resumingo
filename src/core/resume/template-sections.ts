import { templateSections, type TemplateOptions } from '../../shared/template'
import { esc } from './render'

const sectionOptions = /^% Resumingo sections: ([^\r\n]+)\r?\n/m
const sectionMarker = /^[ \t]*%-{3,}(EDUCATION|EXPERIENCE|PROJECTS|AWARDS|TECHNICAL SKILLS)-{3,}[ \t]*\r?\n(?:[ \t]*\\vspace\{[^}\r\n]+\}\r?\n)?[ \t]*\\section\{[^\r\n]+\}/gm

export function setTemplateSections(template: string, options: TemplateOptions): string {
  if (!options.section_order && !options.section_titles) return template
  const newline = template.includes('\r\n') ? '\r\n' : '\n'
  return '% Resumingo sections: ' + encodeURIComponent(JSON.stringify({
    section_order: options.section_order, section_titles: options.section_titles
  })) + newline + template.replace(sectionOptions, '')
}

export function customizeBody(template: string, body: string): string {
  const setting = sectionOptions.exec(template)
  if (!setting) return body
  const options = JSON.parse(decodeURIComponent(setting[1])) as TemplateOptions
  const sections = [...body.matchAll(sectionMarker)]
  if (!sections.length) return body
  const keys = { EDUCATION: 'education', EXPERIENCE: 'experience', PROJECTS: 'projects', AWARDS: 'awards',
    'TECHNICAL SKILLS': 'skills' } as const
  const content = new Map(sections.map((match, index) => {
    const key = keys[match[1] as keyof typeof keys]
    const title = options.section_titles?.[key]
    const heading = title ? match[0].replace(/\\section\{[^\r\n]+\}$/, () => '\\section{' + esc(title) + '}') : match[0]
    return [key, heading + body.slice(match.index + match[0].length, sections[index + 1]?.index)]
  }))
  return body.slice(0, sections[0].index) + (options.section_order ?? templateSections).map((key) => content.get(key)).join('')
}
