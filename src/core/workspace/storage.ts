import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as T
}

export async function readJsonIfExists<T>(path: string): Promise<T | undefined> {
  try {
    return await readJson<T>(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** The temporary file lives beside its destination so rename stays on the same volume. */
export async function writeAtomic(path: string, value: string | Uint8Array): Promise<void> {
  const directory = dirname(path)
  await mkdir(directory, { recursive: true })
  const temp = join(directory, '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temp, value, { flag: 'wx' })
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(temp, path)
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        // On Windows, a reader or a scanner can briefly prevent replacing an open file.
        if (attempt === 5 || process.platform !== 'win32' ||
          (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw error
        await wait(25 * 2 ** attempt)
      }
    }
  } finally {
    await rm(temp, { force: true })
  }
}

export function writeJsonAtomic<T>(path: string, value: T): Promise<void> {
  return writeAtomic(path, JSON.stringify(value, null, 2) + '\n')
}
