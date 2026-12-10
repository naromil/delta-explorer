import { useEffect, useState } from 'react'
import type { ConversationMeta, ConversationTarget } from '@delta/core/conversation'
import { CONVERSATION_SOURCE_LABELS } from '@delta/core/conversation'
import { formatRelativeTime } from '@delta/ui/lib/format'

const RECENT_LIMIT = 30

type SidebarRecentsProps = {
  /** The conversation open in the current view, marked in the list. */
  activeId: string | null
  icons: Record<ConversationMeta['source'], React.JSX.Element>
  onOpen: (target: ConversationTarget) => void
  onSeeAll: () => void
}

/** The newest conversations of every type under the sidebar's tabs, kept current by main. */
function SidebarRecents({
  activeId,
  icons,
  onOpen,
  onSeeAll
}: SidebarRecentsProps): React.JSX.Element | null {
  const [recent, setRecent] = useState<ConversationMeta[]>([])

  useEffect(() => {
    let cancelled = false
    const refresh = (): void => {
      window.api
        .listConversations()
        .then((list) => {
          if (!cancelled) setRecent(list.slice(0, RECENT_LIMIT))
        })
        .catch(() => {
          // recents are a shortcut; Ctrl+K search still reaches every conversation
        })
    }
    refresh()
    const unsubscribe = window.api.onConversationListChanged(refresh)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  if (recent.length === 0) return null

  return (
    <section className="sidebar-recents" aria-label="Recent conversations">
      <h2 className="sidebar-recents-title">Recent</h2>
      <ul className="sidebar-recents-list">
        {recent.map((meta) => (
          <li key={meta.id}>
            <button
              className={`sidebar-recent${meta.id === activeId ? ' active' : ''}`}
              title={`${meta.title}\n${CONVERSATION_SOURCE_LABELS[meta.source]} · ${formatRelativeTime(meta.updatedAt)}`}
              aria-current={meta.id === activeId ? 'page' : undefined}
              onClick={() => onOpen(meta)}
            >
              {icons[meta.source]}
              <span className="sidebar-recent-title">{meta.title}</span>
            </button>
          </li>
        ))}
      </ul>
      <button className="sidebar-recents-all" onClick={onSeeAll}>
        See all
        <kbd className="kbd">Ctrl+K</kbd>
      </button>
    </section>
  )
}

export default SidebarRecents
