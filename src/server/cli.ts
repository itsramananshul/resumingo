import { parseArgs } from 'node:util'
import { startWebServer } from './index'
import { openOnHost } from './open'

export async function runWebCli(appRoot: string, args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: {
    port: { type: 'string' },
    'no-open': { type: 'boolean' },
    workspace: { type: 'string' },
    mock: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }
  } })
  if (values.help) {
    console.log('Usage: resumingo [--port <0-65535>] [--no-open] [--workspace <dir>] [--mock]')
    return
  }
  const port = values.port === undefined ? 0 : Number(values.port)
  if ((values.port !== undefined && !/^\d+$/.test(values.port)) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Choose a port from 0 to 65535.')
  }
  if (values.workspace === '') throw new Error('Provide a workspace directory.')
  const server = await startWebServer({ appRoot, port, workspace: values.workspace, mock: values.mock })
  async function shutdown(): Promise<void> {
    try { await server.close() } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
  process.once('SIGINT', () => void shutdown())
  process.once('SIGTERM', () => void shutdown())
  console.log('Resumingo is running at ' + server.url)
  if (!values['no-open']) {
    await openOnHost(server.url).catch((error: Error) => console.error('Open the link above in your browser. ' + error.message))
  }
}
