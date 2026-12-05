import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { FactSource } from '../../shared/types'
import type { StoredResumeImport } from '../import/base'
import type { Workspace } from '../workspace'
import { readJsonIfExists } from '../workspace/storage'

async function entries(directory: string) {
  return readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
}

async function text(file: string): Promise<string> {
  return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
}

export function materialQuotes(sources: FactSource[]): string[] {
  return sources.filter(({ type }) => type !== 'chat').map(({ quote }) => quote)
}

export async function readTailoringMaterial(workspace: Workspace) {
  const resumes = join(workspace.directory, 'resumes')
  const notes = join(workspace.directory, 'notes')
  const [resumeDirs, noteFiles] = await Promise.all([entries(resumes), entries(notes)])
  const [versions, noteTexts] = await Promise.all([
    Promise.all(resumeDirs.filter((item) => item.isDirectory()).map(async ({ name }) => {
      const directory = join(resumes, name, 'versions')
      return Promise.all((await entries(directory)).filter((item) => item.isDirectory()).map(async ({ name }) => {
        const source = join(directory, name)
        const [extracted, imported] = await Promise.all([
          text(join(source, 'extracted.txt')), readJsonIfExists<StoredResumeImport>(join(source, 'import.json'))
        ])
        return { extracted, body: imported?.base_body, answers: imported?.answers ?? [] }
      }))
    })),
    Promise.all(noteFiles.filter((item) => item.isFile() && item.name.endsWith('.md')).map(async ({ name }) =>
      (await text(join(notes, name))).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')))
  ])
  const records = versions.flat()
  return {
    texts: [...records.flatMap(({ extracted, answers }) => [extracted, ...answers.map(({ answer }) => answer)]),
      ...noteTexts].filter(Boolean),
    bodies: records.flatMap(({ body }) => body ? [body] : [])
  }
}
