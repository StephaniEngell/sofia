import assert from 'node:assert/strict'
import test from 'node:test'
import { tsImport } from 'tsx/esm/api'

const { prepareSpeechSamples, spokenWords } = await tsImport('../src/features/sofia/transcript.ts', import.meta.url)

test('sound labels do not become chat messages, while actual words are retained', () => {
  assert.equal(spokenWords('[música] ♪'), '')
  assert.equal(spokenWords('(Música de fundo) E aí, Sofia, tá conseguindo me ouvir?'), 'E aí, Sofia, tá conseguindo me ouvir?')
  assert.equal(spokenWords('Quero ouvir música.'), 'Quero ouvir música.')
  assert.equal(spokenWords('[silêncio]'), '')
})

test('silent recordings are excluded and quiet speech is amplified', () => {
  const silent = new Float32Array(16_000)
  assert.equal(prepareSpeechSamples(silent, 16_000), null)
  silent.fill(0.007, 5400, 10_400)
  const result = prepareSpeechSamples(silent, 16_000)
  assert.ok(Math.abs(Math.max(...result) - 0.042) < 0.00001)
  assert.ok(result.length < silent.length)
})
