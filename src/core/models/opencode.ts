import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliAdapter, parseResponse, type DecodedOutput, type ModelInvocation, type OutputSchema } from './adapter'
import { supportedFlag, type ModelAdapterOptions, type ModelCli } from './cli'

const agent = 'resumingo'
function agentConfig(researchOnline: boolean): string {
  return JSON.stringify({
    agents: {
      [agent]: {
        mode: 'primary',
        system: researchOnline ? 'Use only websearch and webfetch for public job research. Return only the requested response.' :
          'You are a component of a resume app. Return only the requested response.',
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          ...(researchOnline ? ['websearch', 'webfetch'].map((action) => ({ action, resource: '*', effect: 'allow' })) : [])
        ]
      }
    }
  })
}

interface OpenCodeEvent {
  type?: string
  sessionID?: string
  part?: { text?: string }
  error?: { message?: string }
}

function decodeOpenCode(raw: string): DecodedOutput {
  let text = ''
  let sessionId: string | undefined
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let event: OpenCodeEvent
    try { event = JSON.parse(line) as OpenCodeEvent } catch { continue }
    if (!event || typeof event !== 'object') continue
    if (event.sessionID) sessionId = event.sessionID
    if (event.type === 'error') return { cliError: event.error?.message || 'OpenCode reported an error.', sessionId }
    if (event.type === 'text' && typeof event.part?.text === 'string') text += event.part.text
  }
  return { ...parseResponse(text, false), sessionId }
}

export class OpencodeAdapter extends CliAdapter {
  declare readonly name: 'opencode'

  constructor(options: ModelAdapterOptions) {
    super('opencode', options)
  }

  protected async invocation(cli: ModelCli, _schema: OutputSchema, researchOnline: boolean): Promise<ModelInvocation> {
    const args = ['run', '--standalone', '--agent', agent, '--format', 'json']
    if (supportedFlag(cli.flags, '--archived')) args.push('--archived')
    const model = this.options.settings.models.opencode_model
    if (model) {
      const flag = supportedFlag(cli.flags, '--model', '-m')
      if (!flag) throw new Error('This OpenCode CLI does not support selecting a model.')
      args.push(flag, model)
    }

    // Only the dedicated prompt agent can act in this directory. Keep OpenCode's data and login paths.
    const cwd = await mkdtemp(join(tmpdir(), 'resume-tailor-opencode-'))
    const env = {
      ...cli.env,
      PWD: cwd,
      OPENCODE_CONFIG: undefined,
      OPENCODE_CONFIG_DIR: cwd,
      OPENCODE_CONFIG_CONTENT: agentConfig(researchOnline),
      OPENCODE_CONFIG_PROJECT_DISABLE: '1',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_TEST_HOME: cwd
    }
    return { args, cwd, env, structured: false, decode: decodeOpenCode, cleanup: () => rm(cwd, { recursive: true, force: true }) }
  }
}
