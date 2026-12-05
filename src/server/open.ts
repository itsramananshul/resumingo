import { spawn } from 'node:child_process'
import { join } from 'node:path'

export async function openOnHost(target: string): Promise<void> {
  const windows = process.platform === 'win32'
  const url = target.startsWith('http://127.0.0.1:')
  const systemRoot = process.env.SystemRoot || process.env.WINDIR
  if (windows && !systemRoot) throw new Error('The Windows system directory could not be located.')
  const command = windows
    ? (url ? join(systemRoot!, 'System32', 'rundll32.exe') : join(systemRoot!, 'explorer.exe'))
    : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = windows && url ? ['url.dll,FileProtocolHandler', target] : [target]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
}
