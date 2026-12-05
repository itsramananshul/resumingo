import { concatSamples, resampleLinear, rms } from '../../../core/speech/wav'

export interface AudioCapture {
  close: () => void
  flush: () => void
}

export async function captureMicrophone(deviceId: string, onChunk: (samples: Float32Array) => void, onLevel: (value: number) => void): Promise<AudioCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, deviceId: deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined }
  })
  let context: AudioContext | undefined
  try {
    context = new AudioContext()
    const { sampleRate } = context
    const input = context.createMediaStreamSource(stream)
    const processor = context.createScriptProcessor(4096, 1, 1)
    const silent = context.createGain()
    silent.gain.value = 0
    let buffers: Float32Array[] = []
    let length = 0
    let closed = false

    function flush() {
      if (!length) return
      const samples = resampleLinear(concatSamples(buffers), sampleRate, 16000)
      buffers = []
      length = 0
      if (samples.length) onChunk(samples)
    }

    processor.onaudioprocess = (event) => {
      if (closed) return
      const samples = new Float32Array(event.inputBuffer.getChannelData(0))
      buffers.push(samples)
      length += samples.length
      onLevel(Math.min(1, rms(samples) * 4))
      if (length >= sampleRate) flush()
    }
    input.connect(processor)
    processor.connect(silent)
    silent.connect(context.destination)
    await context.resume()
    const audioContext = context
    return {
      flush,
      close() {
        if (closed) return
        closed = true
        processor.onaudioprocess = null
        input.disconnect()
        processor.disconnect()
        silent.disconnect()
        stream.getTracks().forEach((track) => track.stop())
        buffers = []
        length = 0
        void audioContext.close().catch(() => {})
      }
    }
  } catch (cause) {
    stream.getTracks().forEach((track) => track.stop())
    void context?.close().catch(() => {})
    throw cause
  }
}
