import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { ResumeBody } from '../src/shared/types'
import { findExecutable } from '../src/core/doctor/executable'
import { latexEnvironment } from '../src/core/latex/environment'
import { readJson } from '../src/core/workspace/storage'

export const packageDir = fileURLToPath(new URL('../package/', import.meta.url))
export const templatePath = (name: string): string => join(packageDir, 'templates', name)
export const fixtureText = (name: string): Promise<string> => readFile(templatePath(name), 'utf8')
export const baselineBody = (): Promise<ResumeBody> => readJson<ResumeBody>(templatePath('body_baseline.json'))

export async function latexAvailable(suite: string): Promise<boolean> {
  const env = await latexEnvironment()
  const tools = ['latexmk', 'pdflatex']
  const found = await Promise.all(tools.map((tool) => findExecutable(tool, { env })))
  const missing = tools.filter((_, index) => !found[index])
  if (missing.length) console.info('Skipping ' + suite + ' tests because these tools are missing from PATH: ' + missing.join(', ') + '.')
  return missing.length === 0
}
