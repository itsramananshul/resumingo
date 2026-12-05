import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Workspace } from '../workspace'
import { writeAtomic } from '../workspace/storage'

const pending = new Map<string, Promise<unknown>>()

export class StaleProposalError extends Error {
  constructor(message: string, readonly current: string | null, readonly canRefresh = true,
    readonly alreadyApplied = false) {
    super(message)
  }
}

export function assertExact(before: string | null, current: string | null): void {
  if (before !== current) throw new StaleProposalError('The current value has changed. Refresh this proposal before approving.', current)
}

export function assertText(before: string | null, current: unknown): void {
  if (current != null && typeof current !== 'string') throw new Error('The target does not contain text.')
  assertExact(before || null, current || null)
}

export function serializeWorkspace<T>(workspace: Workspace, operation: () => Promise<T>): Promise<T> {
  const key = resolve(workspace.directory).replace(/\\/g, '/')
  const result = (pending.get(key) ?? Promise.resolve()).then(operation)
  const tail = result.then(() => undefined, () => undefined)
  pending.set(key, tail)
  void tail.then(() => { if (pending.get(key) === tail) pending.delete(key) })
  return result
}

export function safeId(id: string): string {
  if (!/^[\w][\w.-]{0,179}$/.test(id) || id.endsWith('.') ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(id)) {
    throw new Error('Invalid workspace ID.')
  }
  return id
}

export async function readOptional(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export async function readJsonLines<T>(path: string): Promise<T[]> {
  const content = (await readOptional(path))?.toString('utf8') ?? ''
  return content.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as T)
}

interface FileChange {
  path: string
  original?: Buffer
  content: Buffer
}

/** Cache workspace reads and save each changed file once, even when many proposals touch it. */
export class Changes {
  readonly factRemaps = new Map<string, Map<string, string>>()
  private readonly entries = new Map<string, Promise<Buffer | undefined>>()
  private readonly json = new Map<string, unknown>()
  private readonly staged = new Map<string, { type: 'text' | 'json'; value: unknown }>()

  constructor(readonly workspace: Workspace, readonly hasBaseTemplatePreview = false) {}

  private original(path: string): Promise<Buffer | undefined> {
    let entry = this.entries.get(path)
    if (!entry) {
      entry = readOptional(join(this.workspace.directory, path))
      this.entries.set(path, entry)
    }
    return entry
  }

  async readText(path: string): Promise<string> {
    const value = await this.readOptionalText(path)
    if (value === undefined) throw new Error('Workspace file is missing: ' + path)
    return value
  }

  async readOptionalText(path: string): Promise<string | undefined> {
    const staged = this.staged.get(path)
    if (staged) return staged.type === 'text' ? staged.value as string : JSON.stringify(staged.value, null, 2) + '\n'
    const value = await this.original(path)
    return value?.toString('utf8')
  }

  async readJson<T>(path: string): Promise<T> {
    if (this.staged.get(path)?.type === 'json') return structuredClone(this.staged.get(path)!.value as T)
    if (!this.json.has(path)) {
      await this.original(path)
      this.json.set(path, path === 'settings.json' ? await this.workspace.read(path) :
        JSON.parse((await this.readText(path)).replace(/^\uFEFF/, '')))
    }
    return structuredClone(this.json.get(path) as T)
  }

  async readOptionalJson<T>(path: string): Promise<T | undefined> {
    if (this.staged.has(path) || await this.original(path)) return this.readJson<T>(path)
    return undefined
  }

  setText(path: string, value: string): void {
    this.staged.set(path, { type: 'text', value })
  }

  setJson(path: string, value: unknown): void {
    this.staged.set(path, { type: 'json', value })
  }

  async contentChanges(): Promise<FileChange[]> {
    const changes: FileChange[] = []
    for (const path of this.staged.keys()) {
      const original = await this.original(path)
      const content = Buffer.from(await this.readText(path), 'utf8')
      if (!original?.equals(content)) changes.push({ path, original, content })
    }
    return changes
  }

  async commit(message: string, changes: FileChange[]): Promise<string | undefined> {
    if (!changes.length) return undefined
    // Check all originals before writing any file, including files modified outside the app.
    for (const { path, original } of changes) {
      const live = await readOptional(join(this.workspace.directory, path))
      if (original ? !live?.equals(original) : live !== undefined) {
        throw new Error('A workspace file changed during approval. Refresh the proposals and try again.')
      }
    }
    const written: FileChange[] = []
    try {
      for (const change of changes) {
        await writeAtomic(join(this.workspace.directory, change.path), change.content)
        written.push(change)
      }
      return await this.workspace.git.commit(message, changes.map(({ path }) => path))
    } catch (error) {
      const failures = await Promise.allSettled(written.map(({ path, original }) => {
        const target = join(this.workspace.directory, path)
        return original ? writeAtomic(target, original) : rm(target, { force: true })
      }))
      const failed = failures.filter((entry) => entry.status === 'rejected')
      if (failed.length) {
        throw new AggregateError([error, ...failed.map(({ reason }) => reason)], 'Approval failed while restoring workspace files.')
      }
      throw error
    }
  }
}
