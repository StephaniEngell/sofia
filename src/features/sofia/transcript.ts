const NON_SPEECH = /[[(]\s*(?:m[uú]sica(?: de fundo)?|music|sil[eê]ncio|silence|ru[ií]do|noise|inaud[ií]vel|inaudible|aplausos|applause)\s*[\])]/giu

export function spokenWords(text: string) {
  const words = text.replace(NON_SPEECH, ' ').replace(/[♪♫♬♩]/gu, '').replace(/\s+/g, ' ').trim()
  return /\p{L}|\p{N}/u.test(words) ? words : ''
}

export function prepareSpeechSamples(audio: Float32Array, sampleRate: number) {
  const window = Math.round(sampleRate * 0.025)
  const padding = Math.round(sampleRate * 0.25)
  let first = audio.length
  let last = 0
  let strongest = 0
  for (let start = 0; start < audio.length; start += window) {
    const end = Math.min(start + window, audio.length)
    let power = 0
    for (let i = start; i < end; i++) power += audio[i] ** 2
    const rms = Math.sqrt(power / (end - start))
    strongest = Math.max(strongest, rms)
    if (rms >= 0.002) {
      first = Math.min(start, first)
      last = end
    }
  }
  if (last - first < sampleRate * 0.12) return null
  const gain = Math.max(1, Math.min(6, 0.065 / strongest))
  const start = Math.max(0, first - padding)
  const end = Math.min(audio.length, last + padding)
  return Float32Array.from(audio.subarray(start, end), (sample) => Math.min(1, Math.max(-1, sample * gain)))
}
