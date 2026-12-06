import electron from 'electron'
import { chromium, devices } from '@playwright/test'
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { startSofiaServer } from '../server/index.mjs'
import { pcmWave } from '../server/voice/wave.mjs'

const { app, safeStorage } = electron
const SAMPLE_RATE = 48_000
const CAPTURE_MS = 2_650
const SAMPLE_COUNT = Number(process.env.SOFIA_BENCH_SAMPLES ?? 8)
const LOCAL_VOICE = process.env.SOFIA_BENCH_VOICE === 'local'
const INSTALLED_DATA = join(app.getPath('appData'), 'Sofia')

async function prepareBenchmark(directory) {
  const source = (await readFile('public/sofia-voice-preview.wav')).subarray(44)
  const recorded = Buffer.alloc(source.length * 2)
  for (let position = 0; position < source.length; position += 2) {
    const sample = source.readInt16LE(position)
    recorded.writeInt16LE(sample, position * 2)
    recorded.writeInt16LE(sample, position * 2 + 2)
  }
  const microphone = join(directory, 'microphone.wav')
  await writeFile(microphone, pcmWave(recorded, SAMPLE_RATE))
  if (!LOCAL_VOICE) {
    await copyFile(join(INSTALLED_DATA, 'voice-settings.json'), join(directory, 'voice-settings.json'))
  }
  for (const folder of ['onnx', 'voice_styles']) {
    const installed = join(INSTALLED_DATA, 'supertonic-3', folder)
    const target = join(directory, 'supertonic-3', folder)
    const assets = await readdir(installed, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    await mkdir(target, { recursive: true })
    for (const file of assets) {
      if (!file.isFile()) continue
      const source = join(installed, file.name)
      const path = join(target, file.name)
      await link(source, path).catch((error) => {
        if (error.code !== 'EXDEV') throw error
        return copyFile(source, path)
      })
    }
  }
  const vault = join(directory, 'Vault')
  await mkdir(vault)
  for (let index = 0; index < 16; index++) {
    await writeFile(join(vault, 'Note-' + index + '.md'), '# Agenda\nReunião fictícia na terça.\n'.repeat(20))
  }
  await writeFile(join(directory, 'memory.json'), JSON.stringify({ vault, profile: 'Note-0.md' }))
  return microphone
}

app.setName('Sofia')
const temp = await realpath(tmpdir())
const directory = await mkdtemp(join(temp, 'sofia-voice-benchmark-'))
app.setPath('userData', directory)
async function removeBenchmark() {
  const destination = await realpath(directory)
  if (dirname(destination) === temp && basename(destination).startsWith('sofia-voice-benchmark-')) {
    await rm(destination, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
try {
  if (!LOCAL_VOICE) await copyFile(join(INSTALLED_DATA, 'Local State'), join(directory, 'Local State'))
} catch (error) {
  await removeBenchmark()
  throw error
}

app.whenReady().then(async () => {
  let browser, server
  let exitCode = 0
  try {
    if (!Number.isInteger(SAMPLE_COUNT) || SAMPLE_COUNT < 1 || SAMPLE_COUNT > 100) {
      throw new Error('SOFIA_BENCH_SAMPLES precisa estar entre 1 e 100.')
    }
    const microphone = await prepareBenchmark(directory)
    const speechDirectory = process.env.SOFIA_BENCH_SPEECH_DIR ||
      join(process.env.LOCALAPPDATA, 'Programs', 'sofia', 'resources', 'speech')
    server = await startSofiaServer({
      files: resolve('dist'), dataDirectory: directory, speechDirectory, voiceStorage: safeStorage,
    })
    browser = await chromium.launch({
      args: [
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
        '--use-file-for-fake-audio-capture=' + microphone, '--disable-webgl',
      ],
    })
    const context = await browser.newContext({ ...devices['Pixel 7'], permissions: ['microphone'] })
    await context.route('https://fonts.googleapis.com/**', (route) => route.abort())
    await context.addCookies([{ url: server.origin, name: 'sofia_session', value: server.ownerToken, httpOnly: true }])
    const page = await context.newPage()
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' })
    await page.getByText('Ponte conectada').waitFor({ timeout: 20_000 })
    const stats = async () => {
      const response = await context.request.get(server.origin + '/api/performance')
      if (!response.ok()) throw new Error('O servidor de teste não devolveu o relatório.')
      return response.json()
    }
    const idle = page.getByRole('status').filter({ hasText: 'Em espera' })
    for (let index = 0; index < SAMPLE_COUNT; index++) {
      await idle.waitFor({ timeout: 60_000 })
      if (index > 0) {
        // Reset the browser's last-reply audio cache while keeping the same conversation.
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByText('Ponte conectada').waitFor({ timeout: 20_000 })
      }
      await page.getByRole('button', { name: 'Falar com a Sofia', exact: true }).tap()
      const finish = page.getByRole('button', { name: 'Concluir gravação', exact: true })
      await finish.waitFor({ timeout: 10_000 })
      await new Promise((done) => setTimeout(done, CAPTURE_MS))
      await finish.tap()
      const waitUntil = performance.now() + 45_000
      let result
      do {
        result = await stats()
        if (result.playbackCount > index) break
        const alerts = await page.getByRole('alert').allTextContents()
        if (alerts.length) throw new Error(alerts.join(' '))
        await new Promise((done) => setTimeout(done, 150))
      } while (performance.now() < waitUntil)
      if (result.playbackCount === index) throw new Error('A resposta falada não iniciou a tempo.')
      if (!LOCAL_VOICE && !result.recent.at(-1).stages.tts_provider_ttfb_ms) {
        throw new Error('O benchmark remoto exige a voz do ElevenLabs configurada no aplicativo.')
      }
      console.log(JSON.stringify({ sample: index + 1, ...result.recent.at(-1) }))
    }
    console.log(JSON.stringify(await stats()))
  } catch (error) {
    exitCode = 1
    console.error(error.message)
  } finally {
    await browser?.close()
    await server?.close()
    await rm(join(directory, 'voice-settings.json'), { force: true })
    await rm(join(directory, 'Local State'), { force: true }).catch(() => {})
    await removeBenchmark()
    app.exit(exitCode)
  }
})
