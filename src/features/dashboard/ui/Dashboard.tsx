import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { useStore, type Phase } from '../../../store'
import { BladeSweep, Blades } from '../../../ui/Blades'
import { Effects } from '../../../ui/Effects'
import { Pointer } from '../../../ui/Pointer'
import { GestureGuide } from '../../../ui/GestureGuide'
import { shortcuts } from '../content/shortcuts'
import type { SofiaTurn } from '../../sofia/api'
import { ChatSidebar, type ChatSummary } from './ChatSidebar'
import { Core, CoreMark, Signal } from './Core'
import { Icon } from './Icon'
import './dashboard.css'

const phaseLabels: Record<Phase, string> = {
  offline: 'Em espera',
  boot: 'Iniciando',
  dormant: 'Em espera',
  waking: 'Preparando a voz',
  listening: 'Ouvindo',
  thinking: 'Processando',
  tooling: 'Executando tarefa',
  speaking: 'Respondendo',
}

type DashboardProps = {
  connection: 'connecting' | 'online' | 'offline'
  microphone: 'off' | 'opening' | 'transcribing' | 'on'
  turns: SofiaTurn[]
  chats: ChatSummary[]
  selectedChat: string
  onSelectChat: (chatId: string) => void
  onCloseChat: (chatId: string) => void
  onNewChat: () => void
  voiceEnabled: boolean
  onToggleVoice: () => void
  onSpeak: (text: string) => void
  onPreview: () => void
  onMicrophone: () => void
  onSend: (message: string) => boolean
  onStop: () => void
  footer: ReactNode
}

const clockFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
const compactQuery = '(max-width: 850px)'

function subscribeToLayout(callback: () => void) {
  const viewport = window.matchMedia(compactQuery)
  viewport.addEventListener('change', callback)
  return () => viewport.removeEventListener('change', callback)
}

function isCompactLayout() {
  return window.matchMedia(compactQuery).matches
}

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className="dashboard-clock">
      <time dateTime={now.toISOString()}>{clockFormat.format(now)}</time>
      <span>{dateFormat.format(now)}</span>
    </div>
  )
}

