import { randomUUID } from 'node:crypto'

const MAX_HISTORY = 100
const DEFAULT_CHAT_ID = 'principal'

export function createChats(state, persist) {
  if (!Array.isArray(state.chats) || !state.chats.length) {
    state.chats = [{ id: DEFAULT_CHAT_ID, title: 'Conversa inicial', turns: state.turns ?? [] }]
    delete state.turns
  }

  const active = new Map()
  function get(id) {
    return state.chats.find((chat) => chat.id === id)
  }

  function summary() {
    return state.chats.map(({ id, title, closed }) => ({ id, title, busy: active.has(id), closed: closed === true }))
  }

  return {
    first: () => state.chats.find((chat) => !chat.closed),
    get,
    summary,
    active,
    create() {
      const chat = { id: randomUUID(), title: 'Novo chat', turns: [] }
      state.chats.push(chat)
      persist()
      return chat
    },
    setClosed(chat, closed) {
      if (Boolean(chat.closed) === closed) return
      chat.closed = closed
      persist()
    },
    addTurn(chat, turn) {
      if (chat.turns.length === 0 && turn.role === 'user' && chat.title === 'Novo chat') {
        const title = turn.text.replace(/\s+/g, ' ')
        chat.title = title.length > 46 ? title.slice(0, 45).trimEnd() + '…' : title
      }
      chat.turns = [...chat.turns, turn].slice(-MAX_HISTORY)
      persist()
    },
  }
}
