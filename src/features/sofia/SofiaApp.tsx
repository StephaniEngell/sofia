import { useCallback, useEffect, useRef, useState } from 'react'
import { Dashboard, type ChatSummary } from '../dashboard'
import { useStore } from '../../store'
import { api, messageOf, type Session, type SofiaTurn } from './api'
import { MobileAccess } from './MobileAccess'
import { useSpeech } from './useSpeech'
import { VoiceSettings } from './VoiceSettings'
import { reportVoicePerformance, type VoicePerformance } from './voicePerformance'

type Connection = 'connecting' | 'online' | 'offline'
type InputMode = 'text' | 'voice'
const VOICE_PREFERENCE = 'sofia.voice.read-typed-replies'
const CHAT_PREFERENCE = 'sofia.chat.selected'
type Frame = { type: 'ready'; chatId: string; chats: ChatSummary[]; turns: SofiaTurn[]; busy: boolean } |
  { type: 'chat' | 'created_chat' | 'reopened_chat'; chatId: string; turns: SofiaTurn[]; busy: boolean } |
  { type: 'chats'; chats: ChatSummary[] } |
  { type: 'turn'; chatId: string; turn: SofiaTurn } | { type: 'busy'; chatId: string; busy: boolean } |
  { type: 'error'; chatId?: string; message: string }

let startup: Promise<Session> | undefined
function openSession() {
  startup ??= (async () => {
    const pair = new URLSearchParams(location.hash.slice(1)).get('parear')
    if (pair) {
      history.replaceState(null, '', location.pathname)
      await api('pair', { code: pair })
    }
    return api<Session>('session')
  })()
  return startup
}

