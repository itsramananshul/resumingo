import { stat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliCapability, DoctorCheck, DoctorReport, ResumeBody, Settings } from '../../shared/types'
import { compileLatex } from '../latex'
import { latexEnvironment } from '../latex/environment'
import { extractPdf, normalizePdfText } from '../pdf'
import { runCommand } from '../process'
import { renderBody } from '../resume/render'
import { assembleTemplate } from '../resume/template'
import { loadDefaultSettings } from '../workspace/settings'
import { readJson } from '../workspace/storage'
import { findExecutable, findWhisperExecutable, resolveClaudeExecutable } from './executable'

export interface DoctorOptions {
  packageDir: string
  settings: Settings
  modelsDir: string
  bundledWhisper?: string
  mockDir?: string
  speechModel?: { ok: boolean; detail: string }
  gitError?: string
  onCheck?: (check: DoctorCheck) => void
}

interface Probe {
  ok: boolean
  detail: string
  text: string
}

async function probe(command: string | null, args: string[], env?: NodeJS.ProcessEnv): Promise<Probe> {
  if (!command) return { ok: false, detail: 'Executable not found.', text: '' }
  try {
    const result = await runCommand(command, args, { env, timeoutMs: 15_000 })
    const text = (result.stdout + '\n' + result.stderr).trim()
    const ok = result.code === 0 && !result.stopped
    return {
      ok,
      text,
      detail: result.stopped ? 'Command stopped: ' + result.stopped :
        ok ? text.split(/\r?\n/)[0].trim() || 'Command finished.' : text.slice(0, 800) || 'Command failed.'
    }
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error), text: '' }
  }
}

export function detectFlags(help: string): Record<string, boolean> {
  const switches = help.match(/(?<=^|[\s,([])--?[a-z][\w-]*(?=[\s,=\])<]|$)/gim) ?? []
  return Object.fromEntries([...new Set(switches)].sort().map((flag) => [flag, true]))
}

function check(id: string, label: string, ok: boolean, detail: string, hint: string): DoctorCheck {
  return { id, label, ok, detail, fixHint: ok ? '' : hint }
}

