import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { createHandlers } from '../main/handlers'
import { isInside, localDocument } from '../main/handlers/files'
import { legalAcceptanceRequired, loadLegal } from '../main/handlers/legal'
import { deferServices } from '../main/services'
import type { AppEvent, IpcChannel, IpcContract } from '../shared/ipc'
import { openOnHost } from './open'
import { requestIdBytes, socketPath, speechHeaderBytes, uploadPath, type ClientMessage, type ServerMessage } from './protocol'
import { UploadError, Uploads } from './uploads'

const host = '127.0.0.1'
const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
}

export interface WebServerOptions {
  appRoot: string
  rendererDir?: string
  userData?: string
  workspace?: string
  port?: number
  mock?: boolean
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function send(socket: WebSocket, message: ServerMessage | Buffer): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(Buffer.isBuffer(message) ? message : JSON.stringify(message))
}

function parseInvoke(data: RawData, binary: boolean): ClientMessage {
  if (!binary) return JSON.parse(data.toString()) as ClientMessage
  if (!Buffer.isBuffer(data) || data.length < speechHeaderBytes || (data.length - speechHeaderBytes) % 4) {
    throw new Error('Invalid audio frame.')
  }
  const sessionId = data.toString('ascii', requestIdBytes, speechHeaderBytes)
  const samples = new Float32Array((data.length - speechHeaderBytes) / 4)
  for (let index = 0; index < samples.length; index++) samples[index] = data.readFloatLE(speechHeaderBytes + index * 4)
  return { type: 'invoke', id: data.readUInt32BE(0), channel: 'speech:chunk', request: { sessionId, samples } }
}

async function sendAsset(request: IncomingMessage, response: ServerResponse, root: string, index: string, path: string) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(response, 405, { error: 'Method not allowed.' })
  if (path === '/' || path === '/index.html') {
    response.writeHead(200, { 'Content-Type': mimeTypes['.html'] })
    return response.end(request.method === 'HEAD' ? undefined : index)
  }
  const relativePath = decodeURIComponent(path).slice(1)
  if (/[\\:\x00]/.test(relativePath)) return json(response, 404, { error: 'Asset not found.' })
  const candidate = resolve(root, relativePath)
  if (!isInside(root, candidate)) return json(response, 404, { error: 'Asset not found.' })
  const file = await realpath(candidate).catch(() => undefined)
  if (!file || !isInside(root, file)) return json(response, 404, { error: 'Asset not found.' })
  const info = await stat(file)
  if (!info.isFile()) return json(response, 404, { error: 'Asset not found.' })
  const type = extname(file).toLowerCase()
  response.writeHead(200, {
    'Content-Type': Object.hasOwn(mimeTypes, type) ? mimeTypes[type] : 'application/octet-stream',
    'Content-Length': info.size
  })
  if (request.method === 'HEAD') return response.end()
  await pipeline(createReadStream(file), response)
}

