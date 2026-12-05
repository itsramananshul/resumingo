import { lstat, rename, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { readJsonIfExists, writeJsonAtomic } from './workspace/storage'

export interface AppConfig {
  workspacePath?: string
  legalAcceptance?: { version: string; acceptedAt: string }
}

export function resolvePackageDir(options: {
  appRoot: string
  isPackaged: boolean
  resourcesPath: string
}): string {
  return join(options.isPackaged ? options.resourcesPath : options.appRoot, 'package')
}

export function defaultWorkspaceDir(env: NodeJS.ProcessEnv = process.env): string {
  return join((process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir(), 'Resumingo')
}

export function resolveWorkspaceDir(config: AppConfig, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.RESUME_TAILOR_WORKSPACE || config.workspacePath
  if (override && !isAbsolute(override)) throw new Error('Workspace path must be absolute.')
  return override ? resolve(override) : defaultWorkspaceDir(env)
}

export async function loadAppConfig(userDataDir: string): Promise<AppConfig> {
  return await readJsonIfExists<AppConfig>(join(userDataDir, 'app-config.json')) ?? {}
}

export function saveAppConfig(userDataDir: string, config: AppConfig): Promise<void> {
  if (config.workspacePath && !isAbsolute(config.workspacePath)) {
    throw new Error('Workspace path must be absolute.')
  }
  return writeJsonAtomic(join(userDataDir, 'app-config.json'), config)
}

function ignoreMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error
  return undefined
}

export async function prepareWorkspace(
  userDataDir: string,
  { workspace, env = process.env }: { workspace?: string; env?: NodeJS.ProcessEnv } = {}
): Promise<{ directory: string; config: AppConfig }> {
  const config = await loadAppConfig(userDataDir)
  const directory = workspace ? resolve(workspace) : resolveWorkspaceDir(config, env)
  const selected = { directory, config }
  if (workspace || env.RESUME_TAILOR_WORKSPACE) return selected

  const destination = defaultWorkspaceDir(env)
  const legacy = join(dirname(destination), 'ResumeTailor')
  if (config.workspacePath && relative(legacy, directory) !== '') return selected

  // Count any destination entry, including a symlink, as occupied.
  const destinationEntry = await lstat(destination).catch(ignoreMissing)
  const legacyDirectory = await stat(legacy).catch(ignoreMissing)
  if (legacyDirectory) {
    if (destinationEntry || !legacyDirectory.isDirectory()) return selected
    try {
      await rename(legacy, destination)
    } catch (error) {
      // Another launcher may have just moved the same workspace.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !(await stat(destination).catch(ignoreMissing))?.isDirectory()) {
        console.warn(`Could not move the default workspace from "${legacy}" to "${destination}". Continuing with "${legacy}".`, error)
        return { directory: legacy, config }
      }
    }
  } else {
    // Desktop and web have separate configs. Either launcher may have moved it already.
    if (!config.workspacePath || !(await stat(destination).catch(ignoreMissing))?.isDirectory()) return selected
  }

  const updated = { ...config, workspacePath: destination }
  try {
    await saveAppConfig(userDataDir, updated)
  } catch (error) {
    console.warn(`Could not save the new workspace path "${destination}". Continuing with that workspace.`, error)
  }
  return { directory: destination, config: updated }
}
