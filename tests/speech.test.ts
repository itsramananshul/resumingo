import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { access, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import https from 'node:https'
import { findWhisperExecutable } from '../src/core/doctor/executable'
import {
  buildVocabularyPrompt,
  chunkSamples,
  decodeWavPcm16,
  encodeWav,
  estimateTokens,
  isSilent,
  listModels,
  resolveModelsDir,
  resolveWhisperCli,
  SpeechSession,
  wavDuration,
  WhisperCppEngine
} from '../src/core/speech'
import type { SpeechToText } from '../src/core/speech'
import { installModel, MIN_MODEL_BYTES } from '../src/core/speech/models'

const root = fileURLToPath(new URL('..', import.meta.url))
const devModels = join(root, 'resources', 'whisper', 'dev-models')
const updateGpaWav = join(root, 'resources', 'test-audio', 'update_gpa.wav')
const silenceWav = join(root, 'resources', 'test-audio', 'silence_2s.wav')

const bundledCli = process.platform === 'win32' ? join(root, 'resources', 'whisper', 'cpu', 'whisper-cli.exe') : undefined
const [whisperCli, devModelsStatus] = await Promise.all([findWhisperExecutable('whisper-cli', bundledCli), listModels(devModels)])
const hasBaseModel = devModelsStatus.some(({ name, installed }) => name === 'base.en' && installed)
if (!whisperCli || !hasBaseModel) {
  const missing = [!whisperCli && 'whisper-cli', !hasBaseModel && 'a valid ggml-base.en.bin in resources/whisper/dev-models']
  console.info('Skipping real Whisper transcription because this setup is missing: ' + missing.filter(Boolean).join(', ') + '.')
}

describe('WAV utilities', () => {
  it('round trips samples through a 16 kHz mono 16 bit WAV', () => {
    const samples = new Float32Array(8000).map((_, index) => Math.sin(index / 10))
    const wav = encodeWav(samples, 16000)
    expect(wav.length).toBe(44 + 8000 * 2)
    const decoded = decodeWavPcm16(wav)
    expect(decoded.sampleRate).toBe(16000)
    expect(decoded.samples.length).toBe(8000)
    expect(Math.abs(decoded.samples[100] - samples[100])).toBeLessThan(0.001)
  })

  it('reports WAV duration in seconds', () => {
    const twoSeconds = new Float32Array(16000 * 2).fill(0.25)
    const wav = encodeWav(twoSeconds, 16000)
    expect(wavDuration(wav)).toBeCloseTo(2, 0)
  })

  it('chunks long audio into overlapping pieces', () => {
    const tenSeconds = new Float32Array(16000 * 10).fill(0.1)
    const chunks = chunkSamples(tenSeconds, 16000, 4, 1)
    expect(chunks.length).toBe(3)
    expect(chunks[0].length).toBe(16000 * 4)
  })

  it('detects silence and rejects loud audio', () => {
    expect(isSilent(new Float32Array(16000))).toBe(true)
    expect(isSilent(new Float32Array(16000).fill(0.5))).toBe(false)
  })
})

describe('vocabulary prompt', () => {
  it('always includes GPA, LaTeX and Codex, dedupes, and stays under 200 tokens', () => {
    const prompt = buildVocabularyPrompt({
      name: 'Jordan Lee',
      orgs: ['Cedar Ridge Labs', 'Campus Lantern'],
      projectNames: ['Task Harbor', 'Dockworks'],
      factTerms: ['Cedar Ridge Labs'],
      skills: ['Python', 'Rust', 'Python', 'TypeScript']
    })
    expect(prompt).toContain('GPA')
    expect(prompt).toContain('LaTeX')
    expect(prompt).toContain('Codex')
    expect(prompt).toContain('Jordan Lee')
    expect(prompt).toContain('Cedar Ridge Labs')
    expect(estimateTokens(prompt)).toBeLessThanOrEqual(200)
    // 'Cedar Ridge Labs' appears once despite being an org and a fact term.
    expect(prompt.toLowerCase().split('cedar ridge labs').length - 1).toBe(1)
  })
})

describe('speech model management', () => {
  it('honors the RESUME_TAILOR_MODEL_DIR override', () => {
    const env = { ...process.env, RESUME_TAILOR_MODEL_DIR: 'C:/tmp/models' }
    expect(resolveModelsDir('C:/users/x/AppData', env)).toBe('C:/tmp/models')
    expect(resolveModelsDir('C:/users/x/AppData', {})).toBe(join('C:/users/x/AppData', 'models'))
  })

  it('resolves the whisper-cli executable path', () => {
    const windows = process.platform === 'win32'
    expect(resolveWhisperCli({ appRoot: 'C:/app' }))
      .toBe(windows ? join('C:/app', 'resources', 'whisper', 'cpu', 'whisper-cli.exe') : 'whisper-cli')
    expect(resolveWhisperCli({ resourcesPath: 'C:/app/resources', isPackaged: true }))
      .toBe(windows ? join('C:/app/resources', 'whisper', 'cpu', 'whisper-cli.exe') : 'whisper-cli')
    expect(resolveWhisperCli({ appRoot: 'C:/app', configuredPath: 'C:/tools/whisper-cli.exe' }))
      .toBe('C:/tools/whisper-cli.exe')
  })

  it('rejects a full-size non-GGML download and only lists files with the whisper magic as installed', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'rt-ggml-'))
    const fakeDownload = (magic: string) => {
      const buffer = new Uint8Array(MIN_MODEL_BYTES + 1)
      buffer.set(Buffer.from(magic))
      return new Response(buffer)
    }
    try {
      const fetchModel = vi.fn().mockImplementationOnce(() => fakeDownload('ggml')).mockImplementationOnce(() => fakeDownload('lmgg'))
      vi.stubGlobal('fetch', fetchModel)
      await expect(installModel('base.en', directory)).rejects.toThrow('invalid GGML header')
      await expect(access(join(directory, 'ggml-base.en.bin.part'))).rejects.toThrow()
      const { path } = await installModel('base.en', directory)
      expect(await listModels(directory)).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'base.en', installed: true }),
        expect.objectContaining({ name: 'small.en', installed: false })
      ]))
      const file = await open(path, 'r+')
      try { await file.write(Buffer.from('BAD!'), 0, 4, 0) } finally { await file.close() }
      expect((await listModels(directory)).find(({ name }) => name === 'base.en')?.installed).toBe(false)
    } finally {
      vi.unstubAllGlobals()
      await rm(directory, { recursive: true, force: true })
    }
  }, 15_000)
})

