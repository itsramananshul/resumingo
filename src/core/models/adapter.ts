import { runCommand } from '../process'
import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import type { ValidateFunction } from 'ajv'
import type { CliCapability } from '../../shared/types'
import { readJson, writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { loadModelCli, modelCliCompatibility, type ModelAdapterOptions, type ModelCli } from './cli'
import { runModelProcess } from './process'
import { ModelCallError, type AdapterName, type ModelAdapter, type ModelResult, type ModelRunOptions, type SchemaName } from './types'

const ajv = new Ajv2020({ strict: false, allErrors: true })
const schemas = new Map<string, Promise<OutputSchema>>()
const DEFAULT_TIMEOUT_MS = 6 * 60_000

export interface OutputSchema {
  path: string
  definition: Record<string, unknown>
  validate: ValidateFunction
}

function loadSchema(packageDir: string, name: SchemaName): Promise<OutputSchema> {
  const path = resolve(packageDir, 'schemas', name + '.schema.json')
  let cached = schemas.get(path)
  if (!cached) {
    cached = readJson<Record<string, unknown>>(path).then((definition) => ({
      path, definition, validate: ajv.compile(definition)
    }))
    schemas.set(path, cached)
    void cached.catch(() => { schemas.delete(path) })
  }
  return cached
}

export interface DecodedOutput {
  json?: unknown
  issue?: string
  sessionId?: string
  cliError?: string
}

function defaultBulletFacts(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || !('body' in payload)) return
  const body = payload.body
  if (!body || typeof body !== 'object') return
  const fields = body as Record<string, unknown>
  const addFacts = (bullet: unknown) => {
    if (bullet && typeof bullet === 'object' && !('facts' in bullet)) Object.assign(bullet, { facts: [] })
  }
  addFacts(fields.summary)
  const entries = [fields.education,
    ...(Array.isArray(fields.experience) ? fields.experience : []),
    ...(Array.isArray(fields.projects) ? fields.projects : [])]
  for (const entry of entries) {
    if (entry && typeof entry === 'object' && Array.isArray(entry.bullets)) entry.bullets.forEach(addFacts)
  }
}

export interface ModelInvocation {
  args: string[]
  structured: boolean
  cwd?: string
  env?: NodeJS.ProcessEnv
  outputPath?: string
  cleanup?: () => Promise<void>
  decode: (raw: string, stderr: string) => DecodedOutput
}

export function parseResponse(text: string, structured: boolean): DecodedOutput {
  if (!structured) {
    const blocks = [...text.matchAll(/^\s*```json[ \t]*\r?\n([\s\S]*?)^\s*```[ \t]*$/gim)]
    if (blocks.length !== 1) return { issue: 'Expected exactly one fenced JSON block.' }
    text = blocks[0][1]
  }
  try {
    return { json: JSON.parse(text.trim()) }
  } catch {
    return { issue: 'Response was not valid JSON.' }
  }
}

