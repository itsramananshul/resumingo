import { once } from 'node:events'
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { startWebServer } from '../src/server'
import { requestIdBytes, socketPath, speechHeaderBytes, uploadPath, type ServerMessage } from '../src/server/protocol'
import type { AppEvent, IpcArgs, IpcChannel, IpcResponse } from '../src/shared/ipc'
import type { RunState } from '../src/shared/run'
import type { ProposalRecord } from '../src/shared/types'
import { latexAvailable, packageDir, templatePath } from './fixtures'

let directory: string
let server: Awaited<ReturnType<typeof startWebServer>>
let token: string
let endpoint: URL
let client: WebSocket | undefined

beforeEach(async () => {
  vi.stubEnv('RT_MOCK_SCENARIO', 'normal')
  vi.stubEnv('RT_MOCK_DELAY_MS', '0')
  vi.stubEnv('GIT_AUTHOR_NAME', 'Jordan Lee')
  vi.stubEnv('GIT_COMMITTER_NAME', 'Jordan Lee')
  vi.stubEnv('GIT_AUTHOR_EMAIL', 'jordan.lee@example.com')
  vi.stubEnv('GIT_COMMITTER_EMAIL', 'jordan.lee@example.com')
  directory = await mkdtemp(join(tmpdir(), 'rt-web-'))
  const rendererDir = join(directory, 'renderer')
  await mkdir(rendererDir)
  await writeFile(join(rendererDir, 'index.html'), '<title>Resumingo</title>')
  await launchServer()
})

async function launchServer() {
  server = await startWebServer({ appRoot: dirname(packageDir), rendererDir: join(directory, 'renderer'), mock: true,
    workspace: join(directory, 'workspace'), userData: join(directory, 'user-data') })
  token = new URL(server.url).searchParams.get('token')!
  endpoint = new URL(socketPath, server.origin)
  endpoint.protocol = 'ws:'
  endpoint.searchParams.set('token', token)
}

afterEach(async () => {
  client?.terminate()
  client = undefined
  try { await server?.close() } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 4 })
    vi.unstubAllEnvs()
  }
})

function upload(name: string, body: BodyInit, headers: Record<string, string> = { Authorization: 'Bearer ' + token }) {
  const url = new URL(uploadPath, server.origin)
  url.searchParams.set('name', name)
  return fetch(url, { method: 'POST', headers, body })
}

async function handshakeStatus(url: URL, origin: string): Promise<number | undefined> {
  const socket = new WebSocket(url, { origin })
  return new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.once('open', () => { socket.close(); reject(new Error('The upgrade unexpectedly succeeded.')) })
    socket.once('unexpected-response', (_request, response) => {
      response.resume()
      resolve(response.statusCode)
      socket.terminate()
    })
  })
}

async function connect({ accept = true } = {}) {
  const socket = client = new WebSocket(endpoint, { origin: server.origin })
  let id = 0
  const events: AppEvent[] = []
  socket.on('message', (data, binary) => {
    if (binary) return
    const message = JSON.parse(data.toString()) as ServerMessage
    if (message.type === 'event') events.push(message.event)
  })
  await once(socket, 'open')
  socket.send(JSON.stringify({ type: 'subscribe' }))

  function response(requestId: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(() => reject(new Error('Socket request timed out.'))), 45_000)
      function finish(settle: () => void) {
        clearTimeout(timer)
        socket.off('message', receive)
        settle()
      }
      function receive(data: Buffer, binary: boolean): void {
        if (binary) {
          if (data.readUInt32BE(0) === requestId) finish(() => resolve(new Uint8Array(data.subarray(requestIdBytes))))
          return
        }
        const message = JSON.parse(data.toString()) as ServerMessage
        if (message.type === 'event' || message.id !== requestId) return
        finish(() => message.type === 'error' ? reject(new Error(message.message)) : resolve(message.result))
      }
      socket.on('message', receive)
    })
  }

  const rpc = {
    events,
    async invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>> {
      const requestId = ++id
      const result = response(requestId)
      socket.send(JSON.stringify({ type: 'invoke', id: requestId, channel, request: args[0] }))
      return await result as IpcResponse<C>
    },
    async sendAudio(sessionId: string, sample: number): Promise<void> {
      const requestId = ++id
      const data = Buffer.alloc(speechHeaderBytes + 4)
      data.writeUInt32BE(requestId)
      data.write(sessionId, requestIdBytes, 'ascii')
      data.writeFloatLE(sample, speechHeaderBytes)
      const result = response(requestId)
      socket.send(data)
      await result
    }
  }
  if (accept) {
    const legal = await rpc.invoke('app:legal')
    if (!legal.accepted) await rpc.invoke('app:acceptLegal', { version: legal.version, agreed: true })
  }
  return rpc
}

