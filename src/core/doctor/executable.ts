import { access, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'

export interface ExecutableOptions {
  env?: NodeJS.ProcessEnv
  cwd?: string
  platform?: NodeJS.Platform
}

async function accessible(path: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    await access(path, platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function findExecutable(command: string, options: ExecutableOptions = {}): Promise<string | null> {
  const { env = process.env, platform = process.platform, cwd = process.cwd() } = options
  const direct = isAbsolute(command) || /[\\/]/.test(command)
  const pathValue = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  const roots = direct ? [''] : pathValue.split(platform === 'win32' ? ';' : ':').filter(Boolean)
  const extensions = platform === 'win32' && !extname(command)
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const root of roots) {
    for (const extension of extensions) {
      const path = resolve(cwd, root.replace(/^"|"$/g, ''), command + extension)
      if (await accessible(path, platform)) return path
    }
  }
  return null
}

export async function findWhisperExecutable(configured: string, bundled?: string): Promise<string | null> {
  return await findExecutable(configured) ?? await findExecutable(bundled ?? 'whisper-cli')
}

/** Resolve the Windows native executable referenced by an npm shim. */
async function resolveNativeExecutable(
  command: string, name: string, npmPackage: string, options: ExecutableOptions
): Promise<string | null> {
  const executable = await findExecutable(command, options)
  const platform = options.platform ?? process.platform
  if (!executable || platform !== 'win32' || /\.exe$/i.test(executable)) return executable

  const native = name.toLowerCase() + '.exe'
  if (!/\.(?:cmd|bat)$/i.test(executable)) throw new Error(`Point ${name} at ${native} or its npm .cmd shim.`)
  const content = await readFile(executable, 'utf8')
  const match = /"(?:(?:%dp0%|%~dp0)[\\/]?)?([^"%\r\n]+\.exe)"[ \t]+%\*/i.exec(content)
  if (match && basename(match[1]).toLowerCase() === native) {
    const target = resolve(dirname(executable), match[1])
    if (await accessible(target, platform)) return target
  }
  const standard = join(dirname(executable), 'node_modules', npmPackage, 'bin', native)
  if (await accessible(standard, platform)) return standard
  throw new Error(`${name} npm shim found, but its native ${native} could not be resolved.`)
}

export function resolveClaudeExecutable(command: string, options: ExecutableOptions = {}): Promise<string | null> {
  return resolveNativeExecutable(command, 'Claude', '@anthropic-ai/claude-code', options)
}

export function resolveOpencodeExecutable(command: string, options: ExecutableOptions = {}): Promise<string | null> {
  return resolveNativeExecutable(command, 'OpenCode', '@opencode/cli', options)
}
