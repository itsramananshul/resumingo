// Pure WAV and PCM helpers with no Node imports, so the renderer can import them too.
// Everything operates on 16 kHz mono 16 bit PCM, which is what whisper-cli expects.

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index))
}

function readAscii(view: DataView, offset: number): string {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
}

/** Linear interpolation resample (downsample for 16 kHz capture). */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return samples.slice()
  const ratio = fromRate / toRate
  const length = Math.floor(samples.length / ratio)
  const out = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio
    const base = Math.floor(position)
    const fraction = position - base
    const a = samples[base] ?? 0
    const b = samples[base + 1] ?? a
    out[index] = a + (b - a) * fraction
  }
  return out
}

/** Encode float samples as a 16 kHz mono 16 bit PCM WAV, resampling from the source rate. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const targetRate = 16000
  const resampled = resampleLinear(samples, sampleRate, targetRate)
  const pcm = new Int16Array(resampled.length)
  for (let index = 0; index < resampled.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, resampled[index]))
    pcm[index] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
  }
  const bytesPerSample = 2
  const dataBytes = pcm.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, targetRate, true)
  view.setUint32(28, targetRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataBytes, true)
  new Int16Array(buffer, 44, pcm.length).set(pcm)
  return new Uint8Array(buffer)
}

/** Decode a PCM WAV into normalized float samples and its sample rate. */
export function decodeWavPcm16(wav: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  let offset = 12
  let sampleRate = 16000
  let channels = 1
  let bitsPerSample = 16
  let dataOffset = -1
  let dataLength = 0
  while (offset + 8 <= wav.byteLength) {
    const id = readAscii(view, offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ') {
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      bitsPerSample = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataOffset = start
      dataLength = size
    }
    offset = start + size + (size % 2)
  }
  if (dataOffset < 0) throw new Error('No data chunk found in the WAV file.')
  const bytesPerSample = bitsPerSample / 8
  const frames = Math.floor(dataLength / (channels * bytesPerSample))
  const samples = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame += 1) {
    let value = 0
    for (let channel = 0; channel < channels; channel += 1) {
      const byteOffset = dataOffset + (frame * channels + channel) * bytesPerSample
      if (bitsPerSample === 16) value += view.getInt16(byteOffset, true) / 32768
      else if (bitsPerSample === 8) value += (view.getUint8(byteOffset) - 128) / 128
      else if (bitsPerSample === 32) value += view.getInt32(byteOffset, true) / 2147483648
    }
    samples[frame] = value / channels
  }
  return { samples, sampleRate }
}

/** Duration in seconds of a WAV buffer. */
export function wavDuration(wav: Uint8Array): number {
  const { samples, sampleRate } = decodeWavPcm16(wav)
  return sampleRate ? samples.length / sampleRate : 0
}

/** Root mean square energy of a float sample buffer. */
export function rms(samples: Float32Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index]
  return Math.sqrt(sum / samples.length)
}

/** Simple energy based silence detector; whisper hallucinates a "you" on pure silence. */
export function isSilent(samples: Float32Array, threshold = 0.01): boolean {
  return rms(samples) < threshold
}

export function concatSamples(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/** Split long audio into overlapping chunks for transcription of very long recordings. */
export function chunkSamples(
  samples: Float32Array,
  sampleRate: number,
  chunkSeconds: number,
  overlapSeconds: number
): Float32Array[] {
  const chunkLength = Math.round(chunkSeconds * sampleRate)
  const overlap = Math.round(overlapSeconds * sampleRate)
  if (chunkLength <= 0 || samples.length <= chunkLength) return [samples.slice()]
  const step = Math.max(1, chunkLength - overlap)
  const chunks: Float32Array[] = []
  for (let start = 0; start < samples.length; start += step) {
    chunks.push(samples.slice(start, start + chunkLength))
    if (start + chunkLength >= samples.length) break
  }
  return chunks
}