it('gates web invokes and uploads until acceptance and remembers acceptance on restart', async () => {
  const rpc = await connect({ accept: false })
  const legal = await rpc.invoke('app:legal')
  expect(legal).toMatchObject({ accepted: false, privacyMarkdown: expect.stringContaining('Privacy Policy'),
    termsMarkdown: expect.stringContaining('Terms of Use') })
  await rpc.invoke('app:quitLegal')
  expect((await rpc.invoke('app:legal')).accepted).toBe(false)
  await expect(rpc.invoke('workspace:get')).rejects.toThrow('Accept the Privacy Policy and Terms')
  await expect(rpc.invoke('runs:create', { jobDescription: 'A fictional job' })).rejects.toThrow('Accept the Privacy Policy and Terms')
  await expect(rpc.invoke('resumes:upload', { filePath: 'sample.tex' })).rejects.toThrow('Accept the Privacy Policy and Terms')
  await expect(rpc.sendAudio('00000000-0000-0000-0000-000000000000', 0.25)).rejects.toThrow('Accept the Privacy Policy and Terms')
  const blocked = await upload('sample.tex', 'Approved example')
  expect(blocked.status).toBe(403)
  expect(await blocked.json()).toMatchObject({ error: expect.stringContaining('Accept the Privacy Policy and Terms') })
  await expect(readFile(join(directory, 'workspace', 'settings.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  await rpc.invoke('app:acceptLegal', { version: legal.version, agreed: true })
  expect((await rpc.invoke('app:legal')).accepted).toBe(true)
  expect((await rpc.invoke('workspace:get')).name).toBe('workspace')
  expect((await upload('sample.tex', 'Approved example')).status).toBe(201)

  await server.close()
  await launchServer()
  const restarted = await connect({ accept: false })
  expect(await restarted.invoke('app:legal')).toMatchObject({ version: legal.version, accepted: true })
  expect((await restarted.invoke('workspace:get')).name).toBe('workspace')
})

it('serves app:about over the shared web transport', async () => {
  const { invoke } = await connect({ accept: false })
  const root = dirname(packageDir)
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const about = await invoke('app:about')
  expect(about).toMatchObject({
    name: 'Resumingo',
    version: manifest.version,
    licenseText: await readFile(join(root, 'LICENSE'), 'utf8'),
    commercialMarkdown: await readFile(join(root, 'COMMERCIAL.md'), 'utf8')
  })
  expect(about.thirdParty.map(({ name }) => name).sort()).toEqual([...Object.keys(manifest.dependencies), 'whisper.cpp'].sort())
  expect(about.thirdParty).toEqual(expect.arrayContaining([
    { name: 'monaco-editor', version: manifest.dependencies['monaco-editor'], license: 'MIT' },
    { name: 'pdfjs-dist', version: manifest.dependencies['pdfjs-dist'], license: 'Apache-2.0' },
    { name: 'whisper.cpp', version: '1.9.6', license: 'MIT' }
  ]))
})

it.skipIf(!await latexAvailable('Web templates'))('lists, previews and saves templates over the web transport', async () => {
  const { invoke, events } = await connect()
  const catalog = await invoke('template:list')
  expect(catalog.presets.map(({ id }) => id)).toEqual(['classic', 'modern', 'compact'])
  expect(catalog.presets.every(({ thumbnail }) => thumbnail.startsWith('data:image/png;base64,'))).toBe(true)
  await invoke('seed:propose', undefined)
  const draft = await invoke('template:generate', { choice: 'compact', requestId: 'web-template' })
  expect(events).toContainEqual({ type: 'template:progress',
    payload: { requestId: 'web-template', message: 'Template ready to preview.' } })
  const preview = await invoke('template:preview', { id: draft.id, options: { footer_text: 'Portfolio on request' } })
  expect(preview.pageCount).toBe(1)
  const bytes = await invoke('pdf:read', { path: preview.pdfPath })
  expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-')
  const saved = await invoke('template:save', { id: draft.id, revision: preview.revision })
  expect(saved.sha).toBeTruthy()
  expect((await invoke('settings:get')).template).toMatchObject({ choice: 'compact', footer_text: 'Portfolio on request' })
}, 30_000)

it('refreshes stale proposals and dismisses matches over the shared web transport', async () => {
  const { invoke, events } = await connect()
  await invoke('edit:manual', { target: 'identity.name', after: 'Current Fixture' })
  const workspace = await invoke('workspace:get')
  const date = new Date().toISOString()
  const base: ProposalRecord = {
    id: 'fixture-name', action: 'update_identity', target: 'identity.name', before: '', after: 'New Fixture',
    fact: null, summary: 'Review name', reason: 'Fixture source.', confidence: 'high', questions: [],
    origin: { type: 'chat', ref: 'fixture' }, status: 'pending', createdAt: date, updatedAt: date
  }
  const match = { ...base, id: 'fixture-match', after: 'Current Fixture' }
  await appendFile(join(workspace.path, 'proposals', 'history.jsonl'), [base, match].map((record) => JSON.stringify(record) + '\n').join(''))
  expect(await invoke('proposals:validate', { id: base.id })).toMatchObject({ stale: true, current: 'Current Fixture' })
  expect(await invoke('proposals:refresh', {})).toMatchObject([
    { status: 'pending', before: 'Current Fixture', after: 'New Fixture' },
    { status: 'already_applied', before: 'Current Fixture' }
  ])
  expect((await invoke('profile:get')).identity.name).toBe('Current Fixture')
  await invoke('proposals:dismiss', { id: match.id })
  expect(events).toContainEqual({ type: 'proposals:changed', payload: { pendingCount: 1 } })
  expect((await invoke('proposals:approve', { ids: [base.id] })).applied).toHaveLength(1)
  expect((await invoke('profile:get')).identity.name).toBe('New Fixture')
})

it('requires the token on uploads and the socket and restricts requests to the app origin', async () => {
  const noToken = new URL(endpoint)
  noToken.search = ''
  expect(await handshakeStatus(noToken, server.origin)).toBe(401)
  expect(await handshakeStatus(endpoint, 'https://other.example')).toBe(403)
  expect(await handshakeStatus(endpoint, 'http://127.0.0.1:1')).toBe(403)
  expect((await upload('resume.tex', 'example', {})).status).toBe(401)
  expect((await upload('resume.tex', 'example', { Authorization: 'Bearer ' + token, Origin: 'https://other.example' })).status).toBe(403)
  const page = await fetch(server.origin)
  expect(await page.text()).toContain('Resumingo')
  expect(page.headers.get('Content-Security-Policy')).toContain("connect-src 'self' " + endpoint.origin)
  expect(page.headers.get('Referrer-Policy')).toBe('no-referrer')
})

it('invokes Doctor in mock mode, publishes events, and transfers typed binary data', async () => {
  const rpc = await connect()
  const [workspace, doctor] = await Promise.all([rpc.invoke('workspace:get'), rpc.invoke('doctor:run')])
  expect(workspace).toMatchObject({ name: 'workspace', gitReady: true })
  expect(doctor.checks).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'claude', ok: true, detail: expect.stringContaining('mock') }),
    expect.objectContaining({ id: 'codex', ok: true, detail: expect.stringContaining('mock') })
  ]))
  expect(rpc.events).toContainEqual({ type: 'doctor:check', payload: doctor.checks[0] })
  const pdfPath = join(workspace.path, 'sample.pdf')
  const source = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 128, 255])])
  await writeFile(pdfPath, source)
  const bytes = await rpc.invoke('pdf:read', { path: pdfPath })
  expect(Buffer.from(bytes)).toEqual(source)
  await expect(rpc.sendAudio('00000000-0000-0000-0000-000000000000', 0.25)).rejects.toThrow('The speech session is not recording.')
}, 60_000)

