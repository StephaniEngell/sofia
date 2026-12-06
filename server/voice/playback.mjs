import { setTimeout as delay } from 'node:timers/promises'
import { speakElevenLabs } from './elevenlabs.mjs'
import { speechPhrases } from './index.mjs'

const FIRST_FRAME_TIMEOUT_MS = 8_000
const RETRY_DELAY_MS = 300

export async function speakWithRecovery({ text, signal, onAudio, credentials, speakLocally, speakRemotely = speakElevenLabs, trace }) {
  let provider
  try { provider = credentials() } catch (error) {
    signal?.throwIfAborted()
    console.warn('[sofia] Credencial de voz indisponível:', error.message)
  }
  if (!provider) return speakLocally(text, signal, onAudio, trace)

  const spoken = speechPhrases(text).join(' ')
  if (!spoken) throw new Error('Esse texto não contém uma fala para reproduzir.')

  let forwarded = false
  for (let attempt = 0; attempt < 2; attempt++) {
    const startup = new AbortController()
    const timeout = onAudio ? setTimeout(() => startup.abort(), FIRST_FRAME_TIMEOUT_MS) : undefined
    const remoteSignal = signal ? AbortSignal.any([signal, startup.signal]) : startup.signal
    const forward = onAudio ? async (audio) => {
      clearTimeout(timeout)
      forwarded = true
      await onAudio(audio)
    } : undefined
    try {
      return await speakRemotely(spoken, provider, remoteSignal, forward, trace)
    } catch (error) {
      signal?.throwIfAborted()
      if (forwarded) throw error
      if (!attempt && error.retryable && !startup.signal.aborted) {
        await delay(RETRY_DELAY_MS, undefined, { signal })
        continue
      }
      console.warn('[sofia] ElevenLabs indisponível. Usando a voz local:', error.message)
      break
    } finally {
      clearTimeout(timeout)
    }
  }
  return speakLocally(text, signal, onAudio, trace)
}
