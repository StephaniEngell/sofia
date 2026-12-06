import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import AdmZip from 'adm-zip'

const MODEL = {
  file: 'ggml-base-q5_1.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin',
  hash: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898',
}
const RUNTIME = {
  file: 'whisper-blas-bin-x64-v1.8.6.zip',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.6/whisper-blas-bin-x64.zip',
  hash: '12e6681d267b1b3bdb41ac4c0107e7cd4830d27f02f67adee3581ef55be8c3fb',
}
const RUNTIME_FILES = [
  'whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml-blas.dll',
  'libopenblas.dll', 'SDL2.dll',
]

async function verifiedAsset(directory, asset) {
  const destination = join(directory, asset.file)
  const verify = (data) => createHash('sha256').update(data).digest('hex') === asset.hash
  const existing = await readFile(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (existing && verify(existing)) return existing
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`O download de ${asset.file} falhou (${response.status}).`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!verify(bytes)) throw new Error(`Falha de integridade em ${asset.file}.`)
  await writeFile(destination, bytes)
  return bytes
}

export async function prepareSpeech(staging) {
  const cache = join(process.env.APPDATA ?? homedir(), 'Sofia', 'speech')
  const resources = join(staging, 'speech')
  const release = join(resources, 'runtime', 'Release')
  await Promise.all([mkdir(cache, { recursive: true }), mkdir(release, { recursive: true })])
  const [model, runtime] = await Promise.all([verifiedAsset(cache, MODEL), verifiedAsset(cache, RUNTIME)])
  const archive = new AdmZip(runtime)
  const entries = archive.getEntries()
  await Promise.all([
    writeFile(join(resources, MODEL.file), model),
    ...RUNTIME_FILES.map((file) => {
      const entry = entries.find((candidate) => !candidate.isDirectory && candidate.entryName === 'Release/' + file)
      if (!entry) throw new Error(`Arquivo ${file} ausente no pacote Whisper.`)
      return writeFile(join(release, file), entry.getData())
    }),
  ])
  return resources
}
