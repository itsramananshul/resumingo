import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { detectFlags, runDoctor } from '../src/core/doctor'
import { findExecutable, resolveClaudeExecutable } from '../src/core/doctor/executable'
import { runCommand } from '../src/core/process'
import { loadDefaultSettings } from '../src/core/workspace/settings'
import { packageDir } from './fixtures'

let directory: string
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), 'resume-tailor-doctor-test-')) })
afterAll(async () => { await rm(directory, { recursive: true, force: true }) })

it('resolves a Windows npm shim to the executable without invoking the shim', async () => {
  const shim = join(directory, 'claude.cmd')
  const executable = join(directory, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
  await mkdir(dirname(executable), { recursive: true })
  await writeFile(executable, '')
  await writeFile(shim, '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe" %*\r\n')
  const options = { env: { Path: directory, PATHEXT: '.exe;.cmd' }, platform: 'win32' as const }
  expect(await findExecutable('claude', options)).toBe(shim)
  if (process.platform === 'win32') {
    expect(await resolveClaudeExecutable('claude', options)).toBe(executable)
  }
})

it('extracts both long and short option spellings from CLI help', () => {
  expect(detectFlags('  -p, --print             Print\n  --json-schema <schema>\n  -o, --output-last-message <FILE>\n'))
    .toEqual({ '-p': true, '--print': true, '--json-schema': true, '-o': true, '--output-last-message': true })
})

it.skipIf(process.platform !== 'darwin')('gives macOS setup commands when configured executables are missing', async () => {
  const settings = await loadDefaultSettings(packageDir)
  for (const tool of ['claude', 'codex', 'latexmk', 'pdflatex'] as const) {
    settings.paths[tool] = join(directory, 'missing-' + tool)
  }
  settings.voice.whisper_cli = join(directory, 'missing-whisper')
  const report = await runDoctor({ settings, packageDir, modelsDir: directory, bundledWhisper: settings.voice.whisper_cli })
  expect(report.checks).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'claude', ok: false, fixHint: expect.stringContaining('npm i -g @anthropic-ai/claude-code') }),
    expect.objectContaining({ id: 'codex', ok: false, fixHint: expect.stringContaining('npm i -g @openai/codex') }),
    expect.objectContaining({ id: 'latexmk', ok: false, fixHint: expect.stringContaining('brew install --cask basictex') }),
    expect.objectContaining({ id: 'whisper_cli', ok: false, fixHint: expect.stringContaining('brew install whisper.cpp') })
  ]))
})

it('captures both process streams and times out a long-running child', async () => {
  const result = await runCommand(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err");'])
  expect(result).toMatchObject({ code: 0, stdout: 'out', stderr: 'err' })
  const stopped = await runCommand(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { timeoutMs: 150 })
  expect(stopped.stopped).toBe('timeout')
})

it('cancels a long-running child via an abort signal', async () => {
  const controller = new AbortController()
  const child = runCommand(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { signal: controller.signal })
  controller.abort()
  expect((await child).stopped).toBe('cancelled')
})
