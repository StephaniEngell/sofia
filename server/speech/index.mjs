import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const MAX_AUDIO_BYTES = 640_044
const MAX_THREADS = 6

function isSpeechWave(wave) {
  return wave.length > 44 && wave.length <= MAX_AUDIO_BYTES && wave.length % 2 === 0 &&
    wave.toString('ascii', 0, 4) === 'RIFF' && wave.toString('ascii', 8, 16) === 'WAVEfmt ' &&
    wave.readUInt32LE(4) === wave.length - 8 && wave.readUInt32LE(16) === 16 &&
    wave.readUInt16LE(20) === 1 && wave.readUInt16LE(22) === 1 &&
    wave.readUInt32LE(24) === 16_000 && wave.readUInt32LE(28) === 32_000 &&
    wave.readUInt16LE(32) === 2 && wave.readUInt16LE(34) === 16 &&
    wave.toString('ascii', 36, 40) === 'data' && wave.readUInt32LE(40) === wave.length - 44
}

export function createTranscriber(directory) {
  const executable = join(directory, 'runtime', 'Release', 'whisper-cli.exe')
  const model = join(directory, 'ggml-base-q5_1.bin')
  let active = 0
  return async function transcribe(wave, signal, trace) {
    if (!isSpeechWave(wave)) throw new Error('O formato desta gravação não é válido.')
    if (active >= 2) throw new Error('A Sofia está transcrevendo outra gravação. Tente em alguns segundos.')
    await Promise.all([access(executable), access(model)]).catch(() => {
      throw new Error('O transcritor local da Sofia não está instalado no PC.')
    })
    signal?.throwIfAborted()
    if (active >= 2) throw new Error('A Sofia está transcrevendo outra gravação. Tente em alguns segundos.')
    active++
    let folder
    try {
      const written = trace?.start('whisper_input_file_ms')
      folder = await mkdtemp(join(tmpdir(), 'sofia-speech-'))
      const input = join(folder, 'input.wav')
      const output = join(folder, 'speech')
      await writeFile(input, wave, { signal })
      written?.()
      const args = [
        '-m', model, '-f', input, '-l', 'pt', '-t', String(Math.min(MAX_THREADS, availableParallelism())),
        '-bs', '1', '-bo', '1', '-ng', '-nt', '-otxt', '-of', output,
      ]
      const timeout = AbortSignal.timeout(25_000)
      const inferenceSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      const finished = trace?.start('whisper_process_ms')
      let stderr
      try {
        const result = await run(executable, args,
          { signal: inferenceSignal, windowsHide: true, maxBuffer: 64_000 })
        stderr = result.stderr
      } finally {
        finished?.()
      }
      for (const [name, stage] of [
        ['load', 'whisper_model_load_ms'], ['encode', 'whisper_encode_ms'], ['decode', 'whisper_decode_ms'],
      ]) {
        const time = stderr.match(new RegExp('\\b' + name + ' time\\s*=\\s*([\\d.]+) ms'))
        if (time) trace?.add(stage, Number(time[1]))
      }
      return (await readFile(output + '.txt', { encoding: 'utf8', signal }).catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return ''
      })).trim()
    } catch (error) {
      signal?.throwIfAborted()
      console.error('[sofia] Whisper failed:', error.code ?? 'unknown')
      throw new Error('A gravação não foi transcrita no PC. Tente de novo.')
    } finally {
      active--
      if (folder) {
        await Promise.allSettled(['input.wav', 'speech.txt'].map((name) => rm(join(folder, name), { force: true })))
        await rmdir(folder).catch(() => {})
      }
    }
  }
}