it('stores a file in the current workspace and rejects traversal names', async () => {
  await connect()
  for (const name of ['../outside.tex', '..\\outside.tex', 'folder/resume.tex', 'C:\\resume.tex', 'resume.tex:stream', 'NUL.tex']) {
    expect((await upload(name, 'example')).status).toBe(400)
  }
  const response = await upload('example.tex', 'approved sample')
  expect(response.status).toBe(201)
  const { path } = await response.json() as { path: string }
  const root = await realpath(join(directory, 'workspace'))
  expect(relative(root, path).split(sep)).toEqual(['uploads', expect.stringMatching(/^\.resumingo-web-/), 'example.tex'])
  expect(await readFile(path, 'utf8')).toBe('approved sample')
})

it('reports missing LaTeX in Doctor and in the mock run', async () => {
  const settings = { paths: { latexmk: join(directory, 'missing-latexmk'), pdflatex: join(directory, 'missing-pdflatex') } }
  const rpc = await connect()
  const workspace = await rpc.invoke('workspace:get')
  await writeFile(join(workspace.path, 'settings.json'), JSON.stringify(settings))
  const hint = process.platform === 'darwin' ? 'BasicTeX' : process.platform === 'linux' ? 'TeX Live' : 'MiKTeX'
  const doctor = await rpc.invoke('doctor:run')
  expect(doctor.checks.find(({ id }) => id === 'latexmk')).toMatchObject({
    ok: false, fixHint: expect.stringContaining(hint)
  })
  const approval = await rpc.invoke('seed:propose', undefined)
  expect(approval.applied.length).toBeGreaterThan(0)
  expect(await rpc.invoke('proposals:pending')).toEqual([])
  const posting = await readFile(join(packageDir, '..', 'mock', 'fixtures', 'tql_job_description.txt'), 'utf8')
  const { id } = await rpc.invoke('runs:create', { jobDescription: posting })
  const run = await vi.waitFor(async () => {
    const state = await rpc.invoke('runs:get', { id })
    expect(state.status).toBe('failed')
    return state
  }, { timeout: 8_000 })
  expect(run.steps.extract.status).toBe('done')
  expect(run.error).toContain('latexmk executable was not found.')
  expect(run.error).toContain(hint)
}, 20_000)