export function waitForModel<T>(ready: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function finalMessage(path: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    return await readFile(path, { encoding: 'utf8', signal })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export abstract class CliAdapter implements ModelAdapter {
  private readonly ready: Promise<ModelCli>
  private researchCapability?: Promise<boolean>

  constructor(readonly name: AdapterName, protected readonly options: ModelAdapterOptions) {
    this.ready = loadModelCli(name, options).then((cli) => {
      const issue = modelCliCompatibility(name, cli.flags)
      if (issue) throw new ModelCallError(issue, 'spawn')
      return cli
    })
    // Startup probe failures are surfaced when capabilities or a model call are requested.
    void this.ready.catch(() => {})
  }

  async capabilities(): Promise<CliCapability> {
    const { executable, flags } = await this.ready
    return { executable, flags: { ...flags } }
  }

  canResearch(): Promise<boolean> {
    return this.researchCapability ??= this.ready.then(async ({ executable, prefix, env, flags }) => {
      if (this.name === 'claude') return Boolean(flags['--tools'] && flags['--strict-mcp-config'] && flags['--system-prompt'])
      if (this.name === 'opencode') return Boolean(flags['--standalone'] && flags['--agent'])
      if (this.name !== 'codex' || !flags['--disable'] || !flags['--ignore-user-config'] || !flags['--sandbox']) return false
      const [help, features] = await Promise.all([
        runCommand(executable, [...prefix, '--help'], { env, timeoutMs: 5000 }),
        runCommand(executable, [...prefix, 'features', 'list'], { env, timeoutMs: 5000 })
      ])
      return help.code === 0 && /(?:^|\s)--search\b/m.test(help.stdout) && features.code === 0 &&
        ['shell_tool', 'unified_exec'].every((flag) => new RegExp('^' + flag + '\\s', 'm').test(features.stdout))
    }).catch(() => false)
  }

  protected abstract invocation(cli: ModelCli, schema: OutputSchema, researchOnline: boolean): ModelInvocation | Promise<ModelInvocation>

  async run<T = unknown>(originalPrompt: string, schemaName: SchemaName, options: ModelRunOptions): Promise<ModelResult<T>> {
    const started = performance.now()
    const elapsed = (): number => Math.round(performance.now() - started)
    const limit = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const signal = options.signal ? AbortSignal.any([options.signal, limit]) : limit
    const label = options.label ?? schemaName
    const validLabel = /^[\w.-]+$/.test(label)
    let args: string[] = []
    let exitCode: number | null = null
    let promptText = originalPrompt
    let raw = ''
    let json: T | undefined
    let sessionId: string | undefined
    let durationMs: number | undefined
    let failed = false
    let invocation: ModelInvocation | undefined

    try {
      if (options.logDir && !validLabel) throw new ModelCallError('Invalid model log label.', 'spawn')
      const [cli, schema] = await Promise.all([waitForModel(this.ready, signal), loadSchema(this.options.packageDir, schemaName)])
      signal.throwIfAborted()
      const research = schemaName === 'job_research' && options.researchOnline === true && await this.canResearch()
      invocation = await this.invocation(cli, schema, research)
      args = [...cli.prefix, ...invocation.args]
      const prompt = invocation.structured ? originalPrompt : `${originalPrompt}\n\n` +
        (research ? 'Use only public web research. ' : 'Do not use tools. ') +
        'Respond with exactly one fenced ```json block and no other text. Match this JSON Schema:\n' +
        JSON.stringify(schema.definition)

      let retryIssue: string | undefined
      for (;;) {
        signal.throwIfAborted()
        promptText = retryIssue === undefined ? prompt : `${prompt}\n\n` +
          'The previous response failed validation. Correct these errors and return the full response.\n' + retryIssue
        const result = await runModelProcess(cli, args, promptText, {
          cwd: invocation.cwd ?? options.cwd, env: invocation.env, signal,
          onLog: this.name === 'claude' ? undefined : options.onLog
        })
        exitCode = result.code
        raw = result.stdout
        sessionId = undefined
        signal.throwIfAborted()
        if (exitCode !== 0) {
          const decoded = this.name === 'opencode' ? invocation.decode(raw, result.stderr) : undefined
          const detail = (result.stderr.trim() || raw.trim()).slice(0, 1000)
          throw new ModelCallError(decoded?.cliError ?? `Model CLI exited with code ${exitCode ?? 'unknown'}.${detail ? ' ' + detail : ''}`, 'exit', raw)
        }

        const message = invocation.outputPath ? await finalMessage(invocation.outputPath, signal) : raw
        if (message !== undefined) raw = message
        const decoded = message === undefined ? { issue: 'The CLI did not write its final message.' }
          : invocation.decode(message, result.stderr)
        sessionId = decoded.sessionId
        if (decoded.cliError) throw new ModelCallError(decoded.cliError, 'exit', raw)
        const payload = decoded.json
        if (schemaName === 'rewrite' || schemaName === 'page_fit_rewrite') defaultBulletFacts(payload)
        // Chat and notes validate each proposal separately so rejected entries can be shown to the user.
        const envelope = (schemaName === 'assistant_turn' || schemaName === 'fact_proposals') &&
          payload && typeof payload === 'object' && 'proposals' in payload && Array.isArray(payload.proposals)
          ? { ...payload, proposals: [] } : payload
        const issue = decoded.issue ?? (schema.validate(envelope)
          ? options.validateOutput?.(payload)
          : ajv.errorsText(schema.validate.errors, { separator: '\n' }))
        if (issue === undefined) {
          json = decoded.json as T
          durationMs = elapsed()
          return { json, raw, durationMs, sessionId, adapter: this.name, promptText }
        }

        if (retryIssue !== undefined) throw new ModelCallError('Invalid model output. ' + issue, 'invalid_output', raw)
        retryIssue = issue
        if (invocation.outputPath) await rm(invocation.outputPath, { force: true })
      }
    } catch (error) {
      failed = true
      if (signal.aborted) {
        if (options.signal?.aborted && signal.reason === options.signal.reason) {
          throw new ModelCallError('Model call cancelled.', 'cancelled', raw)
        }
        throw new ModelCallError('Model call timed out.', 'timeout', raw)
      }
      if (error instanceof ModelCallError) throw error
      throw new ModelCallError(error instanceof Error ? error.message : String(error), 'spawn', raw, { cause: error })
    } finally {
      try {
        durationMs ??= elapsed()
        await invocation?.cleanup?.()
        if (options.logDir && validLabel) {
          const path = join(options.logDir, label)
          await Promise.all([
            writeAtomic(path + '.prompt.md', promptText),
            writeAtomic(path + '.raw.txt', raw),
            writeJsonAtomic(path + '.json', json ?? null),
            writeJsonAtomic(path + '.meta.json', { adapter: this.name, args, durationMs, exitCode, sessionId: sessionId ?? null })
          ])
        }
      } catch (error) {
        if (!failed) throw new ModelCallError('Could not finish model call files. ' + String(error), 'spawn', raw)
      }
    }
  }
}