export async function startWebServer(options: WebServerOptions) {
  const { appRoot } = options
  const renderer = await realpath(options.rendererDir ?? join(appRoot, 'out', 'renderer'))
  const index = (await readFile(join(renderer, 'index.html'), 'utf8'))
    .replace(/<meta\b[^>]*\bid="resumingo-electron-csp"[^>]*>/i, '')
  const userData = options.userData ?? join(homedir(), '.resumingo')
  const legal = await loadLegal(userData, appRoot)
  const token = randomBytes(32).toString('base64url')
  const tokenBytes = Buffer.from(token)
  const authorized = (value: string | null | undefined): boolean => {
    if (!value || Buffer.byteLength(value) !== tokenBytes.length) return false
    return timingSafeEqual(Buffer.from(value), tokenBytes)
  }
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 })
  const subscribers = new Set<WebSocket>()
  const emit = (event: AppEvent): void => {
    for (const socket of subscribers) send(socket, { type: 'event', event })
  }
  const resources = join(appRoot, 'resources')
  const workspace = deferServices({
    packageDir: join(appRoot, 'package'), mockDir: join(appRoot, 'mock'), userData, mock: options.mock,
    bundledWhisper: process.platform === 'win32' ? join(resources, 'whisper', 'cpu', 'whisper-cli.exe') : undefined,
    testAudio: join(resources, 'test-audio', 'update_gpa.wav')
  }, emit, options.workspace)
  const { services } = workspace
  if (legal.isAccepted()) await workspace.open()
  const handlers = createHandlers(services, {
    'dialog:openFile': ({ directory, title }) => {
      if (!directory) return null
      const workspace = services.current.workspace.directory
      return title === 'Choose export folder' ? join(workspace, 'exports') : dirname(workspace)
    },
    'dialog:saveFile': ({ defaultPath }) => join(dirname(services.current.workspace.directory), basename(defaultPath || 'Resumingo.zip')),
    'shell:openPath': async ({ path }) => openOnHost(await localDocument(path))
  }, appRoot, legal, { openWorkspace: workspace.open })
  const uploads = new Uploads()
  const pending = new Set<Promise<unknown>>()
  let closing: Promise<void> | undefined
  let origin = ''
  let authority = ''

  function track(operation: Promise<unknown>): void {
    pending.add(operation)
    void operation.finally(() => pending.delete(operation)).catch(() => {})
  }

  async function dispatch(socket: WebSocket, data: RawData, binary: boolean): Promise<void> {
    let id: number | undefined
    try {
      const message = parseInvoke(data, binary)
      if (message.type === 'subscribe') { subscribers.add(socket); return }
      if (message.type === 'unsubscribe') { subscribers.delete(socket); return }
      if (message.type !== 'invoke' || !Number.isInteger(message.id) || message.id < 1 || message.id > 0xffffffff) {
        throw new Error('Invalid request.')
      }
      id = message.id
      const { channel, request } = message
      if (typeof channel !== 'string' || !Object.hasOwn(handlers, channel)) throw new Error('Unknown app channel.')
      if (channel === 'speech:chunk' && !binary) throw new Error('Send audio as a binary frame.')
      function invoke<C extends IpcChannel>(name: C): ReturnType<(typeof handlers)[C]> {
        return handlers[name](request as IpcContract[C]['request']) as ReturnType<(typeof handlers)[C]>
      }
      let result
      if (channel === 'resumes:upload' || channel === 'workspace:importZip') {
        // Upload-backed invocations touch the filesystem before calling their shared handler.
        if (!legal.isAccepted()) throw new Error(legalAcceptanceRequired)
        await workspace.open()
        const path = channel === 'resumes:upload' ? (request as IpcContract['resumes:upload']['request']).filePath
          : (request as IpcContract['workspace:importZip']['request']).source
        result = await uploads.use(path, services.current.workspace.directory, () => invoke(channel))
      } else {
        result = await invoke(channel)
      }
      if (result instanceof Uint8Array) {
        const header = Buffer.alloc(requestIdBytes)
        header.writeUInt32BE(id)
        send(socket, Buffer.concat([header, result]))
      } else {
        send(socket, { type: 'result', id, result })
      }
    } catch (error) {
      if (id === undefined) socket.close(1003, 'Invalid app message.')
      else send(socket, { type: 'error', id, message: messageOf(error) })
    }
  }

  sockets.on('connection', (socket) => {
    socket.on('error', () => socket.terminate())
    socket.on('close', () => subscribers.delete(socket))
    socket.on('message', (data, binary) => {
      if (!closing) track(dispatch(socket, data, binary))
    })
  })

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()')
    response.setHeader('Content-Security-Policy', [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
      "img-src 'self' data: blob:", "worker-src 'self' blob:", "media-src 'self' blob:",
      "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
      "connect-src 'self' ws://" + authority
    ].join('; '))
    try {
      if (request.headers.host !== authority || (request.headers.origin !== undefined && request.headers.origin !== origin)) {
        return json(response, 403, { error: 'Requests must originate from this local app.' })
      }
      const url = new URL(request.url ?? '/', origin)
      if (url.origin !== origin) return json(response, 403, { error: 'Requests must target this local app.' })
      if (url.pathname.startsWith('/api/')) {
        if (!authorized(request.headers.authorization?.replace(/^Bearer /, ''))) {
          return json(response, 401, { error: 'A Resumingo session token is required.' })
        }
        if (url.pathname !== uploadPath) return json(response, 404, { error: 'Endpoint not found.' })
        if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' })
        if (!legal.isAccepted()) return json(response, 403, { error: legalAcceptanceRequired })
        await workspace.open()
        const path = await uploads.save(request, services.current.workspace.directory, url.searchParams.get('name'))
        return json(response, 201, { path })
      }
      await sendAsset(request, response, renderer, index, url.pathname)
    } catch (error) {
      if (!response.headersSent && !response.destroyed) {
        json(response, error instanceof UploadError ? error.status : 500, { error: messageOf(error) })
      } else {
        response.destroy()
      }
    } finally {
      request.resume()
    }
  }

  const server = createServer((request, response) => track(handle(request, response)))
  server.on('upgrade', (request, socket, head) => {
    const url = URL.parse(request.url ?? '/', origin)
    const status = !url || request.headers.host !== authority || request.headers.origin !== origin || url.origin !== origin
      ? '403 Forbidden' : url.pathname !== socketPath ? '404 Not Found'
        : !authorized(url.searchParams.get('token')) ? '401 Unauthorized' : undefined
    if (status || closing) {
      socket.end('HTTP/1.1 ' + (status ?? '503 Service Unavailable') + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, () => {
      const address = server.address()
      if (!address || typeof address === 'string') return reject(new Error('Could not start the local server.'))
      authority = host + ':' + address.port
      origin = 'http://' + authority
      server.off('error', reject)
      resolve()
    })
  })
  return {
    origin,
    url: origin + '/?token=' + token,
    close(): Promise<void> {
      closing ??= (async () => {
        workspace.current?.lifetime.abort()
        for (const socket of sockets.clients) socket.terminate()
        sockets.close()
        const stopped = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
        server.closeAllConnections()
        await workspace.current?.runs.quiesce()
        await Promise.allSettled(pending)
        workspace.current?.lifetime.abort()
        await workspace.current?.runs.quiesce()
        await uploads.close()
        await stopped
      })()
      return closing
    }
  }
}
