import { prepareSpeechSamples, spokenWords } from './transcript'
import { voiceTraceHeader, type VoicePerformance } from './voicePerformance'

const SAMPLE_RATE = 16_000
const WAV_FORMAT = 'audio/wav'

function encodeWave(samples: Float32Array) {
  const data = new ArrayBuffer(44 + samples.length * 2)
  const bytes = new Uint8Array(data)
  const header = new DataView(data)
  const ascii = (offset: number, value: string) => bytes.set(Uint8Array.from(value, (c) => c.charCodeAt(0)), offset)
  ascii(0, 'RIFF')
  header.setUint32(4, data.byteLength - 8, true)
  ascii(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, SAMPLE_RATE, true)
  header.setUint32(28, SAMPLE_RATE * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  ascii(36, 'data')
  header.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, index) => header.setInt16(44 + index * 2, Math.trunc(sample * 32767), true))
  return data
}

export async function transcribeAudio(blob: Blob, trace?: VoicePerformance): Promise<string> {
  const decoding = performance.now()
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE)
  let audio
  try {
    audio = await decoder.decodeAudioData(await blob.arrayBuffer())
  } catch {
    throw new Error('A Sofia não conseguiu ler essa gravação. Tente falar novamente.')
  }
  if (!audio.duration) return ''
  if (trace) trace.stages.audio_decode_ms = performance.now() - decoding
  const preparing = performance.now()
  let output = audio.getChannelData(0)
  // decodeAudioData already resamples to the context rate. Only render for downmixing.
  if (audio.numberOfChannels > 1) {
    const mixer = new OfflineAudioContext(1, audio.length, SAMPLE_RATE)
    const input = mixer.createBufferSource()
    input.buffer = audio
    input.connect(mixer.destination)
    input.start()
    output = (await mixer.startRendering()).getChannelData(0)
  }
  const speech = prepareSpeechSamples(output, SAMPLE_RATE)
  if (!speech) return ''
  const wave = encodeWave(speech)
  const sent = performance.now()
  if (trace) trace.stages.audio_prepare_ms = sent - preparing
  const response = await fetch('/api/transcribe', {
    method: 'POST', headers: { 'Content-Type': WAV_FORMAT, ...voiceTraceHeader(trace) },
    body: wave, signal: AbortSignal.timeout(32_000),
  })
  const result = await response.json()
  if (trace) trace.stages.stt_round_trip_ms = performance.now() - sent
  if (!response.ok) throw new Error(result.error ?? 'A gravação não foi transcrita no PC.')
  return spokenWords(result.text ?? '')
}