export function SofiaApp() {
  const [session, setSession] = useState<Session>()
  const [starting, setStarting] = useState(true)
  const [connection, setConnection] = useState<Connection>('connecting')
  const [turns, setTurns] = useState<SofiaTurn[]>([])
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [selected, setSelected] = useState(() => localStorage.getItem(CHAT_PREFERENCE) ?? '')
  const selectedRef = useRef(selected)
  const chatList = useRef<ChatSummary[]>([])
  const awaitingNew = useRef(false)
  const chatErrors = useRef(new Map<string, string>())
  const busy = chats.find((chat) => chat.id === selected)?.busy ?? false
  const [voiceEnabled, setVoiceEnabled] = useState(() =>
    localStorage.getItem(VOICE_PREFERENCE) === 'on',
  )
  const socketRef = useRef<WebSocket | null>(null)
  const expectedReply = useRef(new Map<string, { requestId: string; mode: InputMode; trace?: VoicePerformance }>())
  const settings = useRef({ voiceEnabled })
  settings.current.voiceEnabled = voiceEnabled
  const setError = useCallback((message: string) => useStore.getState().setError(message), [])
  const clearError = useCallback(() => useStore.getState().setError(null), [])
  const error = useStore((state) => state.error)
  const speech = useSpeech(setError)
  const { say, speaking, preparingVoice, openingMicrophone, listening, transcribing, prepare, stop, listen } = speech

  const updateChats = useCallback((list: ChatSummary[]) => {
    chatList.current = list
    setChats(list)
  }, [])

  const select = useCallback((id: string) => {
    selectedRef.current = id
    setSelected(id)
    localStorage.setItem(CHAT_PREFERENCE, id)
    const message = chatErrors.current.get(id)
    if (message) setError(message)
    else clearError()
  }, [clearError, setError])

  useEffect(() => {
    void openSession().then(setSession)
      .catch((err: unknown) => setError(messageOf(err, 'O pareamento falhou.')))
      .finally(() => setStarting(false))
  }, [setError])

  useEffect(() => {
    if (!session?.authorized) return
    const playReply = (chatId: string, turn: SofiaTurn) => {
      const expected = expectedReply.current.get(chatId)
      if (!expected || turn.role !== 'sofia' || turn.device !== session.device || turn.replyTo !== expected.requestId) return
      expectedReply.current.delete(chatId)
      const trace = expected.trace
      if (trace?.sentAt !== undefined) trace.stages.answer_delivery_ms = performance.now() - trace.sentAt
      if (chatId === selectedRef.current && (expected.mode === 'voice' || settings.current.voiceEnabled)) {
        void say(turn.text, false, false, trace)
      } else if (trace) reportVoicePerformance(trace)
    }
    let retry = 0
    let removed = false
    function connect() {
      setConnection('connecting')
      const address = new URL('/sofia', location.href)
      address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(address)
      socketRef.current = socket
      socket.addEventListener('message', ({ data }) => {
        const frame = JSON.parse(data) as Frame
        switch (frame.type) {
          case 'ready':
            updateChats(frame.chats)
            setConnection('online')
            if (selectedRef.current !== frame.chatId && frame.chats.some((chat) => chat.id === selectedRef.current && !chat.closed)) {
              socket.send(JSON.stringify({ type: 'open_chat', chatId: selectedRef.current }))
            } else {
              select(frame.chatId)
              setTurns(frame.turns)
              frame.turns.forEach((turn) => playReply(frame.chatId, turn))
            }
            break
          case 'chats': {
            updateChats(frame.chats)
            const current = selectedRef.current
            if (current && !frame.chats.some((chat) => chat.id === current && !chat.closed)) {
              const next = frame.chats.find((chat) => !chat.closed)?.id ?? ''
              stop()
              select(next)
              setTurns([])
              if (next) socket.send(JSON.stringify({ type: 'open_chat', chatId: next }))
            }
            break
          }
          case 'created_chat':
            awaitingNew.current = false
            select(frame.chatId)
            setTurns(frame.turns)
            break
          case 'reopened_chat':
            stop()
            select(frame.chatId)
            setTurns(frame.turns)
            break
          case 'chat':
            if (frame.chatId === selectedRef.current) {
              setTurns(frame.turns)
              frame.turns.forEach((turn) => playReply(frame.chatId, turn))
            }
            break
          case 'turn':
            if (frame.chatId === selectedRef.current) setTurns((previous) => [...previous.slice(-99), frame.turn])
            playReply(frame.chatId, frame.turn)
            break
          case 'busy':
            updateChats(chatList.current.map((chat) => chat.id === frame.chatId ? { ...chat, busy: frame.busy } : chat))
            break
          case 'error':
            if (frame.chatId) {
              const trace = expectedReply.current.get(frame.chatId)?.trace
              if (trace) reportVoicePerformance(trace)
              expectedReply.current.delete(frame.chatId)
              chatErrors.current.set(frame.chatId, frame.message)
            }
            if (!frame.chatId || frame.chatId === selectedRef.current) setError(frame.message)
            break
        }
      })
      socket.addEventListener('close', () => {
        if (removed) return
        setConnection('offline')
        awaitingNew.current = false
        retry = window.setTimeout(connect, 2200)
      })
      socket.addEventListener('error', () => socket.close())
    }
    connect()
    return () => {
      removed = true
      clearTimeout(retry)
      socketRef.current?.close()
    }
  }, [session, say, select, setError, stop, updateChats])

  useEffect(() => {
    useStore.getState().setPhase(
      speaking ? 'speaking' : busy ? 'thinking' : preparingVoice ? 'waking' : listening ? 'listening' : 'dormant',
    )
  }, [busy, listening, speaking, preparingVoice])

  const send = useCallback((message: string, mode: InputMode = 'text', chatId = selectedRef.current, trace?: VoicePerformance) => {
    const text = message.trim()
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN) {
      setError('Sem conexão com a Sofia do PC. Aguarde a reconexão.')
      return false
    }
    const chat = chatList.current.find(({ id }) => id === chatId)
    if (!text || !chat || chat.busy || chat.closed) return false
    if (text.length > 4000) {
      setError('A mensagem pode ter até 4.000 caracteres.')
      return false
    }
    stop()
    if (mode === 'text' && voiceEnabled) prepare()
    chatErrors.current.delete(chatId)
    if (chatId === selectedRef.current) clearError()
    const requestId = trace?.id ?? crypto.randomUUID()
    if (trace) trace.sentAt = performance.now()
    expectedReply.current.set(chatId, { requestId, mode, trace })
    updateChats(chatList.current.map((chat) => chat.id === chatId ? { ...chat, busy: true } : chat))
    socket.send(JSON.stringify({ type: 'ask', chatId, text, mode, requestId }))
    return true
  }, [voiceEnabled, prepare, stop, setError, clearError, updateChats])

  function switchChat(chatId: string) {
    if (socketRef.current?.readyState !== WebSocket.OPEN || awaitingNew.current || chatId === selectedRef.current) return
    stop()
    select(chatId)
    setTurns([])
    socketRef.current.send(JSON.stringify({ type: 'open_chat', chatId }))
  }

  function newChat() {
    if (socketRef.current?.readyState !== WebSocket.OPEN || awaitingNew.current) return
    stop()
    awaitingNew.current = true
    socketRef.current.send(JSON.stringify({ type: 'create_chat' }))
  }

  function closeChat(chatId: string) {
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN || awaitingNew.current) return
    socket.send(JSON.stringify({ type: 'close_chat', chatId }))
  }

  function stopResponse() {
    expectedReply.current.delete(selectedRef.current)
    stop()
    if (busy && socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: 'interrupt', chatId: selectedRef.current }))
    }
  }

  function toggleVoice() {
    const enabled = !voiceEnabled
    localStorage.setItem(VOICE_PREFERENCE, enabled ? 'on' : 'off')
    setVoiceEnabled(enabled)
    if (!enabled) stop()
    else prepare()
  }

  if (!session?.authorized) {
    return <main className="sofia-pairing">
      <section>
        <h1>Sofia</h1>
        <p>{starting ? 'Verificando o pareamento…' : error ?? 'Gere um link em “Conectar celular” no aplicativo Sofia para parear este aparelho.'}</p>
      </section>
    </main>
  }

  const microphone = openingMicrophone ? 'opening' : listening ? 'on' : transcribing ? 'transcribing' : 'off'
  return <Dashboard connection={connection} microphone={microphone} turns={turns}
    chats={chats} selectedChat={selected} onSelectChat={switchChat} onNewChat={newChat}
    onCloseChat={closeChat}
    voiceEnabled={voiceEnabled}
    onToggleVoice={toggleVoice}
    onSpeak={(text) => { clearError(); void say(text, true) }}
    onPreview={() => { clearError(); void say('', true, true) }}
    onMicrophone={() => {
      if (busy && !listening) {
        setError('A Sofia ainda está respondendo. Aguarde para falar.')
        return
      }
      clearError()
      const chatId = selectedRef.current
      void listen((text, trace) => {
        if (!send(text, 'voice', chatId, trace)) {
          reportVoicePerformance(trace)
          setError('A fala foi transcrita, mas a Sofia não conseguiu enviar a mensagem.')
        }
      })
    }}
    onSend={send} onStop={stopResponse} footer={<div className="dashboard-footer-actions">
      {session.owner && <VoiceSettings onTryVoice={() => { void say('Oi, Sté! Eu sou a Sofia. Como posso te ajudar hoje?', true) }} />}
      <MobileAccess owner={session.owner} />
    </div>} />
}
