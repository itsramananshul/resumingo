import { isAbsolute, join, posix } from 'node:path'
import { readdir } from 'node:fs/promises'
import { runCommand, type CommandResult } from '../process'

export interface GitCommit {
  sha: string
  parents: string[]
  author: string
  date: string
  message: string
}

export interface GitFileDiff {
  path: string
  diff: string
}

const commitFormat = '%H%x00%P%x00%an%x00%aI%x00%B'
const initialPaths = ['profile', 'rules', 'template', 'settings.json']

function parseCommit(record: string): GitCommit {
  const [sha, parents, author, date, message] = record.split('\0')
  return { sha, parents: parents ? parents.split(' ') : [], author, date, message: message.trimEnd() }
}

function checkPaths(paths: readonly string[]): string[] {
  const normalized = paths.map((path) => path.replace(/\\/g, '/'))
  if (!normalized.length || normalized.some((path) => !path || isAbsolute(path) ||
    /^[A-Za-z]:/.test(path) || path.split('/').some((part) =>
      part === '..' || part === '.' || part.toLowerCase() === '.git') ||
    posix.normalize(path) !== path || path.includes('\0'))) {
    throw new Error('Git requires explicit workspace-relative file or directory paths.')
  }
  return [...new Set(normalized)]
}

export class WorkspaceGit {
  private pending = Promise.resolve()

  constructor(readonly directory: string) {}

  private async call(args: string[], input?: string): Promise<CommandResult> {
    return runCommand('git', ['--literal-pathspecs', ...args], {
      cwd: this.directory,
      timeoutMs: 30_000,
      input
    })
  }

  private async git(args: string[], input?: string): Promise<string> {
    const result = await this.call(args, input)
    if (result.code !== 0 || result.stopped) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'Git command failed.')
    }
    return result.stdout
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation)
    this.pending = result.then(() => undefined, () => undefined)
    return result
  }

  async hasHistory(): Promise<boolean> {
    try {
      await readdir(join(this.directory, '.git'))
      return (await this.call(['rev-parse', '--verify', 'HEAD'])).code === 0
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  async init(): Promise<void> {
    return this.serialize(async () => {
      try {
        await readdir(join(this.directory, '.git'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        await this.git(['init'])
        await this.git(['config', '--local', 'core.autocrlf', 'false'])
      }
      const head = await this.call(['rev-parse', '--verify', 'HEAD'])
      if (head.code !== 0) await this.commitPaths('Initialize Resume Tailor workspace', initialPaths)
    })
  }

  private async commitPaths(message: string, paths: string[]): Promise<string> {
    await this.git(['add', '-A', '--', ...paths])
    return this.commitStagedPaths(message, paths)
  }

  private async commitStagedPaths(message: string, paths: string[]): Promise<string> {
    await this.git(['-c', 'core.hooksPath=' + join(this.directory, '.git', 'disabled-hooks'),
      'commit', '-m', message, '--', ...paths])
    return (await this.git(['rev-parse', 'HEAD'])).trim()
  }

  commit(message: string, paths: readonly string[]): Promise<string> {
    return this.serialize(() => this.commitPaths(message, checkPaths(paths)))
  }

  async log(limit = 100): Promise<GitCommit[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid Git log limit.')
    const output = await this.git(['log', '-z', '-n', String(limit), '--format=' + commitFormat])
    const fields = output.replace(/\0$/, '').split('\0')
    const commits: GitCommit[] = []
    for (let index = 0; index + 4 < fields.length; index += 5) {
      commits.push(parseCommit(fields.slice(index, index + 5).join('\0')))
    }
    return commits
  }

  private async target(sha: string): Promise<{ commit: GitCommit; parent: string; paths: string[] }> {
    if (!/^[a-f0-9]{4,64}$/i.test(sha)) throw new Error('Invalid Git commit hash.')
    const commit = parseCommit(await this.git(['show', '-s', '--format=' + commitFormat, sha + '^{commit}']))
    if (commit.parents.length > 1) throw new Error('Workspace history does not support undo or diffs for merge commits.')
    const parent = commit.parents[0] ?? (await this.git(['mktree'], '')).trim()
    const paths = (await this.git(['diff', '--name-only', '-z', '--no-renames', parent, commit.sha, '--']))
      .split('\0').filter(Boolean)
    return { commit, parent, paths }
  }

  async showCommit(sha: string): Promise<GitFileDiff[]> {
    const { commit, parent, paths } = await this.target(sha)
    return Promise.all(paths.map(async (path) => ({
      path,
      diff: await this.git(['diff', '--no-ext-diff', '--no-textconv', '--no-color',
        '--no-renames', parent, commit.sha, '--', path])
    })))
  }

  undo(sha: string): Promise<string> {
    return this.serialize(async () => {
      const { commit, parent, paths } = await this.target(sha)
      if (!paths.length) throw new Error('This commit has no file changes to undo.')
      const ancestor = await this.call(['merge-base', '--is-ancestor', commit.sha, 'HEAD'])
      if (ancestor.code !== 0) throw new Error('This commit is outside the current workspace history.')
      const changed = (await this.git(['diff', '--name-only', '-z', '--no-renames', commit.sha, 'HEAD', '--', ...paths]))
        .split('\0').filter(Boolean)
      if (changed.length) throw new Error('Cannot undo because a later commit changed ' + changed.join(', ') + '.')
      const dirty = await this.git(['status', '--porcelain', '-z', '--untracked-files=all',
        '--ignored=matching', '--', ...paths])
      if (dirty) throw new Error('Cannot undo while files in this commit have local changes.')

      try {
        await this.git(['restore', '--source=' + parent, '--staged', '--worktree', '--', ...paths])
        return await this.commitStagedPaths('Undo: ' + commit.message, paths)
      } catch (error) {
        try {
          await this.git(['restore', '--source=HEAD', '--staged', '--worktree', '--', ...paths])
        } catch (restoreError) {
          throw new AggregateError([error, restoreError], 'Git undo failed and Git could not restore the workspace files.')
        }
        throw error
      }
    })
  }
}
