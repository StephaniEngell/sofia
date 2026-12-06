import { chromium, devices, expect, test } from '@playwright/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startSofiaServer } from '../server/index.mjs'
import { modelForTopic } from '../server/model-routing.mjs'
import { pcmWave } from '../server/voice/wave.mjs'

const turns = [
  { question: 'Sofia, você está me ouvindo?', answer: 'Estou te ouvindo direitinho.', label: 'gpt-6-luna · médio' },
  { question: 'Vamos investigar um bug no áudio?', answer: 'Sim, quando o áudio parou de tocar?', label: 'gpt-6.2-sol · ultra' },
]
const CAPTURE_MS = 800
const MICROPHONE_RATE = 48_000
const VOICE_RATE = 24_000
const REPLY_SECONDS = 1

function makeTone(sampleRate, seconds) {
  const samples = sampleRate * seconds
  const pcm = Buffer.alloc(samples * 2)
  for (let index = 0; index < samples; index++) {
    pcm.writeInt16LE(Math.round(6_000 * Math.sin(2 * Math.PI * 440 * index / sampleRate)), index * 2)
  }
  return pcm
}

test('plays both mobile microphone replies after a temporary voice failure', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'sofia-e2e-'))
  const microphoneFile = join(dataDirectory, 'microphone.wav')
  const voicePcm = makeTone(VOICE_RATE, REPLY_SECONDS)
  const modeByQuestion = []
  const synthesisAttempts = []
  let captured = 0
  let browser
  let server

  const provider = mock.method(globalThis, 'fetch', async (url, options) => {
    expect(new URL(url).hostname).toBe('api.elevenlabs.io')
    const { text } = JSON.parse(options.body)
    synthesisAttempts.push(text)
    if (text === turns[1].answer && synthesisAttempts.length === 2) {
      return new Response(null, { status: 503 })
    }
    return new Response(voicePcm)
  })

  try {
    await writeFile(microphoneFile, pcmWave(makeTone(MICROPHONE_RATE, 2), MICROPHONE_RATE))
    server = await startSofiaServer({
      files: 'dist',
      dataDirectory,
      voiceStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value),
        decryptString: (value) => value.toString(),
      },
      transcribe: async (wave) => {
        expect(wave.toString('ascii', 0, 4)).toBe('RIFF')
        expect(wave.readUInt32LE(24)).toBe(16_000)
        expect(wave.readUInt32LE(40)).toBeGreaterThan(0)
        return turns[captured++].question
      },
      handleAsk: async ({ history, voice, topic, onModelSelected }) => {
        const question = history.at(-1).text
        onModelSelected(modelForTopic(topic))
        modeByQuestion.push({ question, voice })
        return turns.find((turn) => turn.question === question).answer
      },
    })
    browser = await chromium.launch({
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--use-file-for-fake-audio-capture=' + microphoneFile,
        '--disable-webgl',
      ],
    })
    const context = await browser.newContext({
      ...devices['Pixel 7'],
      permissions: ['microphone'],
    })
    await context.addCookies([{
      url: server.origin, name: 'sofia_session', value: server.ownerToken, httpOnly: true,
    }])
    const settings = await context.request.post(server.origin + '/api/voice/settings', {
      headers: { Origin: server.origin },
      data: { voiceId: 'fixture-voice', apiKey: 'fixture-voice-key-for-tests' },
    })
    await expect(settings).toBeOK()

    const page = await context.newPage()
    await page.addInitScript(() => {
      window.completedVoiceSeconds = 0
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (when, ...args) {
        // OfflineAudioContext also uses buffer sources when preparing the recording.
        if (this.context instanceof AudioContext && this.buffer) {
          const duration = this.buffer.duration
          const startsAt = Math.max(when ?? 0, this.context.currentTime)
          this.addEventListener('ended', () => {
            const elapsed = this.context.currentTime - startsAt
            if (elapsed >= duration - 0.01) window.completedVoiceSeconds += duration
          }, { once: true })
        }
        return start.call(this, when, ...args)
      }
    })
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Ponte conectada')).toBeVisible({ timeout: 12_000 })
    await expect(page.getByRole('button', { name: 'Ler respostas a mensagens digitadas' }))
      .toHaveAttribute('aria-pressed', 'false')
    const chat = page.getByRole('log')
    const voiceStatus = page.getByRole('status')

    for (const [index, { question, answer, label }] of turns.entries()) {
      await test.step(question, async () => {
        await page.getByRole('button', { name: 'Falar com a Sofia', exact: true }).tap()
        const finishRecording = page.getByRole('button', { name: 'Concluir gravação', exact: true })
        await expect(finishRecording).toBeEnabled()
        // Give the real MediaRecorder time to capture enough samples for the speech filter.
        await delay(CAPTURE_MS)
        await finishRecording.tap()
        await Promise.all([
          expect(chat.getByText(question, { exact: true })).toBeVisible(),
          expect(chat.getByText(answer, { exact: true })).toBeVisible(),
          expect(chat.getByText(label, { exact: true })).toBeVisible(),
          expect.poll(() => page.evaluate(() => window.completedVoiceSeconds))
            .toBeCloseTo((index + 1) * REPLY_SECONDS),
        ])
        await expect(voiceStatus).toHaveText('Em espera')
        await expect(chat.getByRole('alert')).toHaveCount(0)
      })
    }

    expect(captured).toBe(2)
    expect(modeByQuestion).toEqual(turns.map(({ question }) => ({ question, voice: true })))
    expect(synthesisAttempts).toEqual([turns[0].answer, turns[1].answer, turns[1].answer])
    await expect.poll(async () => {
      const response = await context.request.get(server.origin + '/api/performance')
      return (await response.json()).playbackCount
    }).toBe(turns.length)
    const profile = await (await context.request.get(server.origin + '/api/performance')).json()
    expect(profile.traceCount).toBe(turns.length)
    for (const stage of ['stt_server_ms', 'voice_end_to_end_ms', 'tts_provider_ttfb_ms', 'playback_start_ms']) {
      expect(profile.percentiles[stage].count).toBe(turns.length)
    }
    expect(JSON.stringify(profile)).not.toContain(turns[0].question)
    await page.locator('summary').filter({ hasText: /^Voz da Sofia$/ }).tap()
    await page.getByText('Tempo da última resposta', { exact: true }).tap()
    await expect(page.getByText('Total até iniciar o áudio')).toBeVisible()
    await expect(page.getByText('Transcrição', { exact: true })).toBeVisible()
  } finally {
    provider.mock.restore()
    await browser?.close()
    await server?.close()
    await rm(dataDirectory, { recursive: true, force: true })
  }
})
