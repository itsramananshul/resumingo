import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { findWhisperExecutable } from '../../core/doctor/executable'
import { buildVocabularyPromptFromWorkspace, installModel, listModels, MODEL_NAMES, SpeechSession, WhisperCppEngine } from '../../core/speech'
import type { MainServices } from '../services'
import type { Handlers } from './types'

async function setup(services: MainServices) {
  const current = services.current
  const settings = await current.workspace.read('settings.json')
  const { voice } = settings
  const [cli, models] = await Promise.all([
    findWhisperExecutable(voice.whisper_cli, services.paths.bundledWhisper),
    listModels(current.modelsDir)
  ])
  const installed = models.filter(({ installed }) => installed)
  const accurateModel = installed.find(({ name }) => name === voice.model)?.name ?? installed[0]?.name
  const fastModel = installed.find(({ name }) => name === voice.fast_model)?.name ?? accurateModel
  const engine = cli && new WhisperCppEngine({ cliPath: cli, modelsDir: current.modelsDir, accurateModel, fastModel })
  const ready = Boolean(voice.enabled && engine && accurateModel)
  const reason = !voice.enabled ? 'Voice input is disabled in settings.' : !cli ? 'whisper-cli was not found.' :
    !accurateModel ? 'Install a local speech model in Doctor.' : undefined
  return { current, voice, engine, status: { ready, reason, models, cliFound: Boolean(cli) } }
}

interface Recording {
  session: SpeechSession
  controller: AbortController
  queued: Promise<void>
  limit: number
  received: number
  closing: boolean
}

export function speechHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `speech:${string}`>> {
  const sessions = new Map<string, Recording>()
  let installation: AbortController | undefined

  async function cancel(sessionId: string): Promise<void> {
    const item = sessions.get(sessionId)
    if (!item) return
    item.closing = true
    item.controller.abort()
    await item.queued.catch(() => {})
    await item.session.cancel()
    sessions.delete(sessionId)
  }

  return {
    'speech:status': async () => (await setup(services)).status,
    'speech:installModel': async ({ model }) => {
      if (!MODEL_NAMES.includes(model)) throw new Error('Select a supported speech model.')
      if (installation) throw new Error('A speech model is already downloading.')
      const current = services.current
      const controller = new AbortController()
      installation = controller
      try {
        const signal = AbortSignal.any([controller.signal, current.lifetime.signal])
        const models = await listModels(current.modelsDir)
        if (!models.some(({ name, installed }) => name === model && installed)) {
          await installModel(model, current.modelsDir, { signal, onProgress: (received, total) =>
            services.emit({ type: 'speech:installProgress', payload: { model, received, total } }) })
        }
        return (await setup(services)).status
      } finally { installation = undefined }
    },
    'speech:cancelInstall': () => { installation?.abort() },
    'speech:start': async () => {
      const { current, voice, engine, status } = await setup(services)
      if (!engine || !status.ready) throw new Error(status.reason || 'Speech is unavailable.')
      const prompt = voice.vocabulary_from_profile ? await buildVocabularyPromptFromWorkspace(current.workspace) : ''
      current.lifetime.signal.throwIfAborted()
      const sessionId = randomUUID()
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, current.lifetime.signal])
      const session = new SpeechSession({ engine, signal, prompt, keepAudio: voice.keep_audio,
        tempDir: voice.keep_audio ? join(services.paths.userData, 'recordings', sessionId) : undefined,
        chunkSeconds: voice.live_partial_transcript ? undefined : Infinity,
        onPartial: voice.live_partial_transcript ? (text) => {
          if (!signal.aborted) services.emit({ type: 'speech:partial', payload: { sessionId, text } })
        } : undefined })
      sessions.set(sessionId, { session, controller, queued: Promise.resolve(),
        limit: Math.floor(voice.max_recording_minutes * 60 * 16_000), received: 0, closing: false })
      signal.addEventListener('abort', () => {
        if (!controller.signal.aborted) void cancel(sessionId).catch(() => {})
      }, { once: true })
      return { sessionId, prompt }
    },
    'speech:chunk': async ({ sessionId, samples }) => {
      const item = sessions.get(sessionId)
      if (!item || item.closing) throw new Error('The speech session is not recording.')
      if (!(samples instanceof Float32Array)) throw new Error('Send 16 kHz mono Float32 samples.')
      const available = Math.max(0, item.limit - item.received)
      if (!available || !samples.length) return
      const chunk = samples.length > available ? samples.subarray(0, available) : samples
      item.received += chunk.length
      const next = item.queued.then(() => item.controller.signal.aborted ? undefined : item.session.append(chunk))
      item.queued = next.catch(() => {})
      await next
    },
    'speech:stop': async ({ sessionId }) => {
      const item = sessions.get(sessionId)
      if (!item || item.closing) throw new Error('The speech session is not recording.')
      item.closing = true
      const task = item.queued.then(() => {
        item.controller.signal.throwIfAborted()
        return item.session.finalize()
      })
      item.queued = task.then(() => {}, () => {})
      try { return await task } finally { sessions.delete(sessionId) }
    },
    'speech:cancel': ({ sessionId }) => cancel(sessionId),
    'speech:test': async () => {
      try {
        const { engine, status, current } = await setup(services)
        if (!engine || !status.ready) throw new Error(status.reason || 'Speech is unavailable.')
        const result = await engine.transcribe(services.paths.testAudio, { model: 'accurate', signal: current.lifetime.signal })
        const ok = /\bupdat\w*\b.*\b(?:gpa|g\s+p\s+a)\b.*\br[eé]sum[eé]\b/i.test(result.text)
        return { ok, ...result, ...(ok ? {} : { error: 'The bundled recording did not transcribe as expected.' }) }
      } catch (error) {
        return { ok: false, text: '', durationMs: 0, error: error instanceof Error ? error.message : String(error) }
      }
    }
  }
}
