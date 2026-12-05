import type { Margins } from '../../shared/types'
import type { BuiltInTemplate } from '../../shared/template'
import { rebuildTemplateContacts, setTemplateFooter } from './template'
import { applyTemplateOptions } from './template-options'

export interface TemplateParameters {
  paper: 'letterpaper' | 'a4paper'
  margins: Margins
  font: 'computer_modern' | 'times' | 'helvetica'
  body_size: 10 | 11 | 12
  alignment: 'center' | 'left'
  name_size: number
  name_style: 'plain' | 'bold' | 'small_caps' | 'italic'
  contact_rows: 'source' | 'single'
  contact_separator: 'dot' | 'bar' | 'space' | 'source'
  contact_size: number
  contact_gap: number
  contact_icons: boolean
  underline_links: boolean
  section_style: 'plain' | 'bold' | 'caps' | 'small_caps'
  section_size: number
  section_rule: 'none' | 'black' | 'light'
  entry_layout: 'right_dates' | 'inline_dates'
  bullet_style: 'dot' | 'dash' | 'circle'
  line_spacing: number
  section_gap: number
  bullet_gap: number
  entry_gap: number
  footer_text: string
}

const modern: TemplateParameters = {
  paper: 'letterpaper', margins: { left: 0.56, right: 0.56, top: 0.42, bottom: 0.35 },
  font: 'helvetica', body_size: 10, alignment: 'left', name_size: 23, name_style: 'bold',
  contact_rows: 'source', contact_separator: 'bar', contact_size: 9, contact_gap: 1, contact_icons: false, underline_links: false,
  section_style: 'bold', section_size: 11, section_rule: 'light', entry_layout: 'right_dates',
  bullet_style: 'dot', line_spacing: 0.94, section_gap: 5, bullet_gap: 0, entry_gap: -3, footer_text: ''
}
const compact: TemplateParameters = {
  ...modern, margins: { left: 0.45, right: 0.45, top: 0.3, bottom: 0.3 },
  font: 'times', alignment: 'center', name_size: 18, contact_size: 8,
  section_style: 'small_caps', section_size: 11, section_rule: 'none',
  line_spacing: 0.88, section_gap: 4, entry_gap: -5
}

export function presetTemplate(id: Exclude<BuiltInTemplate, 'classic'>, header: { name: string; contact_lines: string[] },
  footer: string[]): string {
  return generateTemplate({ ...(id === 'modern' ? modern : compact), footer_text: footer.join('\n') }, header)
}

export function generateTemplate(p: TemplateParameters, header: { name: string; contact_lines: string[] }): string {
  const points = (value: number) => Number(value.toFixed(2))
  const font = { computer_modern: [], times: ['\\usepackage{mathptmx}'],
    helvetica: ['\\usepackage{helvet}', '\\renewcommand{\\familydefault}{\\sfdefault}'] }[p.font]
  const nameStyle = { plain: '', bold: '\\bfseries ', small_caps: '\\scshape ', italic: '\\itshape ' }[p.name_style]
  const headingStyle = { plain: '', bold: '\\bfseries', caps: '\\bfseries', small_caps: '\\scshape' }[p.section_style]
  const rule = { none: '', black: '[\\titlerule]', light: '[{\\color{black!35}\\titlerule[0.35pt]}]' }[p.section_rule]
  const bullet = { dot: '$\\vcenter{\\hbox{\\tiny$\\bullet$}}$', dash: '\\textendash', circle: '$\\circ$' }[p.bullet_style]
  const geometry = Object.entries(p.margins).map(([key, value]) => key + '=' + points(value) + 'in').join(',')
  const entries = p.entry_layout === 'right_dates' ? [
    '\\begin{tabular*}{\\linewidth}[t]{l@{\\extracolsep{\\fill}}r}',
    '\\textbf{#1} & \\textit{\\small #2} \\\\',
    '\\textit{\\small #3} & \\textbf{\\small #4} \\\\',
    '\\end{tabular*}\\vspace{-6pt}'
  ] : [
    '{\\textbf{#1}\\quad\\textit{\\small #2}}\\par',
    '{\\small\\textit{#3}\\quad\\textbf{#4}}\\vspace{-4pt}'
  ]

  const tex = [
    '% Resumingo source spacing',
    '% Resumingo contact: ' + p.contact_separator + ' ' + points(p.contact_size) + ' ' + points(p.contact_gap),
    '\\documentclass[' + p.paper + ',' + p.body_size + 'pt]{article}',
    '\\usepackage[T1]{fontenc}',
    ...font,
    '\\usepackage{titlesec,enumitem,xcolor,fontawesome5}',
    '\\usepackage[hidelinks]{hyperref}',
    '\\usepackage[' + geometry + ']{geometry}  % @knob:margins',
    '\\input{glyphtounicode}',
    '\\pdfgentounicode=1',
    '\\pagestyle{empty}',
    '\\raggedright',
    '\\raggedbottom',
    '\\setlength{\\tabcolsep}{0pt}',
    '\\titleformat{\\section}{\\raggedright\\fontsize{' + points(p.section_size) + '}{' + points(p.section_size + 2) +
      '}\\selectfont' + headingStyle + '}{}{0em}{' + (p.section_style === 'caps' ? '\\MakeUppercase' : '') + '}' + rule,
    '\\titlespacing*{\\section}{0pt}{' + points(p.section_gap) + 'pt}{2pt}  % @knob:section_spacing',
    '\\newcommand{\\resumeItem}[1]{\\item\\small{#1}}',
    '\\newcommand{\\resumeSubheading}[4]{\\item',
    ...entries,
    '}',
    '\\newcommand{\\resumeSubHeadingListStart}{\\begin{itemize}[leftmargin=0pt,label={},topsep=1pt,itemsep=1pt,parsep=0pt]}',
    '\\newcommand{\\resumeSubHeadingListEnd}{\\end{itemize}}',
    '\\newcommand{\\resumeItemListStart}{\\begin{itemize}[leftmargin=12pt,label={' + bullet +
      '},topsep=3pt,parsep=0pt,itemsep=' + points(p.bullet_gap) + 'pt]}  % @knob:bullet_gap',
    '\\newcommand{\\resumeItemListEnd}{\\end{itemize}\\vspace{' + points(p.entry_gap) + 'pt}}  % @knob:entry_gap',
    '\\linespread{' + points(p.line_spacing) + '}  % @knob:line_spacing',
    '\\begin{document}',
    '\\begin{center}',
    p.alignment === 'left' ? '\\raggedright' : '\\centering',
    '    {\\fontsize{' + points(p.name_size) + '}{' + points(p.name_size + 2) + '}\\selectfont ' + nameStyle + 'Name} \\\\ \\vspace{' + points(p.contact_gap) + 'pt}',
    '\\end{center}',
    '\\linespread{' + points(p.line_spacing) + '}  % @knob:line_spacing',
    '%=========== BEGIN TAILORED BODY ===========',
    '%%RESUME_BODY%%',
    '%=========== END TAILORED BODY ===========',
    '\\end{document}',
    ''
  ].join('\n')
  const lines = p.contact_rows === 'single' ? [header.contact_lines.join(' | ')] : header.contact_lines
  const configured = setTemplateFooter(rebuildTemplateContacts(tex, { name: header.name, contact_lines: lines }), p.footer_text.split(/\r?\n/))
  return applyTemplateOptions(configured, { contact_icons: p.contact_icons, underline_links: p.underline_links }, lines)
}
