import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pcmWave } from './wave.mjs'

const JESSICA_VOICE_ID = 'cgSgspJ2msm6clMCkdW9'
const SAMPLE_RATE = 24_000
const STREAM_FRAME_BYTES = Math.round(SAMPLE_RATE * 0.16) * 2
const MAX_OUTPUT_BYTES = SAMPLE_RATE * 2 * 600

export function createVoiceSettings(directory, storage) {
  const file = join(directory, 'voice-settings.json')
  let settings = null
  try { settings = JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
    if (error.code !== 'ENOENT') console.error('[sofia] Falha ao carregar as configurações de voz.')
  }
  return {
    status() {
      return {
        available: Boolean(storage?.isEncryptionAvailable()),
        enabled: Boolean(settings),
        voiceId: settings?.voiceId ?? JESSICA_VOICE_ID,
      }
    },
    save(input) {
      if (!storage?.isEncryptionAvailable()) throw new Error('O Windows não está disponível para proteger a chave da voz.')
      if (input?.local === true) {
        rmSync(file, { force: true })
        settings = null
        return
      }
      const voiceId = typeof input?.voiceId === 'string' ? input.voiceId.trim() : ''
      const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : ''
      if (!/^[A-Za-z0-9_-]{6,100}$/.test(voiceId)) throw new Error('Digite o ID da voz do ElevenLabs.')
      if (!/^[A-Za-z0-9_-]{20,200}$/.test(apiKey)) throw new Error('Digite uma chave de API do ElevenLabs.')
      const next = { voiceId, key: storage.encryptString(apiKey).toString('base64') }
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      settings = next
    },
    credentials() {
      if (!settings) return null
      try {
        return { voiceId: settings.voiceId, apiKey: storage.decryptString(Buffer.from(settings.key, 'base64')) }
      } catch {
        throw new Error('Abra Voz no PC e salve novamente a chave do ElevenLabs.')
      }
    },
  }
}

export async function speakElevenLabs(text, { voiceId, apiKey }, signal, onAudio, trace) {
  const timeout = AbortSignal.timeout(60_000)
  const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout
  const address = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=pcm_24000`
  const headersReceived = trace?.start('tts_provider_ttfb_ms')
  const response = await fetch(address, {
    method: 'POST', redirect: 'error', signal: requestSignal,
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_v3', language_code: 'pt' }),
  }).catch(() => {
    signal?.throwIfAborted()
    throw Object.assign(new Error('A Sofia não conseguiu se conectar ao ElevenLabs.'), { retryable: true })
  }).finally(() => headersReceived?.())
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Object.assign(new Error(`O ElevenLabs recusou a geração de voz (${response.status}). Confira a chave, o ID da voz e o saldo no ElevenLabs.`), {
      retryable: response.status === 408 || response.status === 429 || response.status >= 500,
    })
  }
  let size = 0
  const parts = []
  let pending = Buffer.alloc(0)
  for await (const bytes of response.body) {
    size += bytes.length
    if (size > MAX_OUTPUT_BYTES) throw new Error('O áudio do ElevenLabs ultrapassou o limite de reprodução.')
    if (!onAudio) {
      parts.push(bytes)
      continue
    }
    pending = Buffer.concat([pending, bytes])
    if (pending.length >= STREAM_FRAME_BYTES) {
      // The provider may split a 16-bit sample across HTTP chunks.
      const frameLength = pending.length - pending.length % 2
      await onAudio(pcmWave(pending.subarray(0, frameLength), SAMPLE_RATE))
      pending = pending.subarray(frameLength)
    }
  }
  if (!size || size % 2) throw new Error('O ElevenLabs retornou um áudio inválido.')
  if (!onAudio) return pcmWave(Buffer.concat(parts, size), SAMPLE_RATE)
  if (pending.length) await onAudio(pcmWave(pending, SAMPLE_RATE))
}
