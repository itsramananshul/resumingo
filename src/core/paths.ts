import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { readJsonIfExists, writeJsonAtomic } from './workspace/storage'

export interface AppConfig {
  workspacePath?: string
}

export function resolvePackageDir(options: {
  appRoot: string
  isPackaged: boolean
  resourcesPath: string
}): string {
  return join(options.isPackaged ? options.resourcesPath : options.appRoot, 'package')
}

export function defaultWorkspaceDir(env: NodeJS.ProcessEnv = process.env): string {
  return join((process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir(), 'ResumeTailor')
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
