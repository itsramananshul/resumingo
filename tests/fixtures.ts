import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { ResumeBody } from '../src/shared/types'
import { readJson } from '../src/core/workspace/storage'

export const packageDir = fileURLToPath(new URL('../package/', import.meta.url))
export const templatePath = (name: string): string => join(packageDir, 'templates', name)
export const fixtureText = (name: string): Promise<string> => readFile(templatePath(name), 'utf8')
export const baselineBody = (): Promise<ResumeBody> => readJson<ResumeBody>(templatePath('body_baseline.json'))