it.skipIf(!await latexAvailable('Web tailoring'))('completes a mock tailoring run through the web transport', async () => {
  const rpc = await connect()
  const approval = await rpc.invoke('seed:propose', undefined)
  expect(approval.applied.length).toBeGreaterThan(0)
  expect(await rpc.invoke('proposals:pending')).toEqual([])
  const baseline = await readFile(templatePath('resume_baseline_full.tex'), 'utf8')
  const uploaded = await upload('baseline.tex', baseline)
  expect(uploaded.status).toBe(201)
  const { path } = await uploaded.json() as { path: string }
  const resume = await rpc.invoke('resumes:upload', { filePath: path, name: 'Base' })
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  const selection = await rpc.invoke('resumes:setBase', { id: resume.meta.id, version: resume.version.id })
  expect(selection.baseCheck?.onePage).toBe(true)

  const posting = await readFile(join(packageDir, '..', 'mock', 'fixtures', 'tql_job_description.txt'), 'utf8')
  const { id } = await rpc.invoke('runs:create', { jobDescription: posting })
  const waitFor = (status: RunState['status']) => vi.waitFor(async () => {
    const run = await rpc.invoke('runs:get', { id })
    expect(run.error).toBeUndefined()
    expect(run.status).toBe(status)
    return run
  }, { timeout: 45_000, interval: 150 })
  await waitFor('analyzed')
  await expect(rpc.invoke('runs:finish', { id })).rejects.toThrow('not in a rewrite round')
  await rpc.invoke('runs:answerGaps', { id, keywords: [] })
  await rpc.invoke('runs:tailor', { id })
  const completed = await waitFor('completed')
  expect(completed.pages).toBe(1)
  expect(completed.files).toContain('resume_ats_safe.pdf')
  expect(rpc.events).toContainEqual({ type: 'run:status', payload: { runId: id, status: 'completed' } })
}, 100_000)
