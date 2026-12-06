import { useLayoutEffect, useRef } from 'react'
import { Icon } from './Icon'

export type ChatSummary = { id: string; title: string; busy: boolean; closed?: boolean }

type ChatSidebarProps = {
  chats: ChatSummary[]
  selected: string
  isOnline: boolean
  onSelect: (chatId: string) => void
  onClose: (chatId: string) => void
  onCreate: () => void
  onDismiss?: () => void
}

export function ChatSidebar({ chats, selected, isOnline, onSelect, onClose, onCreate, onDismiss }: ChatSidebarProps) {
  const selectedRow = useRef<HTMLLIElement>(null)
  const openChats = chats.filter((chat) => !chat.closed)

  useLayoutEffect(() => {
    selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <nav className="dashboard-conversations dashboard-panel" aria-label="Conversas da Sofia">
      <header className="dashboard-conversations-header">
        <div className="dashboard-conversations-heading">
          <h2>Conversas</h2>
          {onDismiss && <button className="dashboard-sidebar-dismiss" type="button" aria-label="Fechar lista de conversas"
            onClick={onDismiss}><Icon name="close" size={18} /></button>}
        </div>
        <button className="dashboard-new-chat" type="button" disabled={!isOnline} onClick={onCreate}>
          <Icon name="plus" size={17} /> Novo chat
        </button>
      </header>
      {openChats.length > 0 ? (
        <ul className="dashboard-chat-list">
          {openChats.map(({ id, title, busy }) => (
            <li className="dashboard-chat-row" key={id} data-selected={id === selected} ref={id === selected ? selectedRow : undefined}>
              <button className="dashboard-chat-choice" type="button" aria-pressed={id === selected}
                disabled={!isOnline} onClick={() => onSelect(id)} title={busy ? `${title} · Em andamento` : title}>
                <span className="dashboard-chat-row-icon"><Icon name="chat" size={17} /></span>
                <span className="dashboard-chat-name">{title}</span>
                {busy && <span role="status" aria-label="Em andamento" className="dashboard-chat-active" />}
              </button>
              <button className="dashboard-chat-close" type="button" disabled={!isOnline}
                aria-label={`Fechar ${title}`} title="Fechar chat" onClick={() => onClose(id)}><Icon name="close" size={15} /></button>
            </li>
          ))}
        </ul>
      ) : <p className="dashboard-chat-list-empty">Nenhuma conversa aberta.</p>}
    </nav>
  )
}
