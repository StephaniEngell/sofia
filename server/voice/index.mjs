import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { pcmWave } from './wave.mjs'

const MAX_PHRASE_LENGTH = 135
const PHRASE_PAUSE_SECONDS = 0.16
const sentences = new Intl.Segmenter('pt-BR', { granularity: 'sentence' })

export function speechPhrases(text) {
  const spoken = text.normalize('NFC')
    .replace(/~~~[\s\S]*?~~~|\x60\x60\x60[\s\S]*?\x60\x60\x60/g, ' ')
    .replace(/\[([^\]]+)\]\([^\s)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^[ \t]*(?:#{1,6}|[-*]|\d+[.)])\s+/gm, '')
    .replace(/[*_\x60]/g, '')
    .replace(/\bCodex\b/gi, 'Códex')
    .trim()
  const phrases = []
  let phrase = ''
  for (const { segment } of sentences.segment(spoken)) {
    const parts = segment.trim().split(/\s+/).filter(Boolean)
    for (const word of parts) {
      const next = [phrase, word].filter(Boolean).join(' ')
      if (phrase && next.length > MAX_PHRASE_LENGTH) {
        phrases.push(phrase)
        phrase = word
      } else {
        phrase = next
      }
    }
    if (phrase.length >= MAX_PHRASE_LENGTH * 0.60) {
      phrases.push(phrase)
      phrase = ''
    }
  }
  if (phrase) phrases.push(phrase)
  return phrases
}

function wav(waveforms, sampleRate) {
  const pause = Math.round(sampleRate * PHRASE_PAUSE_SECONDS)
  const samples = waveforms.reduce((total, waveform) => total + waveform.length, 0) + (
    Math.max(waveforms.length - 1, 0) * pause
  )
  const pcm = Buffer.alloc(samples * 2)
  let offset = 0
  for (const waveform of waveforms) {
    for (const value of waveform) {
      pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), offset)
      offset += 2
    }
    offset += pause * 2
  }
  return pcmWave(pcm, sampleRate)
}

export function createSpeech(dataDirectory) {
  const directory = join(dataDirectory, 'supertonic-3')
  let worker
  let sequence = 0
  let initializing
  let closed = false
  const pending = new Map()
  let queue = Promise.resolve()

  function request(phrase, signal) {
    signal?.throwIfAborted()
    if (closed) throw new Error('O aplicativo está encerrando.')
    if (!worker) {
      const activeWorker = new Worker(new URL('./worker.mjs', import.meta.url), {
        workerData: directory, execArgv: [],
      })
      worker = activeWorker
      activeWorker.on('message', ({ id, samples, sampleRate, error }) => {
        const task = pending.get(id)
        if (error) task?.reject(new Error(error))
        else task?.resolve({ samples, sampleRate })
      })
      activeWorker.on('error', (error) => {
        for (const task of pending.values()) task.reject(error)
      })
      activeWorker.on('exit', () => {
        if (worker === activeWorker) {
          worker = undefined
          initializing = undefined
        }
        for (const task of pending.values()) task.reject(new Error('O motor da voz foi encerrado.'))
      })
    }
    const activeWorker = worker
    const id = ++sequence
    const cancel = () => activeWorker.postMessage({ id, cancel: true })
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      signal?.addEventListener('abort', cancel, { once: true })
      activeWorker.postMessage({ id, phrase })
    }).finally(() => {
      pending.delete(id)
      signal?.removeEventListener('abort', cancel)
    })
  }

  function prepare() {
    initializing ??= request().catch((error) => {
      initializing = undefined
      if (!closed) console.error('[sofia] Falha ao carregar Supertonic:', error.message)
      throw new Error('O modelo de voz ainda não carregou no PC. Tente novamente.')
    })
    return initializing
  }

  function speak(text, signal, onAudio, trace) {
    const queued = trace?.start('tts_local_queue_ms')
    const result = queue.then(async () => {
      queued?.()
      signal?.throwIfAborted()
      const phrases = speechPhrases(text)
      if (!phrases.length) throw new Error('Esse texto não contém uma fala para reproduzir.')
      const ready = trace?.start('tts_local_ready_ms')
      const { sampleRate } = await prepare()
      ready?.()
      const rendered = []
      for (const phrase of phrases) {
        signal?.throwIfAborted()
        const { samples } = await request(phrase, signal)
        signal?.throwIfAborted()
        if (onAudio) await onAudio(wav([samples], sampleRate))
        else rendered.push(samples)
      }
      if (!onAudio) return wav(rendered, sampleRate)
    })
    queue = result.then(() => {}, () => {})
    return result
  }
  return {
    speak,
    async warm() {
      try { await access(join(directory, 'onnx', 'vector_estimator.onnx')) } catch { return }
      if (!closed) await prepare().catch(() => {})
    },
    close() {
      closed = true
      void worker?.terminate()
    },
  }
}
