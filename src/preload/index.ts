import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { appEventChannel, type AppApi, type AppEvent } from '../shared/ipc'

const api: AppApi = {
  getPathForFile: (file) => webUtils.getPathForFile(file),
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, message: AppEvent): void => listener(message)
    ipcRenderer.on(appEventChannel, handler)
    return () => ipcRenderer.removeListener(appEventChannel, handler)
  }
}

contextBridge.exposeInMainWorld('api', api)
