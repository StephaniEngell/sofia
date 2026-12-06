const SILENT_WAV_HEADER = 'UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQgAAAAAAAAAAAAAAA=='
const PLAYBACK_START_MS = 4_000
const STREAM_LEAD_SECONDS = 0.065
let silenceUrl: string | undefined

export async function* readSpeech(response: Response) {
  if (!response.body) throw new Error('A Sofia não enviou áudio.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += value
      const frames = pending.split('\n')
      pending = frames.pop() ?? ''
      for (const line of frames) {
        if (!line) continue
        const frame = JSON.parse(line) as { audio?: string; error?: string }
        if (!frame.audio) throw new Error(frame.error ?? 'A Sofia não enviou áudio.')
        yield Uint8Array.from(atob(frame.audio), (character) => character.charCodeAt(0)).buffer
      }
    }
    if (pending) throw new Error('A transmissão da voz foi interrompida.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function unlockSpeechPlayer(player: HTMLAudioElement) {
  // A single element retains the playback permission granted by the original tap.
  if (!player.paused) return
  if (!silenceUrl) {
    const silence = new Uint8Array(44 + 2 * 960)
    silence.set(Uint8Array.from(atob(SILENT_WAV_HEADER), (character) => character.charCodeAt(0)))
    const header = new DataView(silence.buffer)
    header.setUint32(4, silence.length - 8, true)
    header.setUint32(40, silence.length - 44, true)
    silenceUrl = URL.createObjectURL(new Blob([silence], { type: 'audio/wav' }))
  }
  player.src = silenceUrl
  void player.play().catch(() => {})
}

export async function playSpeechStream(
  context: AudioContext, chunks: AsyncIterable<ArrayBuffer>, signal: AbortSignal,
  started: () => void, setLevel: (level: number) => void,
) {
  const analyser = context.createAnalyser()
  analyser.fftSize = 256
  analyser.connect(context.destination)
  const waveform = new Float32Array(analyser.fftSize)
  const sources = new Set<AudioBufferSourceNode>()
  let endTime = 0
  let firstTime = 0
  let playbackStarted = false
  let animation = 0
  let lastEnded = Promise.resolve()
  let onAbort = () => {}
  const cancelled = new Promise<void>((resolve) => { onAbort = resolve })
  let onInterrupted = () => {}
  const interrupted = new Promise<void>((resolve) => { onInterrupted = resolve })
  const deviceError = () => new Error('A saída de áudio do aparelho foi interrompida.')
  let deviceLost = false
  const watchState = () => {
    if (context.state !== 'running') {
      deviceLost = true
      onInterrupted()
    }
  }

  function measure() {
    if (!playbackStarted && context.currentTime >= firstTime) {
      playbackStarted = true
      started()
    }
    analyser.getFloatTimeDomainData(waveform)
    const power = waveform.reduce((sum, sample) => sum + sample * sample, 0) / waveform.length
    setLevel(Math.max(0, Math.min(1, (Math.sqrt(power) - 0.012) * 7)))
    animation = requestAnimationFrame(measure)
  }

  signal.addEventListener('abort', onAbort, { once: true })
  context.addEventListener('statechange', watchState)
  try {
    signal.throwIfAborted()
    for await (const chunk of chunks) {
      signal.throwIfAborted()
      if (deviceLost || context.state !== 'running') throw deviceError()
      const wav = new DataView(chunk)
      const samples = (chunk.byteLength - 44) / 2
      const sampleRate = wav.getUint32(24, true)
      if (samples <= 0 || !Number.isInteger(samples) || sampleRate < 8_000 || sampleRate > 96_000) {
        throw new Error('O aparelho não conseguiu ler o áudio da Sofia.')
      }
      const audio = context.createBuffer(1, samples, sampleRate)
      const channel = audio.getChannelData(0)
      for (let index = 0; index < samples; index++) channel[index] = wav.getInt16(44 + index * 2, true) / 32768

      const source = context.createBufferSource()
      source.buffer = audio
      source.connect(analyser)
      sources.add(source)
      lastEnded = new Promise<void>((resolve) => {
        source.onended = () => {
          sources.delete(source)
          source.disconnect()
          resolve()
        }
      })
      const startTime = endTime > context.currentTime ? endTime : context.currentTime + STREAM_LEAD_SECONDS
      source.start(startTime)
      if (!endTime) {
        firstTime = startTime
        measure()
      }
      endTime = startTime + audio.duration
    }
    await Promise.race([lastEnded, cancelled, interrupted])
    signal.throwIfAborted()
    if (deviceLost || context.state !== 'running') throw deviceError()
  } finally {
    signal.removeEventListener('abort', onAbort)
    context.removeEventListener('statechange', watchState)
    cancelAnimationFrame(animation)
    for (const source of sources) {
      source.onended = null
      source.stop()
      source.disconnect()
    }
    analyser.disconnect()
    setLevel(0)
  }
}

function waveLevel(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  const rate = view.getUint32(24, true)
  const samples = Math.floor((buffer.byteLength - 44) / 2)
  return (seconds: number) => {
    const start = Math.min(samples, Math.max(0, Math.floor(seconds * rate)))
    const end = Math.min(samples, start + Math.floor(rate * 0.032))
    let power = 0
    for (let index = start; index < end; index += 4) {
      power += (view.getInt16(44 + 2 * index, true) / 32768) ** 2
    }
    return Math.max(0, Math.min(1, (Math.sqrt(power / Math.max(1, Math.ceil((end - start) / 4))) - 0.012) * 7))
  }
}

export async function playSpeechClip(
  player: HTMLAudioElement, buffer: ArrayBuffer, signal: AbortSignal, started: () => void,
  setLevel: (level: number) => void,
) {
  signal.throwIfAborted()
  const computeLevel = waveLevel(buffer)
  const url = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }))
  try {
    await new Promise<void>((resolve, reject) => {
      let frame = 0
      let timer = 0
      function finish(error?: unknown) {
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        player.removeEventListener('playing', playing)
        player.removeEventListener('timeupdate', progressed)
        player.removeEventListener('ended', ended)
        player.removeEventListener('error', failed)
        signal.removeEventListener('abort', aborted)
        setLevel(0)
        if (error) reject(error)
        else resolve()
      }
      const ended = () => finish()
      const aborted = () => finish(signal.reason)
      const failed = () => finish(new Error('O aparelho não conseguiu reproduzir o áudio da Sofia.'))
      const progressed = () => { if (player.currentTime > 0) clearTimeout(timer) }
      function measure() {
        setLevel(computeLevel(player.currentTime))
        frame = requestAnimationFrame(measure)
      }
      function playing() {
        started()
        measure()
      }
      player.src = url
      player.addEventListener('playing', playing, { once: true })
      player.addEventListener('timeupdate', progressed)
      player.addEventListener('ended', ended, { once: true })
      player.addEventListener('error', failed, { once: true })
      signal.addEventListener('abort', aborted, { once: true })
      timer = window.setTimeout(() =>
        finish(new Error('O áudio não iniciou. Toque em Ouvir resposta para liberar a reprodução.')), PLAYBACK_START_MS)
      void player.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          finish(new DOMException('O navegador bloqueou o áudio. Toque em Ouvir resposta para liberar a reprodução.', 'NotAllowedError'))
        } else if (!signal.aborted) {
          failed()
        }
      })
    })
  } finally {
    if (player.src === url) {
      player.pause()
      player.removeAttribute('src')
    }
    URL.revokeObjectURL(url)
  }
}
