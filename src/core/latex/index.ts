import { access, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { findExecutable } from '../doctor/executable'
import { runCommand } from '../process'
import type { BodyLines } from '../resume/template'
import { writeAtomic } from '../workspace/storage'
import { latexEnvironment, latexInstallHint } from './environment'

export interface LatexDiagnostic {
  message: string
  file?: string
  line?: number
  bodyLine?: number
}

export interface CompileLatexOptions {
  buildDir: string
  latexmk?: string
  pdflatex?: string
  bodyLines?: BodyLines
  timeoutMs?: number
  signal?: AbortSignal
}

interface CompileArtifacts {
  buildDir: string
  texPath: string
  logPath: string
  log: string
  diagnostics: LatexDiagnostic[]
  durationMs: number
}

export type CompileLatexResult = CompileArtifacts & (
  { ok: true; status: 'compiled'; pdfPath: string } |
  { ok: false; status: 'failed' | 'cancelled' | 'timeout' }
)

export function parseLatexLog(log: string, texFile = 'resume.tex', bodyLines?: BodyLines): LatexDiagnostic[] {
  const diagnostics: LatexDiagnostic[] = []
  let pending: LatexDiagnostic | undefined
  for (const text of log.split(/\r?\n/)) {
    const location = /^(.+?\.(?:tex|sty|cls|def|cfg)):(\d+):\s*(.+)$/i.exec(text.trim())
    if (location) {
      const [, file, line, message] = location
      pending = { file, line: Number(line), message }
      diagnostics.push(pending)
    } else if (/^!\s+(?!==>)/.test(text)) {
      pending = { message: text.slice(2).trim() }
      diagnostics.push(pending)
    } else if (pending && pending.line === undefined) {
      const line = /^l\.(\d+)\b/.exec(text)
      if (line) {
        pending.file = texFile
        pending.line = Number(line[1])
      }
    }
  }

  for (const diagnostic of diagnostics) {
    const { file, line } = diagnostic
    if (bodyLines && file && basename(file.replace(/\\/g, '/')) === basename(texFile) &&
      line !== undefined && line >= bodyLines.startLine && line <= bodyLines.endLine) {
      diagnostic.bodyLine = line - bodyLines.startLine + 1
    }
  }
  return diagnostics
}

async function readLog(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export async function compileLatex(tex: string, options: CompileLatexOptions): Promise<CompileLatexResult> {
  const start = Date.now()
  const root = resolve(options.buildDir)
  await mkdir(root, { recursive: true })
  const buildDir = await mkdtemp(join(root, 'latex-'))
  const texPath = join(buildDir, 'resume.tex')
  const logPath = join(buildDir, 'resume.log')
  const pdfPath = join(buildDir, 'resume.pdf')
  const artifacts = (): CompileArtifacts => ({
    buildDir, texPath, logPath, log: '', diagnostics: [], durationMs: Date.now() - start
  })
  const fail = (message: string, status: 'failed' | 'cancelled' | 'timeout' = 'failed'): CompileLatexResult =>
    ({ ...artifacts(), ok: false, status, diagnostics: [{ message }] })
  if (options.signal?.aborted) return fail('LaTeX build cancelled.', 'cancelled')

  try {
    await writeAtomic(texPath, tex)
    const env = await latexEnvironment()
    const latexmk = await findExecutable(options.latexmk ?? 'latexmk', { env })
    const pdflatex = await findExecutable(options.pdflatex ?? 'pdflatex', { env })
    if (!latexmk) return fail('latexmk executable was not found. ' + latexInstallHint)
    if (!pdflatex) return fail('pdflatex executable was not found. ' + latexInstallHint)

    const version = await runCommand(pdflatex, ['--version'], { env, signal: options.signal, timeoutMs: 5_000 })
    if (version.stopped === 'cancelled') return fail('LaTeX build cancelled.', 'cancelled')
    const noInstall = /miktex/i.test(version.stdout + version.stderr) ? ' -disable-installer' : ''
    const executable = pdflatex.replace(/\\/g, '/')
    // latexmk passes its pdflatex command to a shell. Only interpolate a plain executable path.
    if (/["'$`%!\r\n]/.test(executable)) return fail('The pdflatex path contains unsupported shell characters.')
    const engine = '"' + executable + '" -no-shell-escape' + noInstall + ' %O %S'

    const result = await runCommand(latexmk, [
      '-norc', '-pdf', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error',
      '-pdflatex=' + engine, 'resume.tex'
    ], { cwd: buildDir, env, signal: options.signal, timeoutMs: options.timeoutMs ?? 120_000 })

    const log = await readLog(logPath)
    const diagnostics = parseLatexLog(log || result.stdout, 'resume.tex', options.bodyLines)
    const metadata = { ...artifacts(), log: log || result.stdout + result.stderr, diagnostics }
    if (result.stopped === 'cancelled' || result.stopped === 'timeout') {
      const message = result.stopped === 'timeout' ? 'LaTeX build timed out.' : 'LaTeX build cancelled.'
      return { ...metadata, ok: false, status: result.stopped, diagnostics: [...diagnostics, { message }] }
    }
    if (result.code !== 0 || result.stopped) {
      const message = (result.stderr + '\n' + result.stdout).trim().slice(-1600)
      return { ...metadata, ok: false, status: 'failed', diagnostics: diagnostics.length ? diagnostics :
        [{ message: message || 'latexmk exited without producing a PDF.' }] }
    }
    await access(pdfPath)
    return { ...metadata, ok: true, status: 'compiled', pdfPath }
  } catch (error) {
    if (options.signal?.aborted) return fail('LaTeX build cancelled.', 'cancelled')
    return fail(error instanceof Error ? error.message : String(error))
  }
}
