import { useState } from 'react'
import { api, messageOf } from './api'

type Playback = {
  measuredAt: string
  stages: Record<string, number | undefined>
}

const seconds = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })
const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function VoiceDiagnostics() {
  const [playback, setPlayback] = useState<Playback>()
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')

  async function refresh() {
    setPending(true)
    setFeedback('')
    try {
      const report = await api<{ lastPlayback?: Playback }>('performance')
      setPlayback(report.lastPlayback)
      if (!report.lastPlayback) setFeedback('Grave uma mensagem e aguarde a resposta falada para medir.')
    } catch (error) {
      setFeedback(messageOf(error, 'Não foi possível consultar o tempo da resposta.'))
    } finally {
      setPending(false)
    }
  }

  const stages = playback?.stages
  const firstFrame = stages?.tts_first_frame_client_ms
  const playbackStart = stages?.playback_start_ms
  const measurements = [
    ['Total até iniciar o áudio', stages?.voice_end_to_end_ms],
    ['Transcrição', stages?.stt_round_trip_ms],
    ['Preparação da resposta', stages?.answer_delivery_ms],
    ['Geração e início do áudio', firstFrame === undefined ? undefined : firstFrame + (playbackStart ?? 0)],
  ] as const

  return <details className="sofia-voice-diagnostics" onToggle={(event) => {
    if (event.currentTarget.open) void refresh()
  }}>
    <summary>Tempo da última resposta</summary>
    {playback && <>
      <p>Medição às <time dateTime={playback.measuredAt}>{time.format(new Date(playback.measuredAt))}</time></p>
      <dl className="sofia-voice-timings">
        {measurements.map(([label, value]) => value === undefined ? null : (
          <div key={label}><dt>{label}</dt><dd>{seconds.format(value / 1000)} s</dd></div>
        ))}
      </dl>
    </>}
    {feedback && <p role="status">{feedback}</p>}
    <button type="button" disabled={pending} onClick={() => void refresh()}>Atualizar tempos</button>
  </details>
}
