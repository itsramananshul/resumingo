import spawn from 'cross-spawn'
import treeKill from 'tree-kill'

export interface CommandResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  stopped?: 'cancelled' | 'timeout' | 'output-limit'
}

export interface CommandOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  input?: string
  timeoutMs?: number
  signal?: AbortSignal
  outputLimit?: number
}

export async function runCommand(
  command: string,
  args: string[],
  options: CommandOptions = {}
): Promise<CommandResult> {
  options.signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let stopped: CommandResult['stopped']
    const outputLimit = options.outputLimit ?? 16 * 1024 * 1024

    function stop(reason: NonNullable<CommandResult['stopped']>): void {
      if (stopped || child.exitCode !== null || !child.pid) return
      stopped = reason
      treeKill(child.pid, 'SIGKILL', (error) => {
        if (error && child.exitCode === null) child.kill('SIGKILL')
      })
    }

    const cancel = (): void => stop('cancelled')
    const timer = options.timeoutMs === undefined ? undefined :
      setTimeout(() => stop('timeout'), options.timeoutMs)
    options.signal?.addEventListener('abort', cancel, { once: true })
    if (options.signal?.aborted) cancel()

    function cleanup(): void {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', cancel)
    }

    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < outputLimit) stdout += chunk
      if (stdout.length + stderr.length > outputLimit) stop('output-limit')
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < outputLimit) stderr += chunk
      if (stdout.length + stderr.length > outputLimit) stop('output-limit')
    })
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') {
        cleanup()
        reject(error)
      }
    })
    child.once('error', (error) => {
      cleanup()
      reject(error)
    })
    child.once('close', (code, signal) => {
      cleanup()
      resolve({ code, signal, stdout, stderr, stopped })
    })
    child.stdin?.end(options.input)
  })
}