describe('speech session cancellation', () => {
  const makeEngine = (saw: string[]): SpeechToText => ({
    async isReady() {
      return { ready: true, reason: 'ok' }
    },
    async transcribe(input) {
      if (typeof input === 'string') {
        await access(input) // throws if the session did not actually write a file
        saw.push(input)
      }
      return { text: 'partial', durationMs: 1 }
    }
  })

  it('cancel deletes temp files and nothing is saved', async () => {
    const saw: string[] = []
    const tempDir = join(tmpdir(), 'resume-tailor-speech-' + randomUUID())
    const session = new SpeechSession({ engine: makeEngine(saw), tempDir, chunkSeconds: 1 })
    await session.append(new Float32Array(16000).fill(0.5))
    expect(saw.length).toBe(1)
    expect((await stat(tempDir)).isDirectory()).toBe(true)
    await session.cancel()
    await expect(access(tempDir)).rejects.toThrow()
  })

  it('finalize deletes the temp directory afterwards when keepAudio is off', async () => {
    const saw: string[] = []
    const tempDir = join(tmpdir(), 'resume-tailor-speech-' + randomUUID())
    const session = new SpeechSession({ engine: makeEngine(saw), tempDir, chunkSeconds: 1 })
    await session.append(new Float32Array(16000).fill(0.5))
    const result = await session.finalize()
    expect(result.text).toBe('partial')
    await expect(access(tempDir)).rejects.toThrow()
  })
})

describe('silence fixture', () => {
  it('detects silence_2s.wav as silent', async () => {
    const wav = await readFile(silenceWav)
    const { samples } = decodeWavPcm16(new Uint8Array(wav))
    expect(isSilent(samples)).toBe(true)
  })
})

describe.skipIf(!whisperCli || !hasBaseModel)('acceptance 12: real local transcription', () => {
  const throwNetwork = () => {
    throw new Error('network disabled during transcription test')
  }
  const savedFetch = globalThis.fetch
  const saved = {
    httpGet: http.get, httpRequest: http.request, httpsGet: https.get, httpsRequest: https.request
  }

  beforeAll(() => {
    globalThis.fetch = throwNetwork as typeof fetch
    http.get = throwNetwork as typeof http.get
    http.request = throwNetwork as typeof http.request
    https.get = throwNetwork as typeof https.get
    https.request = throwNetwork as typeof https.request
  })

  afterAll(() => {
    globalThis.fetch = savedFetch
    http.get = saved.httpGet
    http.request = saved.httpRequest
    https.get = saved.httpsGet
    https.request = saved.httpsRequest
  })

  it('transcribes update_gpa.wav with base.en and makes no network call', async () => {
    const engine = new WhisperCppEngine({ modelsDir: devModels, cliPath: whisperCli!, threads: 8 })
    const ready = await engine.isReady()
    expect(ready.ready).toBe(true)
    const result = await engine.transcribe(updateGpaWav, {
      model: 'fast',
      prompt: 'Jordan Lee, Cedar Ridge Labs, Campus Lantern, Task Harbor, Dockworks, ESP32, LaTeX, Codex, GPA'
    })
    const text = result.text.toLowerCase()
    expect(text).toContain('update')
    expect(text).toContain('gpa')
    expect(text).toContain('resume')
  }, 60_000)
})
