export const templateSections = ['education', 'experience', 'projects', 'awards', 'skills'] as const
export type TemplateSection = typeof templateSections[number]

export const sectionTitles: Record<TemplateSection, string> = {
  education: 'Education', experience: 'Experience', projects: 'Projects', awards: 'Awards & Honors', skills: 'Technical Skills'
}

export const builtInTemplates = ['classic', 'modern', 'compact'] as const
export type BuiltInTemplate = typeof builtInTemplates[number]
export type TemplateChoice = BuiltInTemplate | 'keep' | 'current'

export interface TemplateOptions {
  footer_enabled?: boolean
  footer_text?: string
  qr_enabled?: boolean
  qr_code_link?: string
  contact_icons?: boolean
  contact_lines?: string[]
  underline_links?: boolean
  section_order?: TemplateSection[]
  section_titles?: Partial<Record<TemplateSection, string>>
}

export interface TemplateSettings extends TemplateOptions {
  choice: TemplateChoice
}

export interface TemplateResume {
  id: string
  version: string
}

export interface TemplateDefaults {
  footer_text: string
  qr_code_link: string
  contact_icons: boolean
  contact_lines: string[]
  underline_links: boolean
}

export interface TemplateDraft {
  id: string
  options: TemplateOptions
  defaults: TemplateDefaults
  original: { pdfPath: string | null; pageCount: number;
    paragraphs?: { style: string; text: string; bold: boolean; italic: boolean }[] } | null
}

export interface TemplatePreview {
  pdfPath: string
  pageCount: number
  revision: string
}
