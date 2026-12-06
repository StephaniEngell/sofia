import { useEffect, useState } from 'react'
import { api, messageOf } from './api'

type PairLink = { url: string; qr: string }
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function toBytes(key: string) {
  const base64 = (key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}

export function MobileAccess({ owner }: { owner: boolean }) {
  const [link, setLink] = useState<PairLink>()
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const [subscribed, setSubscribed] = useState(false)

  useEffect(() => {
    if (owner || !canPush) return
    void navigator.serviceWorker.register('/sofia-worker.js').then(async () => {
      const worker = await navigator.serviceWorker.ready
      setSubscribed(Boolean(await worker.pushManager.getSubscription()))
    }).catch(() => {})
  }, [owner])

  async function generateLink() {
    setPending(true)
    setStatus('')
    setLink(undefined)
    try {
      setLink(await api<PairLink>('pair-link', {}))
    } catch (error) {
      setStatus(messageOf(error, 'O link móvel não pôde ser criado.'))
    } finally {
      setPending(false)
    }
  }

  async function enableNotifications() {
    setPending(true)
    setStatus('')
    try {
      if (!canPush) throw new Error('Abra a Sofia por HTTPS no Chrome ou pelo atalho da tela de início do iPhone.')
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') throw new Error('Permita notificações nas configurações do navegador.')
      const registration = await navigator.serviceWorker.ready
      const { publicKey } = await api<{ publicKey: string }>('notifications')
      const subscription = await registration.pushManager.getSubscription() ??
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) })
      await api('notifications/subscribe', subscription.toJSON())
      setSubscribed(true)
      setStatus('Notificações ativadas neste aparelho.')
    } catch (error) {
      setStatus(messageOf(error, 'As notificações não puderam ser ativadas.'))
    } finally {
      setPending(false)
    }
  }

  async function testNotification() {
    setPending(true)
    try {
      await api('notifications/test', {})
      setStatus('Notificação de teste enviada.')
    } catch (error) {
      setStatus(messageOf(error, 'Não foi possível enviar o teste.'))
    } finally {
      setPending(false)
    }
  }

  async function disableNotifications() {
    setPending(true)
    try {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      await api('notifications/unsubscribe', {})
      await subscription?.unsubscribe()
      setSubscribed(false)
      setStatus('Notificações desativadas.')
    } catch (error) {
      setStatus(messageOf(error, 'Não foi possível desativar as notificações.'))
    } finally {
      setPending(false)
    }
  }

  return (
    <details className="sofia-mobile" name="sofia-settings">
      <summary>{owner ? 'Conectar celular' : 'Notificações'}</summary>
      <div className="sofia-mobile-panel">
        {owner ? (
          <>
            <h2>Conectar celular</h2>
            <p>Escaneie o código no celular para acessar seus chats. A Sofia precisa continuar em execução no PC.</p>
            {link && <><img src={link.qr} width="190" height="190" alt="Código QR para parear o celular" />
              <label>Link de pareamento<input readOnly value={link.url} onFocus={(event) => event.target.select()} /></label>
              <button type="button" onClick={() => void navigator.clipboard.writeText(link.url)
                .then(() => setStatus('Link copiado.')).catch(() => setStatus('Selecione e copie o link acima.'))}>Copiar link</button>
              <p>O link pareia um aparelho e expira em dez minutos.</p></>}
            <button type="button" disabled={pending} onClick={() => void generateLink()}>
              {pending ? 'Preparando acesso HTTPS…' : link ? 'Gerar outro link' : 'Gerar link seguro'}
            </button>
          </>
        ) : (
          <>
            <h2>Notificações</h2>
            <p>No iPhone, adicione a Sofia à tela de início pelo Safari e abra pelo ícone antes de ativar.</p>
            <button type="button" disabled={pending} onClick={() => void enableNotifications()}>
              {subscribed ? 'Atualizar inscrição' : 'Ativar notificações'}
            </button>
            {subscribed && <><button type="button" disabled={pending} onClick={() => void testNotification()}>Enviar teste</button>
              <button type="button" disabled={pending} onClick={() => void disableNotifications()}>Desativar</button></>}
          </>
        )}
        {status && <p role="status">{status}</p>}
      </div>
    </details>
  )
}