export function Dashboard({ connection, microphone, turns, chats, selectedChat, onSelectChat, onNewChat, voiceEnabled, onToggleVoice, onSpeak,
  onCloseChat, onPreview, onMicrophone, onSend, onStop, footer }: DashboardProps) {
  const phase = useStore((state) => state.phase)
  const ui = useStore((state) => state.ui)
  const error = useStore((state) => state.error)
  const caption = useStore((state) => state.caption)
  const looking = useStore((state) => state.looking)
  const gestures = useStore((state) => state.gestures)
  const activeTool = useStore((state) => state.activeTool)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [chatExpanded, setChatExpanded] = useState(false)
  const compact = useSyncExternalStore(subscribeToLayout, isCompactLayout, () => false)
  const activeTitle = chats.find(({ id }) => id === selectedChat)?.title ?? 'Conversa'
  const draft = drafts[selectedChat] ?? ''
  const setDraft = (text: string) => setDrafts((current) => ({ ...current, [selectedChat]: text }))
  const composer = useRef<HTMLTextAreaElement>(null)
  const drawer = useRef<HTMLDialogElement>(null)
  const chatPanel = useRef<HTMLElement>(null)
  const conversation = useRef<HTMLDivElement>(null)
  const followsLatest = useRef(true)
  const logSize = useRef({ width: 0, height: 0, content: 0 })
  const busy = phase === 'thinking' || phase === 'tooling' || phase === 'waking' || phase === 'speaking'
  const isOnline = connection === 'online'
  const connectionLabel = isOnline ? 'Conectado' : connection === 'connecting' ? 'Conectando' : 'Desconectado'
  const microphoneLabel = { off: 'Desativado', opening: 'Abrindo', on: 'Ativo', transcribing: 'Transcrevendo' }[microphone]

  useLayoutEffect(() => { followsLatest.current = true }, [selectedChat])

  const updateLogSize = useCallback(() => {
    const log = conversation.current
    if (!log) return
    logSize.current = { width: log.clientWidth, height: log.clientHeight, content: log.scrollHeight }
    if (followsLatest.current) log.scrollTop = log.scrollHeight
  }, [])

  useLayoutEffect(updateLogSize, [updateLogSize, selectedChat, turns, caption, busy, error, chatExpanded])

  useEffect(() => {
    const log = conversation.current
    if (!log) return
    const observer = new ResizeObserver(updateLogSize)
    observer.observe(log)
    return () => observer.disconnect()
  }, [updateLogSize])

  const chooseShortcut = (prompt: string) => {
    if (!selectedChat) return
    setDraft(prompt)
    composer.current?.focus()
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const message = draft.trim()
    if (!message || busy) return
    followsLatest.current = true
    if (onSend(message)) setDraft('')
  }

  function openConversations() {
    const panel = drawer.current
    if (!panel || panel.open) return
    panel.showModal()
    panel.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }

  function showConversation() {
    if (!drawer.current?.open) return
    drawer.current.close()
    requestAnimationFrame(() => chatPanel.current?.scrollIntoView({ block: 'start' }))
  }

  const chatSidebar = <ChatSidebar chats={chats} selected={selectedChat} isOnline={isOnline}
    onClose={onCloseChat} onDismiss={compact ? () => drawer.current?.close() : undefined}
    onSelect={(id) => { onSelectChat(id); showConversation() }} onCreate={() => { onNewChat(); showConversation() }} />

  return (
    <div className="dashboard" data-phase={phase} style={{
      '--dashboard-accent': ui.accent ?? ui.palette[phase] ?? '#62dfff',
      '--dashboard-background': ui.background ?? '#060a12',
    } as CSSProperties}>
      <header className="dashboard-header">
        {compact && <button className="dashboard-open-conversations" type="button" aria-label="Abrir conversas"
          title="Conversas" aria-haspopup="dialog" onClick={openConversations}><Icon name="sidebar" size={20} /></button>}
        {ui.chrome.brand && (
          <div className="dashboard-brand">
            <CoreMark size={26} />
            <div><strong>SOFIA</strong><span>Assistente pessoal</span></div>
          </div>
        )}
        <div className="dashboard-header-right">
          <div className="dashboard-connection" data-online={isOnline}>
            <i aria-hidden="true" />{isOnline ? 'Ponte conectada' : connectionLabel}
          </div>
          <Clock />
        </div>
      </header>

      <main className="dashboard-main" data-chat-expanded={chatExpanded}>
        {compact ? <dialog ref={drawer} className="dashboard-conversations-drawer" aria-label="Conversas"
          onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
          {chatSidebar}
        </dialog> : chatSidebar}
        <section className="dashboard-stage dashboard-panel" aria-labelledby="dashboard-core-title">
          <div className="dashboard-stage-heading">
            <div className="dashboard-kicker"><Icon name="core" size={14} /> Central de comando</div>
            <h1 id="dashboard-core-title">Núcleo neural</h1>
          </div>
          <div className="dashboard-core-field"><Core /></div>
          {ui.chrome.systems && (
            <aside className="dashboard-telemetry" aria-label="Estado dos sistemas">
              <h2>Telemetria</h2>
              <dl>
                <div><dt><Icon name="network" size={14} /> Codex</dt><dd>{connectionLabel}</dd></div>
                <div><dt><Icon name="mic" size={14} /> Microfone</dt><dd>{microphoneLabel}</dd></div>
                <div><dt><Icon name="volume" size={14} /> Voz</dt><dd>{voiceEnabled ? 'Automática · PT-BR' : 'Por microfone'}</dd></div>
              </dl>
            </aside>
          )}
          {ui.chrome.suggestions && (
            <nav className="dashboard-shortcuts" aria-label="Atalhos de conversa">
              <h2>Atalhos</h2>
              {shortcuts.map(({ icon, label, prompt }) => (
                <button type="button" key={label} onClick={() => chooseShortcut(prompt)} disabled={!selectedChat}
                  aria-controls="dashboard-message" data-selected={draft === prompt}>
                  <span className="dashboard-shortcut-icon"><Icon name={icon} size={15} /></span>
                  <span>{label}</span>
                  <Icon name="arrow" size={12} />
                </button>
              ))}
            </nav>
          )}
          <div className="dashboard-stage-footer">
            <div className="dashboard-core-status">
              <Signal />
              <strong role="status">{phaseLabels[phase]}</strong>
              {ui.chrome.toolBadge && (looking || activeTool) && <span>{looking || activeTool}</span>}
            </div>
          </div>
        </section>

        <section className="dashboard-chat dashboard-panel" aria-labelledby="dashboard-chat-title" ref={chatPanel}>
          <header className="dashboard-chat-header">
            <span className="dashboard-chat-icon"><Icon name="chat" size={21} /></span>
            <div className="dashboard-chat-heading"><h2 id="dashboard-chat-title" title={activeTitle}>{activeTitle}</h2></div>
            <button className="dashboard-voice-button" type="button" onClick={onToggleVoice} aria-pressed={voiceEnabled}
              aria-label="Ler respostas a mensagens digitadas" title={voiceEnabled ? 'Desativar leitura de respostas a mensagens digitadas' : 'Ativar leitura de respostas a mensagens digitadas'}>
              <Icon name={voiceEnabled ? 'volume' : 'muted'} size={19} />
            </button>
            <button className="dashboard-expand-chat" type="button" aria-pressed={chatExpanded}
              aria-label={chatExpanded ? 'Restaurar painel' : 'Expandir chat'} title={chatExpanded ? 'Restaurar painel' : 'Expandir chat'}
              onClick={() => setChatExpanded(!chatExpanded)}><Icon name={chatExpanded ? 'collapse' : 'expand'} size={17} /></button>
          </header>
          <div className="dashboard-chat-log" role="log" aria-label="Histórico da conversa" tabIndex={0}
            ref={conversation} onScroll={(event) => {
              const log = event.currentTarget
              const { width, height, content } = logSize.current
              if (width !== log.clientWidth || height !== log.clientHeight || content !== log.scrollHeight) {
                updateLogSize()
                return
              }
              followsLatest.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48
            }}>
            {!selectedChat && <p className="dashboard-empty-chat">Abra um novo chat para conversar com a Sofia.</p>}
            {selectedChat && ui.chrome.transcript && (
              <>
                <div className="dashboard-chat-divider">Início da sessão</div>
                <article className="dashboard-message">
                  <CoreMark size={18} />
                  <div><strong>Sofia</strong><p>Estou à disposição. O que vamos fazer hoje?</p>
                    <button className="dashboard-play" type="button" onClick={onPreview}>
                      <Icon name="volume" size={13} /> Ouvir amostra de voz
                    </button></div>
                </article>
                {turns.map(({ id, role, text, generation }) => (
                  <article className="dashboard-message" data-user={role === 'user'} key={id}>
                    {role === 'sofia' && <CoreMark size={18} />}
                    <div><strong>{role === 'user' ? 'Você' : 'Sofia'}</strong>
                      {generation && <small className="dashboard-message-model">{generation.model} · {generation.effort === 'medium' ? 'médio' : 'ultra'}</small>}
                      <p>{text || '…'}</p>
                      {role === 'sofia' && <button className="dashboard-play" type="button" onClick={() => onSpeak(text)}>
                        <Icon name="volume" size={13} /> Ouvir resposta
                      </button>}</div>
                  </article>
                ))}
              </>
            )}
            {phase === 'listening' && caption && <p className="dashboard-caption">{caption}</p>}
            {error && <p className="dashboard-error" role="alert">{error}</p>}
          </div>
          <form className="dashboard-composer" onSubmit={submit}>
            <div className="dashboard-input-bar">
              <textarea id="dashboard-message" ref={composer} aria-label="Mensagem para Sofia" maxLength={4000}
                rows={1} value={draft} placeholder="Escreva um comando…" disabled={!selectedChat}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }} />
              <button type="button" className="dashboard-mic-button" onClick={onMicrophone}
                aria-pressed={microphone === 'on'} disabled={!selectedChat || microphone === 'opening' || microphone === 'transcribing'}
                aria-label={microphone === 'on' ? 'Concluir gravação' : 'Falar com a Sofia'}
                title={microphone === 'on' ? 'Concluir gravação' : 'Falar com a Sofia'}>
                <Icon name="mic" size={17} />
              </button>
              {busy ? (
                <button type="button" className="dashboard-send" onClick={onStop}
                  aria-label="Interromper resposta" title="Interromper resposta"><Icon name="stop" size={18} /></button>
              ) : (
                <button type="submit" className="dashboard-send" disabled={!draft.trim()}
                  aria-label="Enviar mensagem" title="Enviar mensagem"><Icon name="send" size={21} /></button>
              )}
            </div>
            <p aria-live="polite">{{
              off: 'Use o microfone para falar.',
              opening: 'Abrindo o microfone. Permita o acesso se o aparelho pedir.',
              on: 'Ouvindo. Toque no microfone quando terminar.',
              transcribing: 'Transcrevendo no PC…',
            }[microphone]}</p>
          </form>
        </section>
      </main>

      <footer className="dashboard-footer">
        <span><Icon name="activity" size={15} /> Sessão local</span>
        {footer}
      </footer>
      <div className="hud"><BladeSweep /><Blades /><Effects /><Pointer /><GestureGuide live={gestures} /></div>
    </div>
  )
}
