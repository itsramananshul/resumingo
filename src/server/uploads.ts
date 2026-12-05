import { createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const uploadLimit = 512 * 1024 * 1024

export class UploadError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export class Uploads {
  private readonly files = new Map<string, { workspace: string; directory: string; inUse: boolean }>()

  async save(request: IncomingMessage, workspace: string, name: string | null): Promise<string> {
    if (!name || name.length > 255 || /[\\/:"<>|?*\x00-\x1f]/.test(name) || /^[. ]/.test(name) ||
      /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\b/i.test(name) || !/\.(tex|pdf|docx|zip)$/i.test(name)) {
      throw new UploadError(400, 'Choose a .tex, .pdf, .docx, or .zip file with a valid filename.')
    }
    const size = Number(request.headers['content-length'])
    if (!Number.isSafeInteger(size) || size < 1) throw new UploadError(400, 'Choose a nonempty file with a known size.')
    if (size > uploadLimit) throw new UploadError(413, 'The file exceeds the 512 MB upload limit.')

    const root = join(await realpath(workspace), 'uploads')
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory() || dirname(await realpath(root)) !== dirname(root)) {
      throw new Error('The workspace uploads directory must be a local directory.')
    }
    const directory = await mkdtemp(join(root, '.resumingo-web-'))
    const path = join(directory, name)
    try {
      await pipeline(request, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      this.files.set(path, { workspace, directory, inUse: false })
      return path
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
  }

  async use<T>(path: string, workspace: string, operation: () => Promise<T> | T): Promise<T> {
    const entry = this.files.get(path)
    if (!entry || entry.workspace !== workspace || entry.inUse) {
      throw new Error('Choose a file to upload to the current workspace.')
    }
    entry.inUse = true
    try { return await operation() } finally {
      this.files.delete(path)
      await rm(entry.directory, { recursive: true, force: true })
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.files.values()].map(({ directory }) => rm(directory, { recursive: true, force: true })))
    this.files.clear()
  }
}
