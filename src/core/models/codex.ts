import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliAdapter, parseResponse, type ModelInvocation, type OutputSchema } from './adapter'
import { supportedFlag, type ModelAdapterOptions, type ModelCli } from './cli'

export class CodexAdapter extends CliAdapter {
  declare readonly name: 'codex'

  constructor(options: ModelAdapterOptions) {
    super('codex', options)
  }

  protected async invocation({ flags }: ModelCli, schema: OutputSchema, researchOnline: boolean): Promise<ModelInvocation> {
    const args = researchOnline ? ['--search', 'exec'] : ['exec']
    if (supportedFlag(flags, '--disable')) {
      args.push('--disable', 'shell_tool', '--disable', 'unified_exec')
    }
    const sandbox = supportedFlag(flags, '-s', '--sandbox')
    if (sandbox) args.push(sandbox, 'read-only')
    for (const flag of ['--skip-git-repo-check', '--ephemeral', '--ignore-user-config']) {
      if (supportedFlag(flags, flag)) args.push(flag)
    }
    if (supportedFlag(flags, '--color')) args.push('--color', 'never')
    const structured = Boolean(supportedFlag(flags, '--output-schema'))
    if (structured) args.push('--output-schema', schema.path)

    const output = supportedFlag(flags, '-o', '--output-last-message')
    const directory = output ? await mkdtemp(join(tmpdir(), 'resume-tailor-codex-')) : undefined
    const outputPath = directory ? join(directory, 'response.json') : undefined
    if (output && outputPath) args.push(output, outputPath)

    const config = supportedFlag(flags, '-c', '--config')
    const { codex_model, codex_reasoning_effort } = this.options.settings.models
    if (config) args.push(config, `model_reasoning_effort=${codex_reasoning_effort || 'medium'}`)
    if (config && !researchOnline && supportedFlag(flags, '--disable')) args.push(config, 'web_search="disabled"')
    const model = supportedFlag(flags, '-m', '--model')
    if (model && codex_model) args.push(model, codex_model)
    args.push('-')

    return {
      args, structured, outputPath,
      cleanup: directory ? () => rm(directory, { recursive: true, force: true }) : undefined,
      decode: (raw, stderr) => ({
        ...parseResponse(raw, structured),
        sessionId: /^session id:[ \t]*(\S+)/im.exec(stderr)?.[1]
      })
    }
  }
}
