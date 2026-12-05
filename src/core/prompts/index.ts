export { buildPromptContext, type PromptContext } from './context'

export function fillPrompt(template: string, vars: Record<string, string>, appendix?: string): string {
  const missing = new Set<string>()
  const prompt = template.replace(/\{\{\s*([A-Za-z_][A-Za-z_0-9]*)\s*\}\}/g, (placeholder, key: string) => {
    if (Object.hasOwn(vars, key) && typeof vars[key] === 'string') return vars[key]
    missing.add(key)
    return placeholder
  })
  if (missing.size) throw new Error('Missing prompt variables: ' + [...missing].join(', '))
  if (!appendix) return prompt
  const separator = prompt.endsWith('\n') ? '\n' : '\n\n'
  return `${prompt}${separator}## App notes\n\n${appendix}\n`
}
