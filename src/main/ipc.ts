import { ipcMain, type BrowserWindow } from 'electron'
import { appEventChannel, type AppEvent, type IpcChannel, type IpcContract } from '../shared/ipc'
import type { Handlers } from './handlers/types'
import { isAppSender } from './security'

export function installIpc(
  handlers: Handlers,
  getWindow: () => BrowserWindow | null,
  entry: URL
): void {
  function register<C extends IpcChannel>(channel: C, handler: Handlers[C]): void {
    ipcMain.handle(channel, (event, request: IpcContract[C]['request']) => {
      if (!isAppSender(event, getWindow(), entry)) throw new Error('IPC sender is outside the app window.')
      return handler(request)
    })
  }

  for (const channel of Object.keys(handlers) as IpcChannel[]) register(channel, handlers[channel])
}

export function sendAppEvent(window: BrowserWindow | null, event: AppEvent): void {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send(appEventChannel, event)
  }
}
