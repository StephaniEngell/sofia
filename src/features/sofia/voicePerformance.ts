export type VoicePerformance = {
  id: string
  stages: Record<string, number>
  stoppedAt?: number
  sentAt?: number
}

export function voiceTraceHeader(trace?: VoicePerformance): Record<string, string> {
  return trace ? { 'X-Sofia-Trace': trace.id } : {}
}

export function reportVoicePerformance(trace: VoicePerformance) {
  void fetch('/api/performance', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ id: trace.id, stages: trace.stages }),
  }).catch(() => {})
}
