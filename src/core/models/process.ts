import { createInterface } from 'node:readline'
import { spawn } from 'cross-spawn'
import treeKill from 'tree-kill'
import type { ModelCli } from './cli'
import type { ModelRunOptions } from './types'

interface CliResult {
  code: number | null
  stdout: string
  stderr: string
}

export function runModelProcess(
  cli: ModelCli,
  args: string[],
  input: string,
  options: { cwd: string; env?: NodeJS.ProcessEnv; signal: AbortSignal; onLog?: ModelRunOptions['onLog'] }
): Promise<CliResult> {
  const { signal, onLog } = options
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(cli.executable, args, {
      cwd: options.cwd,
      env: options.env ?? cli.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let closed = false
    let killing = false
    let finished = false
    let exitCode: number | null = null
    let killDeadline: ReturnType<typeof setTimeout> | undefined
    const lines = onLog && createInterface({ input: child.stderr, crlfDelay: Infinity })
    if (lines) lines.on('line', (line) => onLog(line, 'stderr'))

    function cleanup(): void {
      lines?.close()
      clearTimeout(killDeadline)
      signal.removeEventListener('abort', stop)
    }

    function finish(): void {
      if (finished) return
      finished = true
      cleanup()
      resolve({ code: exitCode, stdout, stderr })
    }

    function stop(): void {
      if (!child.pid || killing || closed) return
      killing = true
      killDeadline = setTimeout(() => {
        killing = false
        if (!closed && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        child.stdin.destroy()
        child.stdout.destroy()
        child.stderr.destroy()
        if (closed) finish()
        else killDeadline = setTimeout(() => { child.unref(); finish() }, 250)
      }, 1_350)
      treeKill(child.pid, 'SIGKILL', (error) => {
        if (error && !closed) child.kill('SIGKILL')
        killing = false
        if (closed) finish()
      })
    }

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPIPE' || error.code === 'ECONNRESET' || signal.aborted) return
      stop()
      reject(error)
    })
    child.once('error', (error) => {
      if (!killing) cleanup()
      else lines?.close()
      reject(error)
    })
    child.once('close', (code) => {
      closed = true
      exitCode = code
      if (!killing) finish()
    })
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    child.stdin.end(input)
  })
}
