import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'

const BINARY_VERSION = '2026.12.0'
const WINDOWS_FILE = 'cloudflared-windows-amd64.exe'
const WINDOWS_SHA256 = 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba'

async function getExecutable(directory) {
  if (process.env.SOFIA_CLOUDFLARED) return process.env.SOFIA_CLOUDFLARED
  if (process.platform !== 'win32' || process.arch !== 'x64') return 'cloudflared'

  const filename = join(directory, WINDOWS_FILE)
  const verify = (bytes) => createHash('sha256').update(bytes).digest('hex') === WINDOWS_SHA256
  const local = await readFile(filename).catch(() => null)
  if (local && verify(local)) return filename

  const response = await fetch('https://github.com/cloudflare/cloudflared/releases/download/' +
    BINARY_VERSION + '/' + WINDOWS_FILE, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error('Não foi possível baixar o conector HTTPS.')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!verify(bytes)) throw new Error('O conector HTTPS não passou na verificação de integridade.')
  const pending = filename + '.download'
  await writeFile(pending, bytes)
  await rename(pending, filename)
  return filename
}

export function createMobileTunnel({ directory, egress }) {
  let processHandle
  const configured = egress ? new URL(egress) : null
  if (configured && configured.protocol !== 'https:') throw new Error('O acesso móvel exige uma URL HTTPS.')
  let origin = configured?.origin ?? ''
  let request = null

  return {
    get origin() { return origin },
    start(localOrigin) {
      if (origin) return Promise.resolve(origin)
      if (request) return request
      request = (async () => {
        const file = await getExecutable(directory)
        return new Promise((resolve, reject) => {
          let output = ''
          let candidate = ''
          const child = spawn(file, ['tunnel', '--protocol', 'http2', '--url', localOrigin, '--no-autoupdate'], {
            windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
          })
          processHandle = child
          const timeout = setTimeout(() => {
            child.kill()
            reject(new Error('O serviço HTTPS demorou para criar o link. Tente novamente.'))
          }, 35_000)
          function read(chunk) {
            output = (output + chunk).slice(-4000)
            const match = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
            if (match) candidate = match[0]
            if (candidate && !origin && output.includes('Registered tunnel connection')) {
              origin = candidate
              clearTimeout(timeout)
              resolve(origin)
            }
          }
          child.stdout.on('data', read)
          child.stderr.on('data', read)
          child.once('error', () => {
            clearTimeout(timeout)
            reject(new Error('Não foi possível iniciar o conector HTTPS.'))
          })
          child.once('close', (code) => {
            clearTimeout(timeout)
            if (!origin && code) {
              const errors = output.split('\n').filter((line) => /\bERR\b|failed|error/i.test(line))
              console.error('[sofia] HTTPS connector exited:', code, errors.at(-1)?.trim() ?? '')
            }
            origin = ''
            processHandle = undefined
            reject(new Error('O conector HTTPS foi encerrado. Tente gerar o link novamente.'))
          })
        })
      })().finally(() => { request = null })
      return request
    },
    close() { processHandle?.kill() },
  }
}
