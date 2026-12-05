import { dirname, join, resolve } from 'node:path'
import type { CliCapability, DoctorReport, Settings } from '../../shared/types'
import { findExecutable, resolveClaudeExecutable, resolveOpencodeExecutable, type ExecutableOptions } from '../doctor/executable'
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

export const modelCliLabels: Record<AdapterName, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }

export function supportedFlag(flags: CliFlags, ...names: string[]): string | undefined {
  return names.find((name) => Object.hasOwn(flags, name) && flags[name])
}

export function detectFlags(help: string): CliFlags {
  const switches = help.match(/(?<=^|[\s,([])--?[a-z][\w-]*(?=[\s,=\])<]|$)/gim) ?? []
  return Object.fromEntries([...new Set(switches)].sort().map((flag) => [flag, true]))
}

async function resolveCodexExecutable(command: string, options: ExecutableOptions): Promise<string | null> {
  const executable = await findExecutable(process.platform === 'win32' && /^codex$/i.test(command)
    ? 'codex.exe' : command, options)
  if (executable && process.platform === 'win32' && !/\.exe$/i.test(executable)) {
    throw new Error('Set the Codex path to the native codex.exe.')
  }
  return executable
}

const resolveExecutable = { claude: resolveClaudeExecutable, codex: resolveCodexExecutable, opencode: resolveOpencodeExecutable }
const helpArgs = { claude: ['--help'], codex: ['exec', '--help'], opencode: ['run', '--help'] }

export function modelCliCompatibility(name: AdapterName, flags: CliFlags): string | undefined {
  if (name === 'opencode' && !['--standalone', '--agent', '--format'].every((flag) => supportedFlag(flags, flag))) {
    return 'Use OpenCode 2 with support for --standalone, --agent, and --format.'
  }
}

export async function loadModelCli(name: AdapterName, options: ModelAdapterOptions): Promise<ModelCli> {
  const { settings } = options
  const env = { ...process.env, ...options.env }
  const mock = settings.mock_mode === true || env.RESUME_TAILOR_MOCK === '1'
  const mockDir = resolve(options.mockDir ?? join(dirname(resolve(options.packageDir)), 'mock'))
  const prefix = mock ? [join(mockDir, name + '-mock.mjs')] : []
  if (mock && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'

  try {
    const executable = mock ? process.execPath : await resolveExecutable[name](settings.paths[name], { env })
    if (!executable) throw new Error('Executable not found. Check its path in settings.json.')

    const doctor = mock ? undefined : options.doctorFlags?.[name]
    let flags = doctor?.executable === executable ? doctor.flags : {}
    if (!Object.keys(flags).length) {
      const result = await runCommand(executable, [...prefix, ...helpArgs[name]], { env, timeoutMs: 15_000 })
      if (result.stopped || result.code !== 0) {
        throw new Error('The CLI help command failed. ' + (result.stderr.trim() || result.stopped || ''))
      }
      flags = detectFlags(result.stdout + '\n' + result.stderr)
    }
    return { executable, prefix, env, flags }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new ModelCallError(`Could not start ${modelCliLabels[name]}: ${detail}`, 'spawn', undefined, { cause: error })
  }
}
