import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openWorkspace } from '../src/core/workspace'
import { runCommand } from '../src/core/process'
import { writeAtomic, writeJsonAtomic } from '../src/core/workspace/storage'
import { loadAppConfig, resolvePackageDir, resolveWorkspaceDir, saveAppConfig } from '../src/core/paths'
import { packageDir } from './fixtures'

vi.mock('node:fs/promises', async (load) => {
  const actual = await load<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

let root: string
let directory: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'resume-tailor-workspace-test-'))
  directory = join(root, 'workspace')
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

async function git(...args: string[]): Promise<string> {
  const result = await runCommand('git', args, { cwd: directory })
  if (result.code !== 0) throw new Error(result.stderr || result.stdout)
  return result.stdout
}

describe('workspace and Git history', () => {
  it.runIf(process.platform === 'win32')('retries a Windows sharing violation without removing the destination first', async () => {
    const path = join(directory, 'body.json')
    await writeJsonAtomic(path, { text: 'original' })
    vi.mocked(rename).mockImplementationOnce(async (_temp, destination) => {
      expect(JSON.parse(await readFile(destination, 'utf8'))).toEqual({ text: 'original' })
      throw Object.assign(new Error('The file is temporarily locked'), { code: 'EPERM' })
    })
    await writeJsonAtomic(path, { text: 'replacement' })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ text: 'replacement' })
    expect(await readdir(directory)).toEqual(['body.json'])
  })

  it('opens a workspace without importing profile candidates and merges settings on read', async () => {
    const { workspace } = await openWorkspace(directory, packageDir)
    expect(await workspace.read('profile/profile.json')).toEqual({ facts: [] })
    for (const folder of ['resumes', 'notes', 'chat', 'proposals', 'runs', 'profile', 'rules', 'template']) {
      expect((await stat(join(directory, folder))).isDirectory()).toBe(true)
    }
    expect(await workspace.readText('rules/ats_rules.md')).toBe(
      await readFile(join(packageDir, 'config', 'ats_rules_default.md'), 'utf8')
    )
    await writeJsonAtomic(join(directory, 'settings.json'), { voice: { auto_send: true }, future_property: 4 })
    await workspace.writeText('rules/my_rules.md', 'Edited rules')
    await openWorkspace(directory, packageDir)
    expect(await workspace.readText('rules/my_rules.md')).toBe('Edited rules')
    expect(await workspace.read('settings.json')).toMatchObject({
      voice: { auto_send: true, model: 'small.en' }, future_property: 4
    })
  })

  it('uses an external app config for the workspace override', async () => {
    const userData = join(root, 'app-data')
    expect(await loadAppConfig(userData)).toEqual({})
    await saveAppConfig(userData, { workspacePath: directory })
    expect(resolveWorkspaceDir(await loadAppConfig(userData), {})).toBe(directory)
    expect(resolveWorkspaceDir({ workspacePath: directory }, { RESUME_TAILOR_WORKSPACE: root })).toBe(root)
    expect(resolvePackageDir({ appRoot: root, isPackaged: true, resourcesPath: userData }))
      .toBe(join(userData, 'package'))
  })

  it('commits only selected paths and restores exactly the previous content and existence', async () => {
    const { workspace } = await openWorkspace(directory, packageDir)
    // The fixture also runs on hosts where the developer has no global Git identity.
    await git('config', 'user.name', 'Fixture User')
    await git('config', 'user.email', 'fixture@example.test')
    await workspace.git.init()
    const initial = (await workspace.git.log())[0]
    expect(initial.message).toBe('Initialize Resumingo workspace')
    expect((await workspace.git.showCommit(initial.sha)).map(({ path }) => path).sort()).toEqual([
      'profile/bullet_library.json', 'profile/identity.json', 'profile/profile.json', 'profile/skills.json',
      'rules/ats_checks.json', 'rules/ats_rules.md', 'rules/my_rules.json', 'rules/my_rules.md',
      'rules/style_rules.md', 'settings.json', 'template/resume_template.tex'
    ].sort())

    const rules = await workspace.readText('rules/my_rules.md')
    const asset = 'profile/new fact.json'
    await workspace.writeText('rules/my_rules.md', 'Updated rules\r\n')
    await writeAtomic(join(directory, asset), '{"value":1}\n')
    await writeAtomic(join(directory, 'notes', 'draft.md'), 'A private draft')
    await git('add', '--', 'notes/draft.md')
    const change = await workspace.git.commit('Update profile and rules', ['rules/my_rules.md', asset])
    const [commit] = await workspace.git.log()
    expect(commit).toMatchObject({ sha: change, message: 'Update profile and rules', author: 'Fixture User' })
    const differences = await workspace.git.showCommit(change)
    expect(differences.map(({ path }) => path)).toEqual([asset, 'rules/my_rules.md'])
    expect(differences[0].diff).toContain('new file mode')
    expect(differences[1].diff).toContain('+Updated rules')

    const undo = await workspace.git.undo(change)
    expect(await workspace.readText('rules/my_rules.md')).toBe(rules)
    await expect(stat(join(directory, asset))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await git('diff', '--cached', '--name-only')).toBe('notes/draft.md\n')
    expect((await workspace.git.log())[0]).toMatchObject({ sha: undo, message: 'Undo: Update profile and rules' })
  })

  it('restores deleted files and refuses to undo over a later version or local edits', async () => {
    const { workspace } = await openWorkspace(directory, packageDir)
    await git('config', 'user.name', 'Fixture User')
    await git('config', 'user.email', 'fixture@example.test')
    await workspace.git.init()
    const path = 'rules/style_rules.md'
    const original = await workspace.readText(path)
    await rm(join(directory, path))
    const deleted = await workspace.git.commit('Remove style rules', [path])
    await workspace.git.undo(deleted)
    expect(await workspace.readText(path)).toBe(original)

    await workspace.writeText(path, 'Version one')
    const old = await workspace.git.commit('First version', [path])
    await workspace.writeText(path, 'Uncommitted draft')
    await expect(workspace.git.undo(old)).rejects.toThrow(/local changes/)
    expect(await workspace.readText(path)).toBe('Uncommitted draft')
    await workspace.writeText(path, 'Version two')
    await workspace.git.commit('Second version', [path])
    await expect(workspace.git.undo(old)).rejects.toThrow(/later commit changed rules\/style_rules.md/)
    expect(await workspace.readText(path)).toBe('Version two')
  })
})
