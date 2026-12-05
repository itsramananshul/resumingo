import { runDoctor } from '../../core/doctor'
import type { ModelSettings } from '../../core/models'
import type { DoctorCheck } from '../../shared/types'
import type { Handlers } from './types'
import type { MainServices } from '../services'

export function doctorHandlers(services: MainServices, speech: Pick<Handlers, 'speech:status' | 'speech:test'>,
  microphoneStatus?: () => string): Pick<Handlers, 'doctor:run'> {
  return {
    'doctor:run': () => {
      const current = services.current
      current.doctor ??= (async () => {
        const onCheck = (payload: DoctorCheck) => {
          if (!current.lifetime.signal.aborted) services.emit({ type: 'doctor:check', payload })
        }
        const [settings, speechStatus] = await Promise.all([
          current.workspace.read('settings.json') as Promise<ModelSettings>, speech['speech:status'](undefined)
        ])
        const installed = speechStatus.models.filter(({ installed }) => installed).map(({ name }) => name)
        const [report, test] = await Promise.all([runDoctor({ settings, packageDir: services.paths.packageDir, modelsDir: current.modelsDir,
          bundledWhisper: services.paths.bundledWhisper, gitError: current.info.gitError, onCheck,
          mockDir: services.paths.mock || settings.mock_mode || process.env.RESUME_TAILOR_MOCK === '1' ? services.paths.mockDir : undefined,
          speechModel: { ok: installed.length > 0, detail: installed.length ? installed.join(', ') : 'No local speech model is installed.' }
        }), speech['speech:test'](undefined)])
        const speechCheck: DoctorCheck = { id: 'whisper_test', label: 'Speech transcription', ok: test.ok,
          detail: test.ok ? test.text : test.error ?? 'Speech test failed.', fixHint: test.ok ? '' : 'Check the speech executable and installed model.' }
        onCheck(speechCheck)
        const checks = [...report.checks, speechCheck]
        if (microphoneStatus) {
          const status = microphoneStatus()
          const ok = status === 'granted'
          const microphone: DoctorCheck = { id: 'microphone', label: 'Microphone access', ok,
            detail: ok ? 'Microphone access is enabled.' : 'Microphone access: ' + status.replaceAll('-', ' ') + '.',
            fixHint: ok ? '' : process.platform === 'win32'
              ? 'Allow microphone access in Windows privacy settings and try the microphone button.'
              : 'Allow microphone access in your system settings and try the microphone button.' }
          onCheck(microphone)
          checks.push(microphone)
        }
        return { ...report, checks }
      })().finally(() => { current.doctor = undefined })
      return current.doctor
    }
  }
}
