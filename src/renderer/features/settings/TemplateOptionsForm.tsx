import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { sectionTitles, templateSections, type TemplateDefaults, type TemplateOptions } from '../../../shared/template'
import { Button, Input } from '../../components/ui'

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return <label className="flex min-h-8 items-center gap-2 text-sm">
    <input type="checkbox" className="size-4 accent-accent" checked={checked}
      onChange={(event) => onChange(event.target.checked)} />
    {children}
  </label>
}

export function TemplateOptionsForm({ options, defaults, onChange, disabled }: {
  options: TemplateOptions
  defaults: TemplateDefaults
  onChange: (options: TemplateOptions) => void
  disabled: boolean
}) {
  const set = <K extends keyof TemplateOptions,>(key: K, value: TemplateOptions[K]) => onChange({ ...options, [key]: value })
  const footer = options.footer_text ?? defaults.footer_text
  const link = options.qr_code_link ?? defaults.qr_code_link
  const order = options.section_order ?? templateSections
  const move = (index: number, offset: number) => {
    const next = [...order]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    set('section_order', next)
  }
  const field = 'w-full rounded-md border border-border bg-subtle px-2.5 py-2 text-sm text-foreground'

  return <fieldset disabled={disabled} className="min-w-0 space-y-4">
    <legend className="pb-2 text-sm font-semibold">Template options</legend>
    <div>
      <Toggle checked={options.footer_enabled ?? !!footer} onChange={(value) => set('footer_enabled', value)}>Show footer</Toggle>
      <label className="block space-y-1 text-xs text-muted">
        <span>Footer text</span>
        <textarea className={field} rows={2} maxLength={1200} value={footer} name="template-footer"
          onChange={(event) => set('footer_text', event.target.value)} />
      </label>
    </div>
    <div>
      <Toggle checked={options.qr_enabled ?? !!link} onChange={(value) => set('qr_enabled', value)}>Show QR code</Toggle>
      <label className="block space-y-1 text-xs text-muted">
        <span>QR code link</span>
        <Input value={link} maxLength={1200} name="template-qr-url" inputMode="url" spellCheck={false}
          placeholder="https://example.com" onChange={(event) => set('qr_code_link', event.target.value)} />
      </label>
    </div>
    <div>
      <Toggle checked={options.contact_icons ?? defaults.contact_icons} onChange={(value) => set('contact_icons', value)}>Show contact icons</Toggle>
      <Toggle checked={options.underline_links ?? defaults.underline_links} onChange={(value) => set('underline_links', value)}>Underline header links</Toggle>
      <label className="block space-y-1 text-xs text-muted">
        <span>Contact lines</span>
        <textarea className={field} rows={3} name="template-contacts" spellCheck={false}
          value={(options.contact_lines ?? defaults.contact_lines).join('\n')}
          onChange={(event) => set('contact_lines', event.target.value.split('\n'))} />
      </label>
    </div>
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted">Section titles and order</p>
      {order.map((key, index) => <div key={key} className="flex items-center gap-1">
        <Input aria-label={sectionTitles[key] + ' section title'} className="min-w-0 flex-1" maxLength={70}
          value={options.section_titles?.[key] ?? sectionTitles[key]} name={'template-section-' + key}
          onChange={(event) => set('section_titles', { ...options.section_titles, [key]: event.target.value })} />
        <Button size="icon" variant="ghost" disabled={index === 0} aria-label={'Move ' + sectionTitles[key] + ' up'}
          onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden /></Button>
        <Button size="icon" variant="ghost" disabled={index === order.length - 1} aria-label={'Move ' + sectionTitles[key] + ' down'}
          onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden /></Button>
      </div>)}
    </div>
  </fieldset>
}
