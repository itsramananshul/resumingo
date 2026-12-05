import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadAppConfig, prepareWorkspace, saveAppConfig } from '../src/core/paths'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})

let home: string
let userData: string
let legacy: string
let destination: string
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'resumingo-workspace-paths-'))
  userData = join(home, 'app-data')
  legacy = join(home, 'ResumeTailor')
  destination = join(home, 'Resumingo')
  env = { USERPROFILE: home, HOME: home }
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(home, { recursive: true, force: true })
})

it('uses Resumingo on a fresh install', async () => {
  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory: destination, config: {} })
  await expect(loadAppConfig(userData)).resolves.toEqual({})
})

it.each([false, true])('moves the old workspace and updates config (saved old path: %s)', async (saved) => {
  await mkdir(join(legacy, '.git'), { recursive: true })
  await writeFile(join(legacy, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await writeFile(join(legacy, 'settings.json'), '{"license_notice_dismissed":true}\n')
  if (saved) await saveAppConfig(userData, { workspacePath: legacy })

  const updated = { workspacePath: destination }
  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory: destination, config: updated })
  await expect(loadAppConfig(userData)).resolves.toEqual(updated)
  await expect(stat(legacy)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(destination, '.git', 'HEAD'), 'utf8')).resolves.toBe('ref: refs/heads/main\n')
  await expect(readFile(join(destination, 'settings.json'), 'utf8')).resolves.toBe('{"license_notice_dismissed":true}\n')
})

it.each([false, true])('leaves both folders intact (saved old path: %s)', async (saved) => {
  await mkdir(legacy)
  await mkdir(destination)
  await writeFile(join(legacy, 'note.md'), 'Original workspace')
  const config = saved ? { workspacePath: legacy } : {}
  if (saved) await saveAppConfig(userData, config)

  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory: saved ? legacy : destination, config })
  await expect(loadAppConfig(userData)).resolves.toEqual(config)
  await expect(readFile(join(legacy, 'note.md'), 'utf8')).resolves.toBe('Original workspace')
  expect((await stat(destination)).isDirectory()).toBe(true)
  await expect(stat(join(destination, 'note.md'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('leaves a custom path and the old default workspace untouched', async () => {
  const directory = join(home, 'custom')
  const config = { workspacePath: directory }
  await mkdir(legacy)
  await saveAppConfig(userData, config)

  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory, config })
  await expect(loadAppConfig(userData)).resolves.toEqual(config)
  expect((await stat(legacy)).isDirectory()).toBe(true)
  await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('honors explicit launch overrides without moving the old default workspace', async () => {
  const custom = join(home, 'custom')
  await mkdir(legacy)

  await expect(prepareWorkspace(userData, { env: { ...env, RESUME_TAILOR_WORKSPACE: custom } }))
    .resolves.toEqual({ directory: custom, config: {} })
  await expect(prepareWorkspace(userData, { workspace: custom, env: { ...env, RESUME_TAILOR_WORKSPACE: legacy } }))
    .resolves.toEqual({ directory: custom, config: {} })
  await expect(loadAppConfig(userData)).resolves.toEqual({})
  expect((await stat(legacy)).isDirectory()).toBe(true)
  await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps using the old folder and reports a failed rename', async () => {
  await mkdir(legacy)
  await writeFile(join(legacy, 'note.md'), 'Original workspace')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = Object.assign(new Error('The folder is locked'), { code: 'EPERM' })
  vi.mocked(rename).mockRejectedValueOnce(error)

  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory: legacy, config: {} })
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Continuing with "' + legacy + '"'), error)
  await expect(loadAppConfig(userData)).resolves.toEqual({})
  await expect(readFile(join(legacy, 'note.md'), 'utf8')).resolves.toBe('Original workspace')
  await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('repairs a saved old path when another launcher already moved the workspace', async () => {
  await mkdir(destination)
  await saveAppConfig(userData, { workspacePath: legacy })

  const config = { workspacePath: destination }
  await expect(prepareWorkspace(userData, { env })).resolves.toEqual({ directory: destination, config })
  await expect(loadAppConfig(userData)).resolves.toEqual(config)
  await expect(stat(legacy)).rejects.toMatchObject({ code: 'ENOENT' })
})
