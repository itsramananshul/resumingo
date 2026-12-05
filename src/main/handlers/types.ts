import type { IpcChannel, IpcContract } from '../../shared/ipc'

export type Handlers = {
  [C in IpcChannel]: (request: IpcContract[C]['request']) =>
    IpcContract[C]['response'] | Promise<IpcContract[C]['response']>
}

export type NativeFiles = Pick<Handlers, 'dialog:openFile' | 'dialog:saveFile' | 'shell:openPath'>
