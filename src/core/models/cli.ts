import { dirname, join, resolve } from 'node:path'
import type { CliCapability, DoctorReport, Settings } from '../../shared/types'
import { detectFlags } from '../doctor'
import { findExecutable, resolveClaudeExecutable } from '../doctor/executable'
import { runCommand } from '../process'
import { ModelCallError, type AdapterName } from './types'

export type ModelSettings = Settings & { mock_mode?: boolean }

export interface ModelAdapterOptions {
  packageDir: string
  settings: ModelSettings
  mockDir?: string
  env?: NodeJS.ProcessEnv
  doctorFlags?: DoctorReport['flags']
}

export interface ModelCli extends CliCapability {
  executable: string
  prefix: string[]
  env: NodeJS.ProcessEnv
}

export type CliFlags = CliCapability['flags']

export function supportedFlag(flags: CliFlags, ...names: string[]): string | undefined {
  return names.find((name) => Object.hasOwn(flags, name) && flags[name])
}

async function resolveCodexExecutable(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const executable = await findExecutable(process.platform === 'win32' && /^codex$/i.test(command)
    ? 'codex.exe' : command, { env })
  if (executable && process.platform === 'win32' && !/\.exe$/i.test(executable)) {
    throw new Error('Set the Codex path to the native codex.exe.')
  }
  return executable
}

export async function loadModelCli(name: AdapterName, options: ModelAdapterOptions): Promise<ModelCli> {
  const { settings } = options
  const env = { ...process.env, ...options.env }
  const mock = settings.mock_mode === true || env.RESUME_TAILOR_MOCK === '1'
  const mockDir = resolve(options.mockDir ?? join(dirname(resolve(options.packageDir)), 'mock'))
  const prefix = mock ? [join(mockDir, name + '-mock.mjs')] : []
  if (mock && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'

  try {
    const executable = mock ? process.execPath : name === 'claude'
      ? await resolveClaudeExecutable(settings.paths.claude, { env })
      : await resolveCodexExecutable(settings.paths.codex, env)
    if (!executable) throw new Error('Executable not found. Check its path in settings.json.')

    const doctor = mock ? undefined : options.doctorFlags?.[name]
    if (doctor?.executable === executable && Object.keys(doctor.flags).length) {
      return { executable, prefix, env, flags: doctor.flags }
    }
    const helpArgs = name === 'codex' ? ['exec', '--help'] : ['--help']
    const result = await runCommand(executable, [...prefix, ...helpArgs], { env, timeoutMs: 15_000 })
    if (result.stopped || result.code !== 0) {
      throw new Error('The CLI help command failed. ' + (result.stderr.trim() || result.stopped || ''))
    }
    const flags = detectFlags(result.stdout + '\n' + result.stderr)
    return { executable, prefix, env, flags }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new ModelCallError(`Could not start ${name === 'claude' ? 'Claude' : 'Codex'}: ${detail}`, 'spawn')
  }
}
