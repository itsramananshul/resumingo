import type { Handlers, NativeFiles } from './types'
import type { MainServices } from '../services'
import type { IpcContract } from '../../shared/ipc'
import { readAbout } from './about'
import { chatHandlers } from './chat'
import { doctorHandlers } from './doctor'
import { fileHandlers } from './files'
import { legalAcceptanceRequired, type LegalGate } from './legal'
import { noteHandlers } from './notes'
import { proposalHandlers } from './proposals'
import { resumeHandlers } from './resumes'
import { runHandlers } from './runs'
import { speechHandlers } from './speech'
import { workspaceHandlers } from './workspace'

type PublicChannel = 'app:about' | 'app:legal' | 'app:acceptLegal' | 'app:quitLegal'

export function createHandlers(services: MainServices, native: NativeFiles, appRoot: string, legal: LegalGate,
  { licenseRoot = appRoot, microphoneStatus, quit, openWorkspace }: {
    licenseRoot?: string; microphoneStatus?: () => string; quit?: () => void; openWorkspace?: () => Promise<void>
  } = {}): Handlers {
  const speech = speechHandlers(services)
  const workspace: Omit<Handlers, PublicChannel> = {
    ...workspaceHandlers(services), ...fileHandlers(services, native), ...doctorHandlers(services, speech, microphoneStatus),
    ...proposalHandlers(services), ...resumeHandlers(services), ...noteHandlers(services), ...chatHandlers(services),
    ...runHandlers(services), ...speech
  }
  for (const channel of Object.keys(workspace) as Array<keyof typeof workspace>) guard(channel, workspace[channel])

  function guard<C extends keyof typeof workspace>(channel: C, handler: Handlers[C]): void {
    workspace[channel] = (async (request: IpcContract[C]['request']) => {
      if (!legal.isAccepted()) throw new Error(legalAcceptanceRequired)
      await openWorkspace?.()
      return handler(request)
    }) as Handlers[C]
  }

  return {
    'app:about': () => readAbout(appRoot, licenseRoot),
    'app:legal': () => ({ ...legal.documents, accepted: legal.isAccepted() }),
    'app:acceptLegal': legal.accept,
    'app:quitLegal': () => { if (!legal.isAccepted()) quit?.() },
    ...workspace
  }
}
