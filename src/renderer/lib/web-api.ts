import { requestIdBytes, socketPath, speechHeaderBytes, uploadPath, type ClientMessage, type ServerMessage } from '../../server/protocol'
import type { AppApi, AppEvent, IpcArgs, IpcChannel, IpcContract, IpcResponse } from '../../shared/ipc'

const tokenKey = 'resumingo-session'
const disconnected = 'Could not connect to Resumingo. Open the link printed by the running web server.'

function readToken(): string | null {
  const url = new URL(window.location.href)
  const token = url.searchParams.get('token')
  if (token === null) return window.sessionStorage.getItem(tokenKey)
  url.searchParams.delete('token')
  window.history.replaceState(window.history.state, '', url)
  window.sessionStorage.setItem(tokenKey, token)
  return token
}

function pickFile(filters: IpcContract['dialog:openFile']['request']['filters']): Promise<File | null> {
  const input = document.createElement('input')
  input.type = 'file'
  input.hidden = true
  input.accept = (filters ?? []).flatMap(({ extensions }) => extensions.map((ext) => '.' + ext)).join(',')
  document.body.append(input)
  return new Promise((resolve, reject) => {
    const finish = (file: File | null) => { input.remove(); resolve(file) }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => finish(null), { once: true })
    try { input.click() } catch (error) { input.remove(); reject(error) }
  })
}

function speechFrame(id: number, { sessionId, samples }: IpcContract['speech:chunk']['request']): ArrayBuffer {
  const frame = new ArrayBuffer(speechHeaderBytes + samples.byteLength)
  const view = new DataView(frame)
  view.setUint32(0, id)
  new TextEncoder().encodeInto(sessionId, new Uint8Array(frame, requestIdBytes, speechHeaderBytes - requestIdBytes))
  for (let index = 0; index < samples.length; index++) view.setFloat32(speechHeaderBytes + index * 4, samples[index], true)
  return frame
}

function createWebApi(token: string | null): AppApi & { upload(file: File): Promise<string> } {
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const listeners = new Set<(event: AppEvent) => void>()
  let connection: { socket: WebSocket; ready: Promise<WebSocket> } | undefined
  let lastId = 0

  function connect(): Promise<WebSocket> {
    if (connection) return connection.ready
    if (!token) return Promise.reject(new Error(disconnected))
    const url = new URL(socketPath, window.location.href)
    url.protocol = 'ws:'
    url.searchParams.set('token', token)
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const ready = new Promise<WebSocket>((resolve, reject) => {
      socket.addEventListener('open', () => {
        if (listeners.size) socket.send(JSON.stringify({ type: 'subscribe' }))
        resolve(socket)
      })
      socket.addEventListener('close', () => {
        connection = undefined
        const error = new Error(disconnected)
        reject(error)
        for (const request of pending.values()) request.reject(error)
        pending.clear()
      })
    })
    socket.addEventListener('message', ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (typeof data !== 'string') {
        const id = new DataView(data).getUint32(0)
        pending.get(id)?.resolve(new Uint8Array(data.slice(requestIdBytes)))
        pending.delete(id)
        return
      }
      const message = JSON.parse(data) as ServerMessage
      if (message.type === 'event') {
        for (const listener of listeners) listener(message.event)
      } else {
        const request = pending.get(message.id)
        pending.delete(message.id)
        if (message.type === 'error') request?.reject(new Error(message.message))
        else request?.resolve(message.result)
      }
    })
    connection = { socket, ready }
    return ready
  }

  async function invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>> {
    const socket = await connect()
    if (socket.readyState !== WebSocket.OPEN) throw new Error(disconnected)
    lastId = (lastId % 0xffffffff) + 1
    const id = lastId
    const message: ClientMessage = { type: 'invoke', id, channel, request: args[0] }
    const payload = channel === 'speech:chunk' ? speechFrame(id, args[0] as IpcContract['speech:chunk']['request'])
      : JSON.stringify(message)
    return new Promise<IpcResponse<C>>((resolve, reject) => {
      pending.set(id, { resolve: (value) => resolve(value as IpcResponse<C>), reject })
      try { socket.send(payload) } catch (error) { pending.delete(id); reject(error) }
    })
  }

  async function upload(file: File): Promise<string> {
    if (!token) throw new Error(disconnected)
    const url = new URL(uploadPath, window.location.href)
    url.searchParams.set('name', file.name)
    const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: file })
    const result = await response.json() as { path?: string; error?: string }
    if (!response.ok || !result.path) throw new Error(result.error ?? 'The file could not be uploaded.')
    return result.path
  }

  return {
    upload,
    getPathForFile: () => '',
    async invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>> {
      if (channel === 'dialog:openFile') {
        const options = args[0] as IpcContract['dialog:openFile']['request']
        if (!options.directory) {
          const file = await pickFile(options.filters)
          return (file ? await upload(file) : null) as IpcResponse<C>
        }
        const path = await invoke('dialog:openFile', options)
        return (window.prompt((options.title ?? 'Choose a folder') + ' (absolute path)', path ?? '')?.trim() || null) as IpcResponse<C>
      }
      if (channel === 'dialog:saveFile') {
        const options = args[0] as IpcContract['dialog:saveFile']['request']
        const path = await invoke('dialog:saveFile', options)
        return (window.prompt((options.title ?? 'Save file') + ' (absolute path)', path ?? '')?.trim() || null) as IpcResponse<C>
      }
      return invoke(channel, ...args)
    },
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        if (connection?.socket.readyState === WebSocket.OPEN) connection.socket.send(JSON.stringify({ type: 'subscribe' }))
        else void connect().catch(() => {})
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size && connection?.socket.readyState === WebSocket.OPEN) {
          connection.socket.send(JSON.stringify({ type: 'unsubscribe' }))
        }
      }
    }
  }
}

let webApi: ReturnType<typeof createWebApi> | undefined

export function installWebApi(): void {
  if (!window.api) window.api = webApi = createWebApi(readToken())
}

export function resumeFilePath(file: File): string | Promise<string> {
  return webApi ? webApi.upload(file) : window.api.getPathForFile(file)
}
