import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { findExecutable, resolveClaudeExecutable, resolveOpencodeExecutable } from '../src/core/doctor/executable'
import { ClaudeAdapter, CodexAdapter, OpencodeAdapter, createModelService, ModelCallError,
  type AdapterName, type ModelSettings, type PromptId, type Role } from '../src/core/models'
import { Workspace } from '../src/core/workspace'
import { loadDefaultSettings } from '../src/core/workspace/settings'
import { readJson } from '../src/core/workspace/storage'
import { packageDir } from './fixtures'

const prompts = [
  ['job_extractor', '01_extract_job', 'job_tql'],
  ['ats_evaluator', '02_ats_evaluate', 'ats_report_baseline'],
  ['drafter', '03_claude_draft', 'draft_round1'],
  ['reviewer', '04_codex_review', 'review_round1'],
  ['drafter', '05_claude_revise', 'revision_round1'],
  ['page_fitter', '06_page_fit', 'page_fit_round1'],
  ['importer', '07_import_resume', 'import_resume'],
  ['note_extractor', '08_brain_dump', 'brain_dump'],
  ['assistant', '09_assistant', 'assistant_generic'],
  ['page_fit_verifier', '10_page_fit_verifier', 'page_fit_round1'],
  ['drafter', '11_tailoring_strategy', 'strategy'],
  ['drafter', '12_job_research', 'research']
] as const satisfies readonly [Role, PromptId, string][]
const adapterClasses = { claude: ClaudeAdapter, codex: CodexAdapter, opencode: OpencodeAdapter }
const openCodeHelp = '  --standalone\n  --agent <name>\n  --format <choice>\n  --archived\n  --model, -m <model>'
const mockEnv = { RESUME_TAILOR_MOCK: '1', RT_MOCK_DELAY_MS: '0', RT_MOCK_SCENARIO: 'normal', RT_MOCK_FAIL: undefined }
const review = { verdict: 'approve', issues: [], responses_to_previous: [], summary: 'Approved.' }
const fencedReview = '```json\n' + JSON.stringify(review) + '\n```'
let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'resume-tailor-model-test-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

async function fakeAdapter(name: AdapterName, help: string, responseCode: string, schemasPackage = packageDir,
  settings?: ModelSettings) {
  const script = `
    if (process.argv.includes('--help')) {
      console.log(${JSON.stringify(help)})
      process.exit(0)
    }
    process.stdin.setEncoding('utf8')
    let input = ''
    for await (const chunk of process.stdin) input += chunk
    ${responseCode}
  `
  await writeFile(join(directory, `${name}-mock.mjs`), script)
  return new adapterClasses[name]({
    packageDir: schemasPackage, settings: settings ?? await loadDefaultSettings(packageDir), mockDir: directory, env: mockEnv
  })
}

