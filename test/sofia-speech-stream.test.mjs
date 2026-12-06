import assert from 'node:assert/strict'
import test from 'node:test'
import { speakElevenLabs } from '../server/voice/elevenlabs.mjs'
import { speakWithRecovery } from '../server/voice/playback.mjs'

test('ElevenLabs audio is forwarded before the upstream response ends without losing partial samples', { timeout: 3_000 }, async (t) => {
  const first = Buffer.alloc(12_001, 17)
  const last = Buffer.alloc(999, 29)
  let upstream
  const body = new ReadableStream({ start(controller) { upstream = controller } })
  t.mock.method(globalThis, 'fetch', async () => new Response(body))

  let receivedFirst
  const firstFrame = new Promise((resolve) => { receivedFirst = resolve })
  const frames = []
  const streaming = speakElevenLabs('Teste de voz.', { voiceId: 'sample', apiKey: 'test' }, undefined, async (frame) => {
    assert.equal(frame.toString('ascii', 0, 4), 'RIFF')
    assert.equal(frame.readUInt32LE(24), 24_000)
    assert.equal(frame.readUInt32LE(40) % 2, 0)
    frames.push(frame.subarray(44))
    receivedFirst()
  })

  upstream.enqueue(first)
  await firstFrame
  assert.deepEqual(frames, [first.subarray(0, first.length - 1)])
  upstream.enqueue(last)
  upstream.close()
  await streaming
  assert.deepEqual(Buffer.concat(frames), Buffer.concat([first, last]))
})

test('a temporary provider error retries before switching voices', async () => {
  const audio = Buffer.from('voice')
  let attempts = 0
  const response = await speakWithRecovery({
    text: 'Olá.',
    credentials: () => ({ voiceId: 'voice', apiKey: 'key' }),
    speakLocally: () => assert.fail('The retry should recover without using local TTS'),
    speakRemotely: async () => {
      if (++attempts === 1) throw Object.assign(new Error('Service unavailable'), { retryable: true })
      return audio
    },
  })
  assert.equal(attempts, 2)
  assert.equal(response, audio)
})

test('voice falls back before the first frame but does not repeat already streamed audio', async () => {
  const frames = []
  const providerError = new Error('Provider unavailable')
  const base = {
    text: 'Olá.',
    credentials: () => ({ voiceId: 'voice', apiKey: 'key' }),
    onAudio: async (audio) => frames.push(audio),
    speakLocally: async (_text, _signal, send) => send('local'),
  }
  await speakWithRecovery({ ...base, speakRemotely: async () => { throw providerError } })
  assert.deepEqual(frames, ['local'])
  await assert.rejects(speakWithRecovery({ ...base, speakRemotely: async (_text, _credentials, _signal, send) => {
    await send('remote')
    throw providerError
  } }), providerError)
  assert.deepEqual(frames, ['local', 'remote'])
})
