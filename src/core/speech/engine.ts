import { access, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { runCommand } from '../process'
import { ModelMissingError, type SpeechToText, type TranscriptionResult, type WhisperModel } from './types'

export function modelFileName(model: WhisperModel): string {
  return 'ggml-' + model + '.bin'
}

export interface WhisperCliLocator {
  /** Project root in dev, where resources/whisper/cpu lives. */
  appRoot?: string
  /** process.resourcesPath in a packaged build. */
  resourcesPath?: string
  isPackaged?: boolean
  /** settings.voice.whisper_cli; a bare command name falls back to the bundled build. */
  configuredPath?: string
}

/**
 * Resolve the whisper-cli executable. A user configured path (settings.voice.whisper_cli) wins when
 * it points at a real file; otherwise the bundled CPU build is used: resources/whisper/cpu in dev,
 * process.resourcesPath/whisper/cpu in production. The GPU build is not the default (no sm_120 for
 * this laptop's RTX 5070), but a path to any build can be set through the setting.
 */
export function resolveWhisperCli(locator: WhisperCliLocator): string {
  const configured = locator.configuredPath?.trim()
  if (configured && (isAbsolute(configured) || /[\\/]/.test(configured))) return configured
  if (process.platform !== 'win32') return configured || 'whisper-cli'
  const resources = locator.isPackaged ? (locator.resourcesPath ?? '') : join(locator.appRoot ?? '', 'resources')
  return join(resources, 'whisper', 'cpu', 'whisper-cli.exe')
}

export interface WhisperCppEngineOptions {
  /** Directory that holds ggml-<name>.bin models. */
  modelsDir: string
  /** Resolved whisper-cli executable (the bundled CPU build by default). */
  cliPath: string
  threads?: number
  language?: string
  fastModel?: WhisperModel
  accurateModel?: WhisperModel
  timeoutMs?: number
}

/**
 * The CPU whisper.cpp engine. Spawns whisper-cli with the flags from resources/whisper/README.md:
 * -m <model> -f <wav> -l en -nt -np -t <threads> --prompt <vocab>. The transcript is read from
 * stdout; diagnostics go to stderr. No network access happens here.
 */
export class WhisperCppEngine implements SpeechToText {
  constructor(private readonly options: WhisperCppEngineOptions) {}

  private modelPath(model: WhisperModel): string {
    return join(this.options.modelsDir, modelFileName(model))
  }

  private resolveModel(kind: 'fast' | 'accurate'): WhisperModel {
    return kind === 'fast'
      ? this.options.fastModel ?? 'base.en'
      : this.options.accurateModel ?? 'small.en'
  }

  async isReady(): Promise<{ ready: boolean; reason: string }> {
    try {
      await access(this.options.cliPath)
    } catch {
      return { ready: false, reason: 'whisper-cli not found at ' + this.options.cliPath }
    }
    for (const model of ['base.en', 'small.en'] as WhisperModel[]) {
      try {
        await access(this.modelPath(model))
        return { ready: true, reason: model + ' is installed' }
      } catch {
        // keep looking
      }
    }
    return { ready: false, reason: 'No speech model installed in ' + this.options.modelsDir }
  }

  async transcribe(
    input: string | Buffer,
    options: { prompt?: string; model?: 'fast' | 'accurate'; signal?: AbortSignal }
  ): Promise<TranscriptionResult> {
    let file: string
    let temporary = false
    if (typeof input === 'string') {
      file = input
    } else {
      file = join(tmpdir(), 'resume-tailor-' + randomUUID() + '.wav')
      await writeFile(file, input)
      temporary = true
    }
    try {
      const model = this.resolveModel(options.model ?? 'fast')
      const modelPath = this.modelPath(model)
      try {
        await access(modelPath)
      } catch {
        throw new ModelMissingError(model)
      }
      const args = [
        '-m', modelPath,
        '-f', file,
        '-l', this.options.language ?? 'en',
        '-nt', '-np',
        '-t', String(this.options.threads ?? 8)
      ]
      if (options.prompt) args.push('--prompt', options.prompt)
      const start = Date.now()
      const result = await runCommand(this.options.cliPath, args, {
        cwd: dirname(this.options.cliPath),
        signal: options.signal,
        timeoutMs: this.options.timeoutMs ?? 120_000
      })
      if (result.stopped === 'cancelled') throw new Error('Transcription was cancelled.')
      if (result.code !== 0) {
        throw new Error('whisper-cli failed: ' + (result.stderr.trim() || result.stdout.trim() || 'exit ' + result.code))
      }
      const text = result.stdout.replace(/\s+/g, ' ').trim()
      return { text, durationMs: Date.now() - start }
    } finally {
      if (temporary) await rm(file, { force: true })
    }
  }
}
