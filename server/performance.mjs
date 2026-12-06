import { performance } from 'node:perf_hooks'

const TRACE_LIMIT = 512
const MAX_DURATION_MS = 15 * 60 * 1000
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const CLIENT_STAGES = [
  'microphone_open_ms', 'endpointing_ms', 'recording_finalize_ms', 'audio_decode_ms',
  'audio_prepare_ms', 'stt_round_trip_ms', 'answer_delivery_ms', 'tts_browser_ttfb_ms',
  'tts_first_frame_client_ms', 'playback_start_ms', 'playback_output_estimate_ms',
  'voice_end_to_end_ms',
]

function percentiles(values) {
  values.sort((left, right) => left - right)
  const at = (quantile) => values[Math.ceil(values.length * quantile) - 1]
  return { count: values.length, p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

export function createVoicePerformance(started = performance.now()) {
  const traces = new Map()
  const idle = performance.eventLoopUtilization()
  let startupMs
  let lastPlayback

  function get(device, id, create = false) {
    if (typeof id !== 'string' || !UUID.test(id)) return undefined
    const key = device + ':' + id
    let trace = traces.get(key)
    if (!trace && create) {
      const stages = {}
      trace = {
        id,
        stages,
        add(stage, value) {
          if (Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS) {
            stages[stage] = Math.round(((stages[stage] ?? 0) + value) * 100) / 100
          }
        },
        start(stage) {
          const started = performance.now()
          return () => trace.add(stage, performance.now() - started)
        },
      }
      traces.set(key, trace)
      if (traces.size > TRACE_LIMIT) traces.delete(traces.keys().next().value)
    }
    return trace
  }

  return {
    get,
    ready() { startupMs = Math.round((performance.now() - started) * 100) / 100 },
    recordClient(device, { id, stages } = {}) {
      const trace = get(device, id)
      if (!trace || trace.hasClientReport || !stages || typeof stages !== 'object') return false
      for (const stage of CLIENT_STAGES) trace.add(stage, stages[stage])
      for (const [roundTrip, serverTime, stage] of [
        ['stt_round_trip_ms', 'stt_http_ms', 'stt_transport_overhead_ms'],
        ['answer_delivery_ms', 'answer_server_ms', 'answer_transport_overhead_ms'],
        ['tts_first_frame_client_ms', 'tts_first_frame_server_ms', 'tts_transport_overhead_ms'],
      ]) {
        if (typeof trace.stages[roundTrip] === 'number' && typeof trace.stages[serverTime] === 'number') {
          trace.add(stage, Math.max(0, trace.stages[roundTrip] - trace.stages[serverTime]))
        }
      }
      trace.hasClientReport = true
      if (trace.stages.voice_end_to_end_ms !== undefined) {
        lastPlayback = { measuredAt: new Date().toISOString(), stages: { ...trace.stages } }
      }
      return true
    },
    summary() {
      const loop = performance.eventLoopUtilization(idle)
      const samples = [...traces.values()].map(({ id, stages }) => ({ id, stages }))
      const distributions = new Map()
      for (const { stages } of samples) {
        for (const [stage, value] of Object.entries(stages)) {
          if (!distributions.has(stage)) distributions.set(stage, [])
          distributions.get(stage).push(value)
        }
      }
      return {
        runtime: {
          startupMs, rssBytes: process.memoryUsage.rss(),
          eventLoopUtilization: loop.idle + loop.active > 0 ? loop.utilization : null,
        },
        traceCount: samples.length,
        playbackCount: samples.filter(({ stages }) => stages.voice_end_to_end_ms !== undefined).length,
        lastPlayback,
        percentiles: Object.fromEntries([...distributions].map(([stage, values]) => [stage, percentiles(values)])),
        recent: samples.slice(-12),
      }
    },
  }
}
