import { parentPort, workerData } from 'node:worker_threads'
import { loadSupertonic } from './supertonic.mjs'

let ready
let active
parentPort.on('message', async ({ id, phrase, cancel }) => {
  if (cancel) {
    if (active?.id === id) active.controller.abort()
    return
  }
  const controller = new AbortController()
  active = { id, controller }
  try {
    ready ??= loadSupertonic(workerData).catch((error) => {
      ready = undefined
      throw error
    })
    const { synthesize, sampleRate } = await ready
    controller.signal.throwIfAborted()
    const samples = phrase ? Float32Array.from(await synthesize(phrase, controller.signal)) : null
    parentPort.postMessage({ id, samples, sampleRate }, samples ? [samples.buffer] : [])
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  } finally {
    active = undefined
  }
})