it.each(['claude', 'codex', 'opencode'] as const)('runs every package prompt through the %s mock and validates its output', async (name) => {
  const settings = await loadDefaultSettings(packageDir)
  for (const role of Object.keys(settings.roles) as Role[]) settings.roles[role] = name
  const service = createModelService({
    workspace: new Workspace(directory, packageDir),
    packageDir,
    settings: { ...settings, mock_mode: name !== 'codex' },
    env: { ...mockEnv, RESUME_TAILOR_MOCK: name === 'codex' ? '1' : '0' }
  })

  for (const [role, promptId, fixture] of prompts) {
    const template = await readFile(join(packageDir, 'prompts', promptId + '.md'), 'utf8')
    const vars = Object.fromEntries([...template.matchAll(/\{\{([A-Z_]+)\}\}/g)]
      .map(([, key]) => [key, key === 'ROUND' ? '1' : 'sample']))
    const progress: string[] = []
    const result = await service.runRole(role, promptId, vars, {
      cwd: directory, logDir: directory, label: promptId, researchOnline: promptId === '12_job_research',
      appendix: 'Use the approved profile.',
      onLog: (line, stream) => { if (stream === 'stderr') progress.push(line) }
    })
    expect(result.adapter).toBe(name)
    const expected = await readJson(join(dirname(packageDir), 'mock', 'fixtures', fixture + '.json'))
    if (promptId === '03_claude_draft') expect(result.json).toMatchObject({ body: expected, verdict: 'approve', note: expect.any(String) })
    else if (promptId === '04_codex_review' || promptId === '05_claude_revise') {
      const revision = await readJson<{ body: unknown }>(join(dirname(packageDir), 'mock', 'fixtures', 'revision_round1.json'))
      expect(result.json).toMatchObject({ body: revision.body, verdict: 'changes', note: expect.any(String) })
    } else if (promptId === '06_page_fit' || promptId === '10_page_fit_verifier') {
      expect(result.json).toMatchObject({ ...expected as object, verdict: 'approve', note: expect.any(String) })
    } else expect(result.json).toEqual(expected)
    expect(result.promptText).toContain('\n## App notes\n\nUse the approved profile.')
    expect(await readFile(join(directory, promptId + '.prompt.md'), 'utf8')).toBe(result.promptText)
    expect(await readFile(join(directory, promptId + '.raw.txt'), 'utf8')).toBe(result.raw)
    expect(await readJson(join(directory, promptId + '.json'))).toEqual(result.json)
    const meta = await readJson<{ args: string[] }>(join(directory, promptId + '.meta.json'))
    expect(meta).toMatchObject({ adapter: name, exitCode: 0, durationMs: result.durationMs, sessionId: result.sessionId ?? null })
    expect(meta.args).not.toContain(result.promptText)
    if (name === 'codex') {
      expect(progress).toContain('Done.')
      expect(meta.args).toContain('model_reasoning_effort=medium')
      expect(meta.args).not.toContain('--color')
      const outputPath = meta.args[meta.args.indexOf('-o') + 1]
      await expect(readFile(outputPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } else if (name === 'claude') {
      expect(result.sessionId).toMatch(/^mock-/)
      expect(meta.args).toContain('--strict-mcp-config')
      expect(meta.args[meta.args.indexOf('--tools') + 1]).toBe(promptId === '12_job_research' ? 'WebSearch,WebFetch' : '')
      const schema = JSON.parse(meta.args[meta.args.indexOf('--json-schema') + 1])
      expect(schema).not.toHaveProperty('$schema')
      expect(schema).not.toHaveProperty('title')
    } else {
      expect(result.sessionId).toMatch(/^mock-/)
      expect(meta.args.slice(1)).toEqual(['run', '--standalone', '--agent', 'resumingo', '--format', 'json', '--archived'])
      expect(result.promptText).toContain('exactly one fenced')
    }
  }
}, 15_000)

it('passes the configured OpenCode model and isolates its agent and config while retrying malformed JSON', async () => {
  const settings = await loadDefaultSettings(packageDir)
  settings.models.opencode_model = 'provider/model#variant'
  const invalid = '```json\n{"verdict":42}\n```'
  const adapter = await fakeAdapter('opencode', openCodeHelp, `
    const { writeFile } = await import('node:fs/promises')
    await writeFile(${JSON.stringify(join(directory, 'runtime.json'))}, JSON.stringify({
      args: process.argv.slice(2), cwd: process.cwd(), pwd: process.env.PWD,
      configDir: process.env.OPENCODE_CONFIG_DIR, project: process.env.OPENCODE_CONFIG_PROJECT_DISABLE,
      config: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT)
    }))
    if (!input.includes('exactly one fenced')) process.exit(2)
    const text = input.includes('data/verdict must be string') ? ${JSON.stringify(fencedReview)} : ${JSON.stringify(invalid)}
    for (const chunk of [text.slice(0, 12), text.slice(12)]) {
      console.log(JSON.stringify({ type: 'text', sessionID: 'fresh', part: { text: chunk } }))
    }
  `, packageDir, settings)

  const result = await adapter.run('Review the resume.', 'review', { cwd: directory })
  expect(result).toMatchObject({ json: review, sessionId: 'fresh' })
  expect(result.promptText).toContain('data/verdict must be string')
  const runtime = await readJson<{ cwd: string }>(join(directory, 'runtime.json'))
  expect(runtime.cwd).not.toBe(directory)
  expect(runtime).toMatchObject({
    pwd: runtime.cwd, configDir: runtime.cwd, project: '1',
    args: ['run', '--standalone', '--agent', 'resumingo', '--format', 'json', '--archived', '--model', 'provider/model#variant'],
    config: { agents: { resumingo: { mode: 'primary', permissions: [{ action: '*', resource: '*', effect: 'deny' }] } } }
  })
  await expect(readdir(runtime.cwd)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('rejects an OpenCode CLI that cannot start a private server', async () => {
  const adapter = await fakeAdapter('opencode', '  --agent <name>\n  --format <choice>', 'process.exit(9)')
  await expect(adapter.run('Review the resume.', 'review', { cwd: directory }))
    .rejects.toMatchObject({ kind: 'spawn', message: expect.stringContaining('--standalone') })
})

async function serviceWithMocks(available: readonly AdapterName[], configure?: (settings: ModelSettings) => void) {
  await Promise.all(available.map(async (name) => {
    const script = pathToFileURL(join(dirname(packageDir), 'mock', name + '-mock.mjs'))
    await writeFile(join(directory, name + '-mock.mjs'), 'import ' + JSON.stringify(script.href))
  }))
  const settings = await loadDefaultSettings(packageDir)
  configure?.(settings)
  return createModelService({ workspace: new Workspace(directory, packageDir), packageDir, settings, env: mockEnv, mockDir: directory })
}

it.each<{
  available: AdapterName[]; draft: AdapterName; review: AdapterName
}>([
  { available: ['claude', 'codex', 'opencode'], draft: 'claude', review: 'codex' },
  { available: ['claude', 'codex'], draft: 'claude', review: 'codex' },
  { available: ['claude', 'opencode'], draft: 'claude', review: 'opencode' },
  { available: ['codex', 'opencode'], draft: 'codex', review: 'opencode' },
  { available: ['claude'], draft: 'claude', review: 'claude' },
  { available: ['codex'], draft: 'codex', review: 'codex' },
  { available: ['opencode'], draft: 'opencode', review: 'opencode' }
])('automatically routes draft to $draft and review to $review when $available are available', async ({ available, draft, review }) => {
  const service = await serviceWithMocks(available)
  const options = { cwd: directory }
  expect((await service.adapterFor('drafter').run('Here is my current resume', 'rewrite', options)).adapter).toBe(draft)
  expect((await service.adapterFor('reviewer').run('Read the latest version of my resume\nRound: 2', 'rewrite', options)).adapter).toBe(review)
  expect(service.adapterFor('page_fit_verifier').name).toBe(review)
  expect(service.adapterFor('assistant').name).toBe(draft)
})

it('reports the absence of all model CLIs clearly', async () => {
  const service = await serviceWithMocks([])
  await expect(service.adapterFor('drafter').run('Draft.', 'resume_body', { cwd: directory }))
    .rejects.toMatchObject({ kind: 'spawn', message: expect.stringContaining('No model CLI is available') })
})

it('logs a fallback when the configured CLI is missing at startup', async () => {
  const service = await serviceWithMocks(['codex'], (settings) => { settings.roles.job_extractor = 'claude' })
  const onLog = vi.fn()
  const result = await service.adapterFor('job_extractor').run('You are a recruiting analyst', 'job_description', { cwd: directory, onLog })
  expect(result.adapter).toBe('codex')
  expect(onLog).toHaveBeenCalledWith('Model CLI claude is unavailable. Using codex for job extractor.', 'status')
})

it('tries the next available CLI if the selected executable disappears after startup', async () => {
  const missing = Object.assign(new Error('Executable disappeared.'), { code: 'ENOENT', syscall: 'spawn codex' })
  const call = vi.spyOn(CodexAdapter.prototype, 'run').mockRejectedValueOnce(new ModelCallError(missing.message, 'spawn', undefined, { cause: missing }))
  try {
    const service = await serviceWithMocks(['codex', 'opencode'], (settings) => { settings.roles.job_extractor = 'codex' })
    const onLog = vi.fn()
    const result = await service.adapterFor('job_extractor').run('You are a recruiting analyst', 'job_description', { cwd: directory, onLog })
    expect(call).toHaveBeenCalledOnce()
    expect(result.adapter).toBe('opencode')
    expect(onLog).toHaveBeenCalledWith('Model CLI codex is unavailable. Using opencode for job extractor.', 'status')
  } finally { call.mockRestore() }
})

it.each([false, true])('uses fenced JSON on older Claude versions and retries with the Ajv errors (JSON envelope %s)', async (envelope) => {
  const invalidReview = '```json\n{"verdict":42}\n```'
  const help = envelope ? '  -p, --print\n  --output-format <FORMAT>' : '  -p, --print'
  const adapter = await fakeAdapter('claude', help, `
    if (process.argv.slice(2).join(' ') !== ${JSON.stringify(envelope ? '-p --output-format json' : '-p')}) process.exit(1)
    if (!input.includes('exactly one fenced')) process.exit(2)
    const result = input.includes('data/verdict must be string') ? ${JSON.stringify(fencedReview)} : ${JSON.stringify(invalidReview)}
    console.log(${envelope ? 'JSON.stringify({ result, session_id: "sample-id" })' : 'result'})
  `)
  const result = await adapter.run('Review the resume.', 'review', { cwd: directory })
  expect(result.json).toEqual(review)
  expect(result.promptText).toContain('data/verdict must be string')
  expect(result.sessionId).toBe(envelope ? 'sample-id' : undefined)
})

it.each([
  ['assistant_turn', { message: 'Review the changes.', needs_clarification: [] }],
  ['fact_proposals', { summary: 'Review the changes.', questions: [] }]
] as const)('passes malformed %s proposal entries to the store for individual rejection', async (schema, envelope) => {
  const expected = { ...envelope, proposals: [{ id: 'invalid proposal' }] }
  const response = '```json\n' + JSON.stringify(expected) + '\n```'
  const adapter = await fakeAdapter('claude', '  -p, --print', 'console.log(' + JSON.stringify(response) + ')')
  const result = await adapter.run('Return the proposal list.', schema, { cwd: directory })
  expect(result.json).toEqual(expected)
})

it('reports invalid output when both attempts fail and retains the final raw response', async () => {
  const adapter = await fakeAdapter('claude', '  -p, --print', `
    console.log(input.includes('previous response failed') ? 'bad retry response' : 'bad first response')
  `)
  await expect(adapter.run('Review the resume.', 'review', { cwd: directory, logDir: directory }))
    .rejects.toMatchObject({ name: 'ModelCallError', kind: 'invalid_output', raw: 'bad retry response\n' })
  expect(await readFile(join(directory, 'review.raw.txt'), 'utf8')).toBe('bad retry response\n')
})

it('reads the Codex output file and streams stderr as complete lines', async () => {
  const adapter = await fakeAdapter('codex', '  -o, --output-last-message <FILE>\n  --output-schema <FILE>', `
    const { writeFile } = await import('node:fs/promises')
    const output = process.argv[process.argv.indexOf('-o') + 1]
    await writeFile(output, ${JSON.stringify(JSON.stringify(review))})
    console.log('This is not the final message.')
    process.stderr.write('session id: sample-id\\r\\nPart')
    process.stderr.write('ial line\\nLast line')
  `)
  const onLog = vi.fn()
  const result = await adapter.run('Review the resume.', 'review', { cwd: directory, onLog })
  expect(result).toMatchObject({ json: review, raw: JSON.stringify(review), sessionId: 'sample-id' })
  expect(onLog.mock.calls).toEqual([
    ['session id: sample-id', 'stderr'], ['Partial line', 'stderr'], ['Last line', 'stderr']
  ])
})

it('reports timeouts and CLI exits with distinct error kinds', async () => {
  const adapter = await fakeAdapter('codex', '  -s, --sandbox <MODE>', `
    if (input.startsWith('Exit')) {
      console.error('CLI error')
      process.exit(7)
    }
    setInterval(() => {}, 1_000)
  `)
  await adapter.capabilities()
  await expect(adapter.run('Exit.', 'review', { cwd: directory })).rejects.toMatchObject({ kind: 'exit', message: expect.stringContaining('CLI error') })
  const started = performance.now()
  await expect(adapter.run('Wait.', 'review', { cwd: directory, timeoutMs: 120 })).rejects.toMatchObject({ kind: 'timeout' })
  expect(performance.now() - started).toBeLessThan(2_000)
})

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

it.each(['claude', 'codex', 'opencode'] as const)('cancels the entire %s process tree within two seconds', async (name) => {
  const readyPath = join(directory, 'pids.json')
  const adapter = await fakeAdapter(name, name === 'opencode' ? openCodeHelp : '  -p, --print\n  -s, --sandbox <MODE>', `
    const { spawn } = await import('node:child_process')
    const { writeFileSync } = await import('node:fs')
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    child.on('spawn', () => writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify([process.pid, child.pid])))
    setInterval(() => {}, 1_000)
  `)
  const controller = new AbortController()
  const result = adapter.run('Wait.', 'review', { cwd: directory, signal: controller.signal, timeoutMs: 4_000 })
    .catch((error: unknown) => error)
  let pids: number[] = []
  try {
    await vi.waitFor(async () => { pids = await readJson<number[]>(readyPath) }, { timeout: 2_000 })
    expect(pids).toHaveLength(2)
    expect(pids.every(processExists)).toBe(true)
    const started = performance.now()
    controller.abort()
    const error = await result
    expect(error).toBeInstanceOf(ModelCallError)
    expect(error).toMatchObject({ kind: 'cancelled' })
    while (pids.some(processExists) && performance.now() - started < 2_000) await delay(15)
    expect(pids.map(processExists)).toEqual([false, false])
    expect(performance.now() - started).toBeLessThan(2_000)
  } finally {
    controller.abort()
    await result
    for (const pid of pids.filter(processExists)) process.kill(pid, 'SIGKILL')
  }
})

it('detects capability flags from the mocks and from installed CLI help', async () => {
  const settings = await loadDefaultSettings(packageDir)
  const mockOptions = { packageDir, settings, env: mockEnv }
  expect(await new ClaudeAdapter(mockOptions).capabilities()).toMatchObject({
    executable: process.execPath,
    flags: { '-p': true, '--json-schema': true, '--strict-mcp-config': true, '--no-session-persistence': true }
  })
  expect(await new CodexAdapter(mockOptions).capabilities()).toMatchObject({
    executable: process.execPath,
    flags: { '-s': true, '-o': true, '--output-schema': true, '--ignore-user-config': true }
  })
  expect(await new OpencodeAdapter(mockOptions).capabilities()).toMatchObject({
    executable: process.execPath, flags: { '--standalone': true, '--agent': true, '--format': true, '--archived': true, '--model': true }
  })

  const realOptions = { packageDir, settings, env: { RESUME_TAILOR_MOCK: '0' } }
  if (await resolveClaudeExecutable(settings.paths.claude)) {
    expect(await new ClaudeAdapter(realOptions).capabilities()).toMatchObject({ flags: { '--print': true, '--tools': true } })
  }
  if (await findExecutable(process.platform === 'win32' ? 'codex.exe' : 'codex')) {
    expect(await new CodexAdapter(realOptions).capabilities()).toMatchObject({ flags: { '--sandbox': true, '--output-last-message': true } })
  }
  if (await resolveOpencodeExecutable(settings.paths.opencode)) {
    expect(await new OpencodeAdapter(realOptions).capabilities()).toMatchObject({
      flags: { '--standalone': true, '--agent': true, '--format': true }
    })
  }
}, 20_000)

it('drops Claude schema descriptions when the schema would exceed the Windows argument budget', async () => {
  const definitions = join(directory, 'schema-package', 'schemas')
  await mkdir(definitions, { recursive: true })
  const schema = await readJson<{ properties: { summary: { description?: string } } }>(join(packageDir, 'schemas', 'review.schema.json'))
  schema.properties.summary.description = 'x'.repeat(30_500)
  await writeFile(join(definitions, 'review.schema.json'), JSON.stringify(schema))
  const adapter = await fakeAdapter('claude', '  -p, --print\n  --output-format <FORMAT>\n  --json-schema <SCHEMA>', `
    const schema = JSON.parse(process.argv[process.argv.indexOf('--json-schema') + 1])
    if (schema.properties.summary.description || !schema.properties.summary) process.exit(1)
    console.log(JSON.stringify({ structured_output: ${JSON.stringify(review)} }))
  `, dirname(definitions))
  expect((await adapter.run('Review the resume.', 'review', { cwd: directory })).json).toEqual(review)
})
