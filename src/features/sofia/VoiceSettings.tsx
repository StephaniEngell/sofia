import { useEffect, useState } from 'react'
import { api, messageOf } from './api'
import { VoiceDiagnostics } from './VoiceDiagnostics'

type VoiceStatus = { available: boolean; enabled: boolean; voiceId: string }

export function VoiceSettings({ onTryVoice }: { onTryVoice: () => void }) {
  const [settings, setSettings] = useState<VoiceStatus>()
  const [voiceId, setVoiceId] = useState('')
  const [key, setKey] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    void api<VoiceStatus>('voice/settings').then((status) => {
      setSettings(status)
      setVoiceId(status.voiceId)
    }).catch((error: unknown) => setFeedback(messageOf(error, 'Não foi possível carregar a voz.')))
  }, [])

  async function save(local = false) {
    setPending(true)
    setFeedback('')
    try {
      const status = await api<VoiceStatus>('voice/settings', local ? { local } : { voiceId, apiKey: key })
      setSettings(status)
      setVoiceId(status.voiceId)
      setKey('')
      setFeedback(local ? 'Voz local ativada.' : 'Configuração salva. Use Gerar teste para verificar a voz.')
    } catch (error) {
      setFeedback(messageOf(error, 'Não foi possível salvar a voz.'))
    } finally {
      setPending(false)
    }
  }

  return (
    <details className="sofia-mobile" name="sofia-settings">
      <summary>Voz da Sofia</summary>
      <form className="sofia-mobile-panel" onSubmit={(event) => { event.preventDefault(); void save() }}>
        <h2>Voz da Sofia</h2>
        <p>{settings?.enabled ? 'ElevenLabs V3 configurado em português.' : 'Jessica · ElevenLabs V3 · Português'}</p>
        {settings?.available && <>
          <p>Para ativar, use uma chave do ElevenLabs com acesso a Text to Speech. As frases faladas serão enviadas ao ElevenLabs e usam os créditos da conta.</p>
          <label>ID da voz<input value={voiceId} onChange={(event) => setVoiceId(event.target.value)}
            autoComplete="off" required disabled={pending} maxLength={100} /></label>
          <label>Chave da API<input type="password" value={key} onChange={(event) => setKey(event.target.value)}
            autoComplete="off" required disabled={pending} maxLength={200} /></label>
          <button type="submit" disabled={pending || !voiceId.trim() || !key.trim()}>Ativar ElevenLabs</button>
          {settings.enabled && <div className="dashboard-footer-actions">
            <button type="button" disabled={pending} onClick={onTryVoice}>Gerar teste</button>
            <button type="button" disabled={pending} onClick={() => void save(true)}>Usar voz local</button>
          </div>}
        </>}
        {settings && !settings.available && <p>Abra o aplicativo da Sofia no Windows para configurar a voz.</p>}
        {feedback && <p role="status">{feedback}</p>}
        <VoiceDiagnostics />
      </form>
    </details>
  )
}
