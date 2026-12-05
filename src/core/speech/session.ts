import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isModelMissing, type SpeechToText, type TranscriptionResult } from './types'
import { concatSamples, encodeWav, isSilent } from './wav'

export interface SpeechSessionOptions {
  engine: SpeechToText
  sampleRate?: number
  /** Rolling window length for the live partial transcript. */
  chunkSeconds?: number
  overlapSeconds?: number
  silenceThreshold?: number
  keepAudio?: boolean
  prompt?: string
  /** Override the temp directory (useful for tests). */
  tempDir?: string
  onPartial?: (text: string) => void
  signal?: AbortSignal
}

/**
 * A transcription session for a single recording. Appended PCM chunks are transcribed in rolling
 * windows with the fast model for a live partial (silent windows are skipped); finalize() transcribes
 * the full audio with the accurate model and falls back to the fast model when accurate is missing.
 * Temp audio is deleted afterwards unless keepAudio is true; cancel() discards everything.
 */
export class SpeechSession {
  private readonly sampleRate: number
  private readonly chunkSeconds: number
  private readonly overlapSeconds: number
  private readonly silenceThreshold: number
  private readonly keepAudio: boolean
  private chunks: Float32Array[] = []
  private tempDir = ''
  private partial = ''
  private samplesSincePartial = 0

  constructor(private readonly options: SpeechSessionOptions) {
    this.sampleRate = options.sampleRate ?? 16000
    this.chunkSeconds = options.chunkSeconds ?? 4
    this.overlapSeconds = options.overlapSeconds ?? 0.5
    this.silenceThreshold = options.silenceThreshold ?? 0.01
    this.keepAudio = options.keepAudio ?? false
  }

  private async dir(): Promise<string> {
    if (!this.tempDir) {
      this.tempDir = this.options.tempDir ?? await mkdtemp(join(tmpdir(), 'resume-tailor-speech-'))
      await mkdir(this.tempDir, { recursive: true })
    }
    return this.tempDir
  }

  get currentPartial(): string {
    return this.partial
  }

  async append(samples: Float32Array): Promise<void> {
    this.chunks.push(samples)
    if (this.chunkSeconds === Infinity) return
    this.samplesSincePartial += samples.length
    const windowLength = Math.round(this.chunkSeconds * this.sampleRate)
    if (this.samplesSincePartial < windowLength) return
    this.samplesSincePartial %= windowLength
    const overlap = Math.round(this.overlapSeconds * this.sampleRate)
    const needed = windowLength + overlap
    let length = 0
    let start = this.chunks.length
    while (start > 0 && length < needed) length += this.chunks[--start].length
    const window = concatSamples(this.chunks.slice(start)).subarray(Math.max(0, length - needed))
    if (isSilent(window, this.silenceThreshold)) return
    await this.transcribeWindow(window)
  }

  private async transcribeWindow(samples: Float32Array): Promise<void> {
    const directory = await this.dir()
    const path = join(directory, 'partial-' + Date.now() + '.wav')
    await writeFile(path, encodeWav(samples, this.sampleRate))
    try {
      const { text } = await this.options.engine.transcribe(path, {
        model: 'fast', prompt: this.options.prompt, signal: this.options.signal
      })
      if (text.trim()) {
        const previous = this.partial.split(/\s+/).filter(Boolean)
        const next = text.trim().split(/\s+/)
        const canonical = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
        let overlap = Math.min(8, previous.length, next.length)
        while (overlap > 0 && !previous.slice(-overlap).every((word, index) => canonical(word) === canonical(next[index]))) overlap -= 1
        this.partial = [...previous, ...next.slice(overlap)].join(' ')
        this.options.onPartial?.(this.partial)
      }
    } finally {
      if (!this.keepAudio) await rm(path, { force: true })
    }
  }

  async finalize(): Promise<TranscriptionResult> {
    try {
      const all = concatSamples(this.chunks)
      if (!all.length || isSilent(all, this.silenceThreshold)) return { text: '', durationMs: 0 }
      const directory = await this.dir()
      const path = join(directory, 'final.wav')
      await writeFile(path, encodeWav(all, this.sampleRate))
      try {
        try {
          return await this.options.engine.transcribe(path, {
            model: 'accurate', prompt: this.options.prompt, signal: this.options.signal
          })
        } catch (error) {
          if (isModelMissing(error)) {
            return await this.options.engine.transcribe(path, {
              model: 'fast', prompt: this.options.prompt, signal: this.options.signal
            })
          }
          throw error
        }
      } finally {
        if (!this.keepAudio) await rm(path, { force: true })
      }
    } finally {
      await this.cleanup()
    }
  }

  async cancel(): Promise<void> {
    await this.cleanup(true)
  }

  private async cleanup(discard = false): Promise<void> {
    if (this.tempDir && (discard || !this.keepAudio)) {
      await rm(this.tempDir, { recursive: true, force: true })
    }
    this.tempDir = ''
    this.chunks = []
    this.samplesSincePartial = 0
    this.partial = ''
  }
}
