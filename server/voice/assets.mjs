import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const REVISION = 'aafc6e32416a594460b32413efc49d7fe4ce6d46'
const MODEL_ORIGIN = 'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/' + REVISION
const FILES = {
  'onnx/tts.json': [8253, '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'],
  'onnx/unicode_indexer.json': [277676, '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f'],
  'onnx/duration_predictor.onnx': [3700147, 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'],
  'onnx/text_encoder.onnx': [36416150, 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'],
  'onnx/vector_estimator.onnx': [256534781, '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c'],
  'onnx/vocoder.onnx': [101424195, '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba'],
  'voice_styles/F2.json': [292423, '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6'],
}

async function hasIntegrity(path, length, signature) {
  const info = await stat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (info?.size !== length) return false
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(path)) digest.update(bytes)
  return digest.digest('hex') === signature
}

async function ensureFile(directory, name, [length, signature]) {
  const path = join(directory, name)
  if (await hasIntegrity(path, length, signature)) return
  const source = MODEL_ORIGIN + '/' + name + '?download=true'
  const target = path + '.' + randomUUID() + '.part'
  await mkdir(dirname(path), { recursive: true })
  try {
    const signal = AbortSignal.timeout(20 * 60 * 1000)
    const response = await fetch(source, { signal })
    if (!response.ok || !response.body) throw new Error('Download da voz: HTTP ' + response.status)
    const digest = createHash('sha256')
    let downloaded = 0
    const check = new Transform({
      transform(bytes, _encoding, callback) {
        downloaded += bytes.length
        if (downloaded > length) return callback(new Error('Tamanho inesperado em ' + name))
        digest.update(bytes)
        callback(null, bytes)
      },
    })
    await pipeline(response.body, check, createWriteStream(target), { signal })
    if (downloaded !== length || digest.digest('hex') !== signature) {
      throw new Error('Falha na verificação de integridade de ' + name)
    }
    await rename(target, path)
  } finally {
    await rm(target, { force: true })
  }
}

export async function prepareVoiceAssets(directory) {
  const results = await Promise.allSettled(
    Object.entries(FILES).map(([name, trust]) => ensureFile(directory, name, trust)),
  )
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
}