async function modelExists(path: string): Promise<boolean> {
  try {
    const file = await stat(path)
    return file.isFile() && file.size > 0
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function modelCli(
  label: 'Claude' | 'Codex', command: string, mockDir?: string
): Promise<{ capability: CliCapability; version: DoctorCheck; flags: DoctorCheck }> {
  const id = label.toLowerCase()
  const hint = 'Install ' + label + ' CLI or set the executable path in settings.json.'
  const env: NodeJS.ProcessEnv = { ...process.env, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }
  const prefix = mockDir ? [join(mockDir, id + '-mock.mjs')] : []
  if (mockDir && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  let executable: string | null = null
  let error = ''
  try {
    executable = mockDir ? process.execPath : label === 'Claude' ? await resolveClaudeExecutable(command, { env }) :
      await findExecutable(command, { env })
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  const [version, help] = await Promise.all([
    probe(executable, [...prefix, '--version'], env),
    probe(executable, [...prefix, ...(label === 'Claude' ? ['--help'] : ['exec', '--help'])], env)
  ])
  const flags = help.ok ? detectFlags(help.text) : {}
  const count = Object.keys(flags).length
  return {
    capability: { executable, flags },
    version: check(id, label + ' CLI', version.ok, error || version.detail, hint),
    flags: check(id + '_flags', label + ' CLI flags', count > 0,
      count ? count + ' flags detected.' : error || (help.ok ? 'No flags detected.' : help.detail), hint)
  }
}

export async function runDoctor(options: DoctorOptions): Promise<DoctorReport> {
  const checks: DoctorCheck[] = []
  function publish(result: DoctorCheck): DoctorCheck {
    checks.push(result)
    options.onCheck?.(result)
    return result
  }

  const { settings, packageDir } = options
  const env = await latexEnvironment()
  const texHint = process.platform === 'darwin'
    ? 'Install MacTeX (brew install --cask mactex-no-gui) and add /Library/TeX/texbin to PATH.'
    : process.platform === 'linux'
      ? 'Install TeX Live and latexmk with your distribution package manager and check PATH.'
      : 'Install MiKTeX or TeX Live and make latexmk and Perl available on PATH.'
  const whisperHint = process.platform === 'darwin'
    ? 'Run brew install whisper.cpp and make whisper-cli available on PATH.'
    : process.platform === 'linux'
      ? 'Install or build whisper.cpp and add whisper-cli to PATH or set its path in settings.json.'
      : 'Install whisper-cli or provide its executable path in settings.json.'
  const [claude, codex, git, latexmk, pdflatex, whisper] = await Promise.all([
    modelCli('Claude', settings.paths.claude, options.mockDir),
    modelCli('Codex', settings.paths.codex, options.mockDir),
    probe(await findExecutable('git'), ['--version']),
    probe(await findExecutable(settings.paths.latexmk, { env }), ['-v'], env),
    probe(await findExecutable(settings.paths.pdflatex, { env }), ['--version'], env),
    findWhisperExecutable(settings.voice.whisper_cli, options.bundledWhisper)
  ])
  publish(claude.version)
  publish(claude.flags)
  publish(codex.version)
  publish(codex.flags)
  publish(check('git', 'Git', git.ok && !options.gitError, options.gitError || git.detail,
    'Install Git and set your Git user.name and user.email. Reopen the workspace to initialize history.'))
  publish(check('latexmk', 'latexmk', latexmk.ok, latexmk.detail, texHint))
  publish(check('pdflatex', 'pdflatex', pdflatex.ok, pdflatex.detail, process.platform === 'win32'
    ? 'Install pdfLaTeX or set its path in settings.json.' : texHint))
  publish(check('whisper_cli', 'whisper.cpp', Boolean(whisper), whisper ?? 'whisper-cli was not found.', whisperHint))

  const model = settings.voice.model
  const modelFile = /^[a-z0-9._-]+$/i.test(model) ? join(options.modelsDir, 'ggml-' + model + '.bin') : undefined
  const speechModel = options.speechModel?.ok ?? Boolean(modelFile && await modelExists(modelFile))
  publish(check('whisper_model', 'Speech model', speechModel,
    options.speechModel?.detail ?? (speechModel ? modelFile! : 'Model ' + model + ' is missing.'), 'Install a local speech model in Doctor.'))

  const flags = { claude: claude.capability, codex: codex.capability }
  const compileHint = 'Check the LaTeX tools above and install the template packages in your TeX distribution.'
  if (!latexmk.ok || !pdflatex.ok) {
    publish(check('baseline_pages', 'Baseline compile', false, 'LaTeX tools are unavailable.', compileHint))
    publish(check('overleaf_parity', 'Baseline PDF text parity', false, 'Waiting on a successful baseline compile.', compileHint))
    return { checks, flags }
  }

  const work = await mkdtemp(join(tmpdir(), 'resume-tailor-doctor-'))
  try {
    const templates = join(packageDir, 'templates')
    const [template, body, defaults] = await Promise.all([
      readFile(join(templates, 'resume_template.tex'), 'utf8'),
      readJson<ResumeBody>(join(templates, 'body_baseline.json')),
      loadDefaultSettings(packageDir)
    ])
    const assembled = assembleTemplate(template, renderBody(body), defaults.layout_knobs)
    const compiled = await compileLatex(assembled.tex, {
      ...settings.paths, bodyLines: assembled.bodyLines, buildDir: work
    })
    if (!compiled.ok) throw new Error(compiled.diagnostics.map(({ message }) => message).join('\n'))
    const local = await extractPdf(compiled.pdfPath)
    publish(check('baseline_pages', 'Baseline compile', local.pageCount === 1,
      'Compiled to ' + local.pageCount + (local.pageCount === 1 ? ' page.' : ' pages.'), compileHint))
    const reference = await extractPdf(join(templates, 'resume_baseline_reference.pdf'))
    const matches = normalizePdfText(local.text) === normalizePdfText(reference.text)
    publish(check('overleaf_parity', 'Baseline PDF text parity', matches,
      matches ? 'Extracted text matches the reference PDF.' : 'Local and reference text differ.',
      'Compare the TeX distribution, fonts and installed packages with the reference build.'))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    if (!checks.some(({ id }) => id === 'baseline_pages')) {
      publish(check('baseline_pages', 'Baseline compile', false, detail, compileHint))
    }
    publish(check('overleaf_parity', 'Baseline PDF text parity', false, detail, compileHint))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return { checks, flags }
}
