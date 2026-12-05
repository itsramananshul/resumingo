import type { AppEvent, IpcChannel } from '../shared/ipc'

export const socketPath = '/api/socket'
export const uploadPath = '/api/upload'
export const requestIdBytes = 4
export const sessionIdBytes = 36
export const speechHeaderBytes = requestIdBytes + sessionIdBytes

export type ClientMessage =
  | { type: 'invoke'; id: number; channel: IpcChannel; request?: unknown }
  | { type: 'subscribe' | 'unsubscribe' }

export type ServerMessage =
  | { type: 'result'; id: number; result?: unknown }
  | { type: 'error'; id: number; message: string }
  | { type: 'event'; event: AppEvent }
