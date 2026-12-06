import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { playSpeechClip, playSpeechStream, readSpeech, unlockSpeechPlayer } from './speechPlayer'
import { reportVoicePerformance, voiceTraceHeader, type VoicePerformance } from './voicePerformance'

const MAX_SPOKEN_CHARACTERS = 3800
const MAX_REPLAY_BYTES = 8 * 1024 * 1024
const MIC_WINDOW_MS = 18_000
const MAX_VOICE_WAIT_MS = 25_000
const MIN_SPEECH_LEVEL = 0.009
const SPEECH_PAUSE_MS = 1_300

type Capture = {
  recorder: MediaRecorder
  stream: MediaStream
  timer: number
  stopMonitoring?: () => void
  cancelled: boolean
  trace: VoicePerformance
  lastSpeechAt?: number
}

function microphoneError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Acesso ao microfone bloqueado. Permita o microfone nas configurações do site ou do aparelho e tente de novo.'
    }
    if (error.name === 'NotFoundError') return 'Nenhum microfone foi encontrado neste aparelho.'
    if (error.name === 'NotReadableError') return 'O microfone não pôde ser aberto. Verifique a entrada de áudio do aparelho.'
  }
  return 'Não foi possível iniciar a gravação. Tente novamente.'
}

export function useSpeech(reportError: (message: string) => void) {
  const player = useRef<HTMLAudioElement>(null)
  const audioContext = useRef<AudioContext>(null)
  const replay = useRef<{ text: string; audio: ArrayBuffer[] } | null>(null)
  const request = useRef<AbortController>(null)
  const activeLine = useRef('')
  const recording = useRef<Capture | null>(null)
  const micStarting = useRef(false)
  const [speaking, setSpeaking] = useState(false)
  const [preparingVoice, setPreparingVoice] = useState(false)
  const [openingMicrophone, setOpeningMicrophone] = useState(false)
  const [listening, setListening] = useState(false)
  const [transcribing, setTranscribing] = useState(false)

  const prepare = useCallback(() => {
    player.current ??= new Audio()
    player.current.setAttribute('playsinline', '')
    unlockSpeechPlayer(player.current)
    try {
      audioContext.current ??= new AudioContext()
      if (audioContext.current.state !== 'running') void audioContext.current.resume().catch(() => {})
    } catch { /* The audio element can still play where Web Audio is unavailable. */ }
  }, [])

  const stop = useCallback(() => {
    request.current?.abort()
    request.current = null
    player.current?.pause()
    useStore.getState().setLevel(0)
    setSpeaking(false)
    setPreparingVoice(false)
  }, [])

  const say = useCallback(async (text: string, userGesture = false, preview = false, trace?: VoicePerformance) => {
    const line = text.slice(0, MAX_SPOKEN_CHARACTERS)
    if (request.current && !request.current.signal.aborted && activeLine.current === line) {
      if (userGesture) prepare()
      return
    }
    stop()
    if (userGesture) prepare()
    if (!player.current) return
    const output = player.current
    const controller = new AbortController()
    request.current = controller
    activeLine.current = line
    setPreparingVoice(true)
    const cached = replay.current?.text === line ? replay.current.audio : undefined
    let playbackStarted = false
    const voiceRequested = performance.now()
    let firstFrameAt: number | undefined
    const started = () => {
      if (!playbackStarted && trace) {
        const now = performance.now()
        if (firstFrameAt !== undefined) trace.stages.playback_start_ms = now - firstFrameAt
        if (trace.stoppedAt !== undefined) trace.stages.voice_end_to_end_ms = now - trace.stoppedAt
        const context = audioContext.current
        if (context?.state === 'running') {
          trace.stages.playback_output_estimate_ms = (context.baseLatency + (context.outputLatency || 0)) * 1000
        }
        reportVoicePerformance(trace)
      }
      playbackStarted = true
      if (request.current === controller) {
        setPreparingVoice(false)
        setSpeaking(true)
      }
    }
    const setLevel = (level: number) => {
      if (request.current === controller) useStore.getState().setLevel(level)
    }

    async function playAttempt(useAudioElement: boolean) {
      const attempt = new AbortController()
      const signal = AbortSignal.any([controller.signal, attempt.signal])
      const startWait = () => window.setTimeout(() => {
        attempt.abort(new Error('A voz demorou para gerar. Toque em Ouvir resposta para tentar de novo.'))
      }, MAX_VOICE_WAIT_MS)
      let wait = startWait()
      const audio: ArrayBuffer[] = []
      let bytes = 0
      try {
        let chunks: AsyncIterable<ArrayBuffer> | ArrayBuffer[]
        if (cached) {
          chunks = cached
        } else {
          const response = await fetch('/api/speak', {
            method: 'POST', headers: {
              'Content-Type': 'application/json', Accept: 'application/x-ndjson', ...voiceTraceHeader(trace),
            },
            body: JSON.stringify(preview ? { preview } : { text: line }),
            signal,
          })
          if (trace) trace.stages.tts_browser_ttfb_ms ??= performance.now() - voiceRequested
          if (!response.ok) throw new Error((await response.json()).error)
          chunks = readSpeech(response)
        }
        async function* collectAudio() {
          for await (const chunk of chunks) {
            if (trace && firstFrameAt === undefined) {
              firstFrameAt = performance.now()
              trace.stages.tts_first_frame_client_ms = firstFrameAt - voiceRequested
            }
            clearTimeout(wait)
            bytes += chunk.byteLength
            if (!cached && bytes <= MAX_REPLAY_BYTES) audio.push(chunk)
            yield chunk
            wait = startWait()
          }
          clearTimeout(wait)
        }

        const context = audioContext.current
        if (!useAudioElement && context?.state === 'running') {
          await playSpeechStream(context, collectAudio(), signal, started, setLevel)
        } else {
          for await (const chunk of collectAudio()) {
            await playSpeechClip(output, chunk, signal, started, setLevel)
          }
        }
        if (!bytes) throw new Error('A Sofia não enviou áudio para essa resposta.')
        if (!cached && bytes <= MAX_REPLAY_BYTES) replay.current = { text: line, audio }
      } finally {
        clearTimeout(wait)
        attempt.abort()
      }
    }

    try {
      try {
        await playAttempt(false)
      } catch (error) {
        controller.signal.throwIfAborted()
        if (playbackStarted || (error instanceof DOMException && error.name === 'NotAllowedError')) throw error
        await playAttempt(true)
      }
    } catch (error) {
      if (!controller.signal.aborted) reportError(error instanceof Error ? error.message : 'A voz não pôde ser reproduzida.')
    } finally {
      if (trace && !playbackStarted) reportVoicePerformance(trace)
      if (request.current === controller) {
        request.current = null
        setSpeaking(false)
        setPreparingVoice(false)
      }
    }
  }, [prepare, reportError, stop])

  const listen = useCallback(async (onText: (text: string, trace: VoicePerformance) => void) => {
    if (micStarting.current || transcribing) return
    if (recording.current?.recorder.state === 'recording') {
      stopRecording(recording.current)
      prepare()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      reportError('A gravação precisa do aplicativo da Sofia no PC ou de um navegador compatível no link HTTPS.')
      return
    }

    micStarting.current = true
    setOpeningMicrophone(true)
    stop()
    const micRequested = performance.now()
    let stream: MediaStream | undefined
    try {
      prepare()
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } })
      const recorder = new MediaRecorder(stream)
      const trace = { id: crypto.randomUUID(), stages: { microphone_open_ms: performance.now() - micRequested } }
      const capture: Capture = { recorder, stream, timer: 0, cancelled: false, trace }
      recording.current = capture
      const parts: Blob[] = []
      recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data) }
      recorder.onerror = () => {
        capture.cancelled = true
        reportError('A gravação foi interrompida. Verifique se o microfone ainda está conectado.')
      }
      recorder.onstop = () => {
        clearTimeout(capture.timer)
        capture.stopMonitoring?.()
        capture.stream.getTracks().forEach((track) => track.stop())
        recording.current = null
        setListening(false)
        const context = audioContext.current
        if (context && context.state !== 'running') void context.resume().catch(() => {})
        if (capture.cancelled) return
        if (!parts.length) {
          reportError('O microfone não captou áudio. Tente falar novamente.')
          return
        }
        const finalized = performance.now()
        capture.trace.stoppedAt ??= finalized
        capture.trace.stages.recording_finalize_ms = finalized - capture.trace.stoppedAt
        setTranscribing(true)
        void import('./transcription').then(({ transcribeAudio }) =>
          transcribeAudio(new Blob(parts, { type: recorder.mimeType }), capture.trace),
        ).then((text) => {
          if (text) onText(text, capture.trace)
          else {
            reportVoicePerformance(capture.trace)
            reportError('Não consegui distinguir a fala. Toque no microfone e diga a frase de novo.')
          }
        }).catch((error: unknown) => {
          reportVoicePerformance(capture.trace)
          reportError(error instanceof Error ? error.message : 'O áudio não pôde ser transcrito.')
        }).finally(() => setTranscribing(false))
      }
      recorder.start()
      void import('./transcription').catch(() => {})
      setListening(true)
      capture.stopMonitoring = stopAfterPause(capture)
      capture.timer = window.setTimeout(() => {
        if (recorder.state === 'recording') stopRecording(capture)
      }, MIC_WINDOW_MS)
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop())
      recording.current = null
      reportError(microphoneError(error))
    } finally {
      micStarting.current = false
      setOpeningMicrophone(false)
    }
  }, [prepare, reportError, stop, transcribing])

  useEffect(() => () => {
    stop()
    if (recording.current) {
      recording.current.cancelled = true
      if (recording.current.recorder.state === 'recording') recording.current.recorder.stop()
    }
    player.current?.removeAttribute('src')
    void audioContext.current?.close().catch(() => {})
    audioContext.current = null
  }, [stop])

  return { prepare, stop, say, listen, openingMicrophone, listening, speaking, preparingVoice, transcribing }
}

function stopRecording(capture: Capture) {
  const stoppedAt = performance.now()
  capture.trace.stoppedAt = stoppedAt
  if (capture.lastSpeechAt !== undefined) capture.trace.stages.endpointing_ms = stoppedAt - capture.lastSpeechAt
  capture.recorder.stop()
}

function stopAfterPause(capture: Capture) {
  try {
    const context = new AudioContext()
    const source = context.createMediaStreamSource(capture.stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let voicedFrames = 0
    void context.resume().catch(() => {})
    const timer = window.setInterval(() => {
      if (context.state !== 'running' || capture.recorder.state !== 'recording') return
      analyser.getFloatTimeDomainData(samples)
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length)
      const now = performance.now()
      if (rms > MIN_SPEECH_LEVEL) {
        voicedFrames++
        capture.lastSpeechAt = now
      }
      if (voicedFrames >= 3 && now - (capture.lastSpeechAt ?? now) > SPEECH_PAUSE_MS) stopRecording(capture)
    }, 65)
    return () => {
      clearInterval(timer)
      void context.close().catch(() => {})
    }
  } catch {
    // The recorder can still be stopped by the button or its deadline.
  }
}
