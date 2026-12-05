import { CliAdapter, parseResponse, type DecodedOutput, type ModelInvocation, type OutputSchema } from './adapter'
import { supportedFlag, type ModelAdapterOptions, type ModelCli } from './cli'

const SYSTEM_PROMPT = 'You are a component of a resume app. Do not use tools. Output only the requested JSON.'
const MAX_COMMAND_LENGTH = 30_000

function decodeClaude(raw: string, structured: boolean, jsonEnvelope: boolean): DecodedOutput {
  if (!jsonEnvelope) return parseResponse(raw, structured)
  const response = parseResponse(raw, true)
  if (response.issue) return response
  if (typeof response.json !== 'object' || response.json === null) return { issue: 'Missing Claude result object.' }
  const envelope = response.json as Record<string, unknown>
  const sessionId = typeof envelope.session_id === 'string' ? envelope.session_id : undefined
  const result = typeof envelope.result === 'string' ? envelope.result : ''

  if (envelope.is_error === true) return { cliError: result || 'Claude reported an error.', sessionId }
  if (structured && Object.hasOwn(envelope, 'structured_output')) return { json: envelope.structured_output, sessionId }
  return { ...parseResponse(result, structured), sessionId }
}

export class ClaudeAdapter extends CliAdapter {
  declare readonly name: 'claude'

  constructor(options: ModelAdapterOptions) {
    super('claude', options)
  }

  protected invocation(cli: ModelCli, schema: OutputSchema, researchOnline: boolean): ModelInvocation {
    const { flags } = cli
    const print = supportedFlag(flags, '-p', '--print')
    const args = print ? [print] : []
    const outputFormat = supportedFlag(flags, '--output-format')
    if (outputFormat) args.push(outputFormat, 'json')

    const restrictions: string[] = []
    for (const [flag, ...values] of [
      ['--tools', researchOnline ? 'WebSearch,WebFetch' : ''],
      ['--strict-mcp-config'],
      ['--disable-slash-commands'],
      ['--setting-sources', 'project'],
      ['--system-prompt', researchOnline ? 'Use only WebSearch and WebFetch for public job research. Return only the requested JSON.' : SYSTEM_PROMPT],
      ['--no-session-persistence']
    ]) {
      if (supportedFlag(flags, flag)) restrictions.push(flag, ...values)
    }
    const model = this.options.settings.models.claude_model
    if (model && supportedFlag(flags, '--model')) restrictions.push('--model', model)

    let structured = false
    if (outputFormat && supportedFlag(flags, '--json-schema')) {
      const { $schema, title, ...schemaArgument } = schema.definition
      let argument = JSON.stringify(schemaArgument)
      const fits = (): boolean => JSON.stringify([
        cli.executable, ...cli.prefix, ...args, '--json-schema', argument, ...restrictions
      ]).length <= MAX_COMMAND_LENGTH
      if (!fits()) argument = JSON.stringify(schemaArgument, (key, value: unknown) =>
        key === 'description' && typeof value === 'string' ? undefined : value)
      if (fits()) {
        args.push('--json-schema', argument)
        structured = true
      }
    }
    return { args: [...args, ...restrictions], structured, decode: (raw) => decodeClaude(raw, structured, Boolean(outputFormat)) }
  }
}
