import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { modelFileName } from './engine'
import type { ModelInfo, WhisperModel } from './types'

export const MODEL_NAMES: WhisperModel[] = ['small.en', 'base.en']
export const MIN_MODEL_BYTES = 50 * 1024 * 1024
const MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
const GGML_MAGIC = 0x67676d6c

async function hasGgmlHeader(path: string): Promise<boolean> {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(4)
    const { bytesRead } = await file.read(header, 0, header.length, 0)
    return bytesRead === header.length && header.readUInt32LE() === GGML_MAGIC
  } finally {
    await file.close()
  }
}

export function modelUrl(model: WhisperModel): string {
  return MODEL_BASE_URL + modelFileName(model)
}

/**
 * Models live in app userData/models; tests point this elsewhere via RESUME_TAILOR_MODEL_DIR.
 */
export function resolveModelsDir(userDataDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.RESUME_TAILOR_MODEL_DIR || join(userDataDir, 'models')
}

export async function listModels(modelsDir: string): Promise<ModelInfo[]> {
  return Promise.all(MODEL_NAMES.map(async (name) => {
    const path = join(modelsDir, modelFileName(name))
    try {
      const info = await stat(path)
      return { name, installed: info.isFile() && info.size > MIN_MODEL_BYTES && await hasGgmlHeader(path), path, sizeBytes: info.size }
    } catch {
      return { name, installed: false, path }
    }
  }))
}

export interface InstallModelOptions {
  onProgress?: (received: number, total: number) => void
  signal?: AbortSignal
}

/**
 * The one network call in the app: download a whisper model to a .part file, verify its size and header,
 * then rename it into place. Progress is reported through onProgress.
 */
export async function installModel(
  model: WhisperModel,
  modelsDir: string,
  options: InstallModelOptions = {}
): Promise<{ path: string; sizeBytes: number }> {
  await mkdir(modelsDir, { recursive: true })
  const target = join(modelsDir, modelFileName(model))
  const part = target + '.part'
  try {
    const response = await fetch(modelUrl(model), { signal: options.signal, redirect: 'follow' })
    if (!response.ok || !response.body) {
      throw new Error('Model download failed with status ' + response.status + '.')
    }
    const total = Number(response.headers.get('content-length') ?? 0)
    let received = 0
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        options.onProgress?.(received, total)
        callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as never),
      progress,
      createWriteStream(part)
    )
    const info = await stat(part)
    if (!info.isFile() || info.size <= MIN_MODEL_BYTES) {
      throw new Error('Model download was truncated (' + info.size + ' bytes, expected over ' + MIN_MODEL_BYTES + ').')
    }
    if (!await hasGgmlHeader(part)) throw new Error('The model file has an invalid GGML header.')
    await rename(part, target)
    return { path: target, sizeBytes: info.size }
  } catch (error) {
    await rm(part, { force: true })
    throw error
  }
}
