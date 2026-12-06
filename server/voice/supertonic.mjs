import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ort from 'onnxruntime-node'
import { prepareVoiceAssets } from './assets.mjs'

const VOICE_STYLE = 'F2'
const DENOISING_STEPS = 8
const SPEECH_SPEED = 1.03
const MAX_PHRASE_SECONDS = 24

function filledMask(shape) {
  return new ort.Tensor('float32', new Float32Array(shape.at(-1)).fill(1), shape)
}

function normalNoise(length) {
  return Float32Array.from({ length }, () =>
    Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) * Math.cos(2 * Math.PI * Math.random()),
  )
}

function encode(text, index) {
  const normalized = text.normalize('NFKD')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, ', ')
    .replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  const punctuated = /[.!?…]$/.test(normalized) ? normalized : normalized + '.'
  const ids = Array.from('<pt>' + punctuated + '</pt>', (character) => index[character.codePointAt(0)])
    .filter((id) => Number.isInteger(id) && id >= 0)
  return new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length])
}

export async function loadSupertonic(directory) {
  await prepareVoiceAssets(directory)
  const model = (name) => join(directory, 'onnx', name)
  const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
  const [config, index, style] = await Promise.all([
    readJson(model('tts.json')), readJson(model('unicode_indexer.json')),
    readJson(join(directory, 'voice_styles', VOICE_STYLE + '.json')),
  ])
  const styleTensor = ({ data, dims }) => new ort.Tensor('float32', Float32Array.from(data.flat(Infinity)), dims)
  const styleTtl = styleTensor(style.style_ttl)
  const styleDp = styleTensor(style.style_dp)
  const options = {
    executionProviders: ['cpu'], intraOpNumThreads: 4, interOpNumThreads: 1,
    graphOptimizationLevel: 'extended',
  }
  const sessions = []
  try {
    for (const name of ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder']) {
      sessions.push(await ort.InferenceSession.create(model(name + '.onnx'), options))
    }
  } catch (error) {
    await Promise.allSettled(sessions.map((session) => session.release()))
    throw error
  }
  const [durationPredictor, textEncoder, vectorEstimator, vocoder] = sessions
  const sampleRate = config.ae.sample_rate
  const samplesPerStep = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
  const latentChannels = config.ttl.latent_dim * config.ttl.chunk_compress_factor
  const totalStep = new ort.Tensor('float32', [DENOISING_STEPS], [1])

  async function synthesize(text, signal) {
    signal?.throwIfAborted()
    const textIds = encode(text, index)
    if (!textIds) throw new Error('Esse texto não contém uma fala para reproduzir.')
    const textMask = filledMask([1, 1, textIds.dims[1]])
    const { duration } = await durationPredictor.run({ text_ids: textIds, text_mask: textMask, style_dp: styleDp })
    const { text_emb: textEmbedding } = await textEncoder.run({ text_ids: textIds, text_mask: textMask, style_ttl: styleTtl })
    const seconds = Math.min(MAX_PHRASE_SECONDS, duration.data[0] / SPEECH_SPEED)
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('A duração prevista da fala é inválida.')
    const sampleCount = Math.floor(seconds * sampleRate)
    const frames = Math.ceil(sampleCount / samplesPerStep)
    const dimensions = [1, latentChannels, frames]
    let latent = new ort.Tensor('float32', normalNoise(latentChannels * frames), dimensions)
    const latentMask = filledMask([1, 1, frames])
    for (let step = 0; step < DENOISING_STEPS; step++) {
      signal?.throwIfAborted()
      const { denoised_latent: denoised } = await vectorEstimator.run({
        noisy_latent: latent, text_emb: textEmbedding, style_ttl: styleTtl,
        text_mask: textMask, latent_mask: latentMask, total_step: totalStep,
        current_step: new ort.Tensor('float32', [step], [1]),
      })
      latent = denoised
    }
    signal?.throwIfAborted()
    const { wav_tts: wave } = await vocoder.run({ latent })
    return wave.data.subarray(0, sampleCount)
  }
  return { synthesize, sampleRate }
}
