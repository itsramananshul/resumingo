// Speech to text contracts. The engine is swappable; the app wraps whisper.cpp behind this.

export type WhisperModel = 'small.en' | 'base.en'

export interface TranscriptionResult {
  text: string
  durationMs: number
}

export interface SpeechToText {
  isReady(): Promise<{ ready: boolean; reason: string }>
  transcribe(
    input: string | Buffer,
    options: { prompt?: string; model?: 'fast' | 'accurate'; signal?: AbortSignal }
  ): Promise<TranscriptionResult>
}

export interface ModelInfo {
  name: WhisperModel
  installed: boolean
  path: string
  sizeBytes?: number
}

/** Thrown when a requested model file is missing, so the session can fall back to the fast model. */
export class ModelMissingError extends Error {
  constructor(readonly model: WhisperModel) {
    super('Speech model is not installed: ' + model)
    this.name = 'ModelMissingError'
  }
}

export function isModelMissing(error: unknown): error is ModelMissingError {
  return error instanceof ModelMissingError || (error as Error)?.name === 'ModelMissingError'
}
