import { useEffect, useRef, useState } from 'react'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { captureMicrophone, type AudioCapture } from './capture'

type VoicePhase = 'idle' | 'starting' | 'recording' | 'transcribing'
type Recording = {
  id?: string
  capture?: AudioCapture
  queue: Promise<void>
  chunkError?: unknown
  timer?: number
  started?: number
  finishRequested?: boolean
  finishing?: boolean
  cancelRequested?: boolean
  autoSend?: boolean
}

export function useVoiceInput({ enabled, onRequestOpen, onFinal }: {
  enabled: boolean
  onRequestOpen: () => void
  onFinal: (text: string, autoSend: boolean) => void
}) {
  const invoke = useInvoke()
  const recording = useRef<Recording | undefined>(undefined)
  const callbacks = useRef({ onRequestOpen, onFinal })
  callbacks.current = { onRequestOpen, onFinal }
  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [partial, setPartial] = useState('')
  const [level, setLevel] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [setupOpen, setSetupOpen] = useState(false)

  useAppEvent('speech:partial', ({ sessionId, text }) => {
    if (recording.current?.id === sessionId && !recording.current.finishing) setPartial(text)
  })

  const controls = useRef({ start, stop, cancel })
  controls.current = { start, stop, cancel }

  function reset() {
    setPhase('idle')
    setPartial('')
    setLevel(0)
    setElapsed(0)
  }

  function release(current: Recording) {
    current.capture?.close()
    window.clearInterval(current.timer)
  }

  async function start() {
    if (recording.current || !enabled || setupOpen) return
    callbacks.current.onRequestOpen()
    const current: Recording = { queue: Promise.resolve() }
    recording.current = current
    setError('')
    setPhase('starting')
    try {
      const [settings, status] = await Promise.all([invoke('settings:get', undefined), invoke('speech:status', undefined)])
      if (recording.current !== current || current.finishRequested) return
      if (!settings.voice.enabled) throw new Error('Enable voice input in Settings to record.')
      current.autoSend = settings.voice.auto_send
      if (!status.ready) {
        if (!status.models.some(({ installed }) => installed)) {
          setSetupOpen(true)
          return
        }
        throw new Error(status.reason || 'Speech transcription needs setup. Open Doctor for details.')
      }

      const { sessionId } = await invoke('speech:start', undefined)
      if (recording.current !== current || current.finishRequested) {
        await invoke('speech:cancel', { sessionId })
        return
      }
      current.id = sessionId
      const capture = await captureMicrophone(settings.voice.microphone, (samples) => {
        current.queue = current.queue.then(() => {
          if (!current.cancelRequested && !current.chunkError) return invoke('speech:chunk', { sessionId, samples })
        }).catch((cause: unknown) => { current.chunkError = cause })
      }, (value) => { if (recording.current === current) setLevel(value) })
      if (recording.current !== current) { capture.close(); return }
      current.capture = capture
      if (current.finishRequested) { await cancel(); return }
      current.started = performance.now()
      setPhase('recording')
      const limit = settings.voice.max_recording_minutes * 60000
      current.timer = window.setInterval(() => {
        const time = performance.now() - current.started!
        setElapsed(time)
        if (time >= limit) void controls.current.stop()
      }, 125)
    } catch (cause) {
      if (current.id) await invoke('speech:cancel', { sessionId: current.id }).catch(() => {})
      if (recording.current === current) setError(errorMessage(cause))
    } finally {
      if (recording.current === current && !current.started) {
        release(current)
        recording.current = undefined
        reset()
      }
    }
  }

  async function stop() {
    const current = recording.current
    if (!current || current.finishing) return
    current.finishRequested = true
    if (!current.capture || !current.id) return
    current.finishing = true
    current.capture.flush()
    release(current)
    setPhase('transcribing')
    try {
      await current.queue
      if (recording.current !== current) return
      if (current.chunkError) throw current.chunkError
      const result = await invoke('speech:stop', { sessionId: current.id })
      if (recording.current !== current || !result.text.trim()) return
      callbacks.current.onFinal(result.text.trim(), current.autoSend ?? false)
    } catch (cause) {
      if (recording.current === current) {
        setError(errorMessage(cause))
        await invoke('speech:cancel', { sessionId: current.id }).catch(() => {})
      }
    } finally {
      if (recording.current === current) {
        recording.current = undefined
        reset()
      }
    }
  }

  async function cancel() {
    const current = recording.current
    if (!current) return
    current.cancelRequested = true
    recording.current = undefined
    release(current)
    reset()
    if (current.id) {
      try { await invoke('speech:cancel', { sessionId: current.id }) }
      catch (cause) { if (!recording.current) setError(errorMessage(cause)) }
    }
  }

  useEffect(() => {
    let held = false
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && recording.current) {
        event.preventDefault()
        void controls.current.cancel()
      }
      if (!enabled || event.defaultPrevented || event.code !== 'Space' || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('[role="dialog"], .monaco-editor')) return
      event.preventDefault()
      if (event.repeat || recording.current) return
      held = true
      void controls.current.start()
    }
    const keyUp = (event: KeyboardEvent) => {
      if (!held || (event.code !== 'Space' && event.key !== 'Control')) return
      event.preventDefault()
      held = false
      void controls.current.stop()
    }
    const onBlur = () => { if (held) { held = false; void controls.current.stop() } }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [enabled])

  useEffect(() => () => { void controls.current.cancel() }, [])
  return { phase, partial, level, elapsed, error, setupOpen, setSetupOpen, start, stop, cancel }
}
