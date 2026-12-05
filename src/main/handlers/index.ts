import type { Handlers, NativeFiles } from './types'
import type { MainServices } from '../services'
import { readAbout } from './about'
import { chatHandlers } from './chat'
import { doctorHandlers } from './doctor'
import { fileHandlers } from './files'
import { noteHandlers } from './notes'
import { proposalHandlers } from './proposals'
import { resumeHandlers } from './resumes'
import { runHandlers } from './runs'
import { speechHandlers } from './speech'
import { workspaceHandlers } from './workspace'

export function createHandlers(services: MainServices, native: NativeFiles, appRoot: string,
  licenseRoot = appRoot, microphoneStatus?: () => string): Handlers {
  const speech = speechHandlers(services)
  return {
    'app:about': () => readAbout(appRoot, licenseRoot),
    ...workspaceHandlers(services), ...fileHandlers(services, native), ...doctorHandlers(services, speech, microphoneStatus),
    ...proposalHandlers(services), ...resumeHandlers(services), ...noteHandlers(services), ...chatHandlers(services),
    ...runHandlers(services), ...speech
  }
}
