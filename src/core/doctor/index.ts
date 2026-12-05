import { stat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelAdapters, type AdapterName, type CliCapability, type DoctorCheck, type DoctorReport, type ResumeBody, type Settings } from '../../shared/types'
import { compileLatex } from '../latex'
import { latexEnvironment, latexInstallHint } from '../latex/environment'
import { loadModelCli, modelCliCompatibility, modelCliLabels } from '../models/cli'
import { extractPdf, normalizePdfText } from '../pdf'
import { runCommand } from '../process'
import { renderBody } from '../resume/render'
import { assembleTemplate } from '../resume/template'
import { loadDefaultSettings } from '../workspace/settings'
import { readJson } from '../workspace/storage'
import { findExecutable, findWhisperExecutable } from './executable'

export { detectFlags } from '../models/cli'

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

async function modelCli(id: AdapterName, options: DoctorOptions): Promise<{ capability: CliCapability; check: DoctorCheck }> {
  const label = modelCliLabels[id]
  const npmPackage = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', opencode: '@opencode/cli' }[id]
  const hint = 'Install ' + label + ' CLI with npm i -g ' + npmPackage +
    ' and make it available on PATH, or set the executable path in settings.json.'
  let capability: CliCapability = { executable: null, flags: {} }
  try {
    const { executable, prefix, env, flags } = await loadModelCli(id, {
      packageDir: options.packageDir, mockDir: options.mockDir,
      settings: { ...options.settings, mock_mode: Boolean(options.mockDir) },
      env: { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }
    })
    capability = { executable, flags }
    const version = await probe(executable, [...prefix, '--version'], env)
    const issue = modelCliCompatibility(id, flags)
    const ok = version.ok && !issue
    const detail = [version.detail, issue, ok && !prefix.length ? 'Sign-in status is unverified.' : undefined].filter(Boolean).join(' ')
    return { capability, check: check(id, label + ' CLI', ok, detail, hint) }
  } catch (error) {
    return { capability, check: check(id, label + ' CLI', false, error instanceof Error ? error.message : String(error), hint) }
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
  const whisperHint = process.platform === 'darwin'
    ? 'Run brew install whisper.cpp and make whisper-cli available on PATH.'
    : process.platform === 'linux'
      ? 'Install or build whisper.cpp and add whisper-cli to PATH or set its path in settings.json.'
      : 'Install whisper-cli or provide its executable path in settings.json.'
  const [clis, git, latexmk, pdflatex, whisper] = await Promise.all([
    Promise.all(modelAdapters.map((id) => modelCli(id, options))),
    probe(await findExecutable('git'), ['--version']),
    probe(await findExecutable(settings.paths.latexmk, { env }), ['-v'], env),
    probe(await findExecutable(settings.paths.pdflatex, { env }), ['--version'], env),
    findWhisperExecutable(settings.voice.whisper_cli, options.bundledWhisper)
  ])
  const modelAvailable = clis.some(({ check }) => check.ok)
  for (const { check } of clis) publish(!check.ok && modelAvailable ? { ...check, optional: true } : check)
  publish(check('git', 'Git', git.ok && !options.gitError, options.gitError || git.detail,
    (process.platform === 'darwin' && !git.ok ? 'Install Git with brew install git or xcode-select --install. ' : 'Make sure Git is available on PATH. ') +
    'Set your Git user.name and user.email and reopen the workspace to initialize history.'))
  publish(check('latexmk', 'latexmk', latexmk.ok, latexmk.detail, latexInstallHint))
  publish(check('pdflatex', 'pdflatex', pdflatex.ok, pdflatex.detail, process.platform === 'win32'
    ? 'Install pdfLaTeX or set its path in settings.json.' : latexInstallHint))
  publish(check('whisper_cli', 'whisper.cpp', Boolean(whisper), whisper ?? 'whisper-cli was not found.', whisperHint))

  const model = settings.voice.model
  const modelFile = /^[a-z0-9._-]+$/i.test(model) ? join(options.modelsDir, 'ggml-' + model + '.bin') : undefined
  const speechModel = options.speechModel?.ok ?? Boolean(modelFile && await modelExists(modelFile))
  publish(check('whisper_model', 'Speech model', speechModel,
    options.speechModel?.detail ?? (speechModel ? modelFile! : 'Model ' + model + ' is missing.'), 'Install a local speech model in Doctor.'))

  const flags = Object.fromEntries(clis.map(({ check, capability }) => [check.id, capability])) as DoctorReport['flags']
  const compileHint = 'Check the LaTeX tools above and install the template packages in your TeX distribution.'
  if (!latexmk.ok || !pdflatex.ok) {
    publish(check('baseline_pages', 'Baseline compile', false, 'LaTeX tools are unavailable.', latexInstallHint))
    publish(check('overleaf_parity', 'Baseline PDF text parity', false, 'Waiting on a successful baseline compile.', latexInstallHint))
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
