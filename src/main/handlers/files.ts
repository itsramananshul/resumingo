import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, sep } from 'node:path'
import type { Handlers, NativeFiles } from './types'
import type { MainServices } from '../services'

export function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

export async function localDocument(path: string): Promise<string> {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw new Error('Select a local file or folder.')
  const target = await realpath(path)
  const item = await stat(target)
  const documents = ['.pdf', '.tex', '.docx', '.txt', '.md', '.json', '.zip']
  if (/^[\\/]{2}/.test(target) || (!item.isDirectory() && (!item.isFile() || !documents.includes(extname(target).toLowerCase())))) {
    throw new Error('Select a local document or folder.')
  }
  return target
}

export function fileHandlers(services: MainServices, native: NativeFiles): NativeFiles & Pick<Handlers, 'pdf:read'> {
  return {
    ...native,
    'pdf:read': async ({ path }) => {
      if (!isAbsolute(path) || !/\.pdf$/i.test(path)) throw new Error('Select a PDF inside the workspace or app package.')
      const roots = await Promise.all([realpath(services.current.workspace.directory), realpath(services.paths.packageDir)])
      const candidate = await realpath(path)
      if (!roots.some((root) => isInside(root, candidate)) || !(await stat(candidate)).isFile()) {
        throw new Error('Select a PDF inside the workspace or app package.')
      }
      return new Uint8Array(await readFile(candidate))
    }
  }
}
