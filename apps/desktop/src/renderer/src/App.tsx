import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Settings, { type SettingsTab } from './views/settings/Settings'
import { useFeatures, type Features } from './hooks/useFeatures'
import Conversation from './components/conversation/Conversation'
import ConversationSearch from './components/conversation/ConversationSearch'
import HomeView from './views/home/HomeView'
import KnowledgeView from './views/knowledge/KnowledgeView'
import ExploredView from './views/explored/ExploredView'
import LookupGuideView from './views/lookup-guide/LookupGuideView'
import { CanvasView, FreeCanvasView, useCanvas } from '@delta/ui/canvas'
import type { CanvasOptions } from '@delta/ui/canvas'
import { ExpansionHistoryContext, ToolActivityContext } from '@delta/ui/conversation'
import { useChatStreaming } from './hooks/useChatStreaming'
import { useExpansionHistory } from './hooks/useExpansionHistory'
import { viewKeyIndex } from './hooks/view-keys'
import MemoryIndicator from './components/MemoryIndicator'
import SidebarRecents from './components/SidebarRecents'
import SidebarUpdate from './components/SidebarUpdate'
import { ShortcutsDialog } from './components/KeyboardShortcuts'
import type { FindRequest } from './components/conversation/find-text'
import type { ImageAttachment } from '@delta/core/attachments'
import type { ConversationMeta, ConversationTarget } from '@delta/core/conversation'
import type { TermPlace } from '@delta/core/expansion-map'
import { hasNoConnections } from '../../shared/models'

/** `chat` is the linear board and `canvas` the free one (T100); `plain-chat` the old chat view. */
type View =
  'home' | 'chat' | 'canvas' | 'plain-chat' | 'explored' | 'knowledge' | 'lookup-guide' | 'settings'

const mainNavEntries: Array<{ view: View; label: string; icon: string; feature?: keyof Features }> =
  [
    // "chat should appear above canvas. and they should appear just below home, above explored
    // and kb" (T118); the old message list stays with them, as another way to ask.
    { view: 'home', label: 'Home', icon: 'home' },
    { view: 'chat', label: 'Chat', icon: 'chat' },
    { view: 'canvas', label: 'Canvas', icon: 'canvas' },
    { view: 'plain-chat', label: 'Plain Chat', icon: 'plain-chat', feature: 'chat' },
    { view: 'explored', label: 'Explored', icon: 'explored' },
    { view: 'knowledge', label: 'Memory', icon: 'knowledge' },
    { view: 'lookup-guide', label: 'Look-Up Guide', icon: 'lookup', feature: 'lookup' }
  ]

/** Each launch starts on a new chat; the last one is a click away in the recents. */
const CHAT_OPTIONS: CanvasOptions = { startFresh: true, noun: 'chat' }
const CANVAS_OPTIONS: CanvasOptions = { startFresh: true, board: 'free' }

const settingsNavEntry: { view: View; label: string; icon: string } = {
  view: 'settings',
  label: 'Settings',
  icon: 'settings'
}

const ICONS: Record<string, React.JSX.Element> = {
  home: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 12l9-9 9 9" />
      <path d="M5 10v10a1 1 0 001 1h3a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1h3a1 1 0 001-1V10" />
    </svg>
  ),
  chat: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
    </svg>
  ),
  'plain-chat': (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  ),
  canvas: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="11" height="11" rx="1" />
      <path d="M14 8h6a1 1 0 011 1v11a1 1 0 01-1 1H9a1 1 0 01-1-1v-6" />
    </svg>
  ),
  explored: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="8" r="2.5" />
      <circle cx="9" cy="18" r="2.5" />
      <path d="M8.3 7.1l7.4.8M7 8.4l1.4 7.2M16.4 10l-5.6 6.2" />
    </svg>
  ),
  knowledge: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 19.5A2.5 2.5 0 016.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
      <path d="M8 7h8M8 11h6" />
    </svg>
  ),
  lookup: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  ),
  settings: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  )
}

/** A conversation's icon in the recents, by the view it opens in. */
function recentIcon({ source, board }: ConversationMeta): React.JSX.Element {
  if (source === 'canvas') return board === 'free' ? ICONS.canvas : ICONS.chat
  return source === 'chat' ? ICONS['plain-chat'] : ICONS.lookup
}

function App(): React.JSX.Element {
  const [view, setView] = useState<View>('chat')
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const [transferKey, setTransferKey] = useState(0)
  const [showSearch, setShowSearch] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  // Lives here, not in Conversation, so a view switch cannot drop the draft.
  const [draft, setDraft] = useState('')
  const [draftAttachments, setDraftAttachments] = useState<ImageAttachment[]>([])
  /** A search result's query, waiting for main to open its conversation here. */
  const pendingFindRef = useRef<{ id: string; query: string } | null>(null)
  const findKeyRef = useRef(0)
  const [findRequest, setFindRequest] = useState<FindRequest | null>(null)
  /** A canvas term from Explored, kept until main answers `conversation-open` for it. */
  const pendingCanvasFocusRef = useRef<{ id: string; expansionId: number } | null>(null)
  const canvasFocusKeyRef = useRef(0)
  const [canvasFocus, setCanvasFocus] = useState<{
    canvasId: string
    expansionId: number
    key: number
  } | null>(null)
  const {
    state,
    toolActivity,
    rewriting,
    loading,
    send,
    stop,
    retry,
    regenerate,
    editMessage,
    expand,
    retryExpansion,
    editExpansion,
    dismissExpansion,
    undo,
    redo,
    toggleHighlight,
    transform,
    guide,
    fold,
    unfold,
    renameConversation,
    newChat,
    deleteConversation,
    loadConversation,
    addMaterials,
    removeMaterial,
    conversationId,
    conversationTitle,
    saveError
  } = useChatStreaming({
    onReplaceConversation: () => {
      setView('plain-chat')
      setTransferKey((k) => k + 1)
    }
  })

  const expansionHistory = useExpansionHistory(conversationId, state.turns)

  // One open conversation per board; a record opens only on its own, so never on both.
  const chat = useCanvas(undefined, CHAT_OPTIONS)
  const canvas = useCanvas(undefined, CANVAS_OPTIONS)
  const { openCanvas: openChat, newCanvas: startChat } = chat
  const { openCanvas, newCanvas } = canvas

  const features = useFeatures()
  const navEntries = useMemo(
    () => mainNavEntries.filter((entry) => !entry.feature || features[entry.feature]),
    [features]
  )

  // A view switched off in Settings while open falls back to the chat. Only on the switch:
  // a saved chat or look-up opened from a history still shows in the chat view.
  const [seenFeatures, setSeenFeatures] = useState(features)
  if (seenFeatures !== features) {
    setSeenFeatures(features)
    if (
      (view === 'plain-chat' && !features.chat) ||
      (view === 'lookup-guide' && !features.lookup)
    ) {
      setView('chat')
    }
  }

  const openNewChat = useCallback(() => {
    startChat()
    setView('chat')
  }, [startChat])

  /** Ctrl/Cmd+N: another of what is open, and a new chat from any other view. */
  const startNew = useCallback(() => {
    if (view === 'canvas') {
      newCanvas()
    } else if (view === 'plain-chat' && features.chat) {
      newChat()
    } else {
      openNewChat()
    }
  }, [features.chat, newCanvas, newChat, openNewChat, view])

  // First run: with no connection yet, land on adding one, unless the user already moved on.
  useEffect(() => {
    let cancelled = false
    window.api
      .loadModelConfig()
      .then((config) => {
        if (cancelled || !hasNoConnections(config)) return
        setSettingsTab('models')
        setView((current) => (current === 'chat' ? 'settings' : current))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Every history reaches this through main, which may raise a look-up's popup instead.
  useEffect(() => {
    return window.api.onConversationOpen(({ id, source, board }) => {
      const pending = pendingFindRef.current
      pendingFindRef.current = null
      const focus = pendingCanvasFocusRef.current
      pendingCanvasFocusRef.current = null
      setCanvasFocus(
        focus?.id === id && source === 'canvas'
          ? { canvasId: id, expansionId: focus.expansionId, key: ++canvasFocusKeyRef.current }
          : null
      )
      setFindRequest(
        pending?.id === id && source !== 'canvas'
          ? { conversationId: id, query: pending.query, key: ++findKeyRef.current }
          : null
      )
      if (source === 'canvas' && board === 'free') {
        setView('canvas')
        void openCanvas(id)
      } else if (source === 'canvas') {
        setView('chat')
        void openChat(id)
      } else {
        setView('plain-chat')
        void loadConversation(id)
      }
    })
  }, [openCanvas, openChat, loadConversation])

  const openConversation = useCallback((target: ConversationTarget) => {
    window.api.openConversation(target)
  }, [])

  /**
   * Opens a conversation with the find bar on `findQuery` (a search result, an explored term).
   * Main may raise a look-up's popup instead, which then leaves the query unused.
   */
  const openWithFind = useCallback((target: ConversationTarget, findQuery?: string) => {
    pendingFindRef.current = findQuery ? { id: target.id, query: findQuery } : null
    window.api.openConversation(target)
  }, [])

  /** A chat or look-up opens at the term through the find bar, a canvas at the term's card. */
  const openExploredTerm = useCallback(
    (place: TermPlace, label: string) => {
      if (place.source !== 'canvas') {
        openWithFind({ id: place.id, source: place.source }, label)
        return
      }
      pendingFindRef.current = null
      pendingCanvasFocusRef.current = { id: place.id, expansionId: place.expansionId }
      window.api.openConversation({ id: place.id, source: place.source })
    },
    [openWithFind]
  )

  const finishFindRequest = useCallback((key: number) => {
    setFindRequest((request) => (request?.key === key ? null : request))
  }, [])

  const openSearch = useCallback(() => setShowSearch(true), [])
  const closeSearch = useCallback(() => setShowSearch(false), [])
  const closeShortcuts = useCallback(() => setShowShortcuts(false), [])

  useEffect(() => {
    /* As a click on the sidebar does: the field left behind saves, such as a note being written. */
    const leaveField = (): void => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    }
    const handleShortcut = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented) return
      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setShowShortcuts(false)
        setShowSearch(true)
      } else if (key === '/') {
        e.preventDefault()
        setShowSearch(false)
        setShowShortcuts((open) => !open)
      } else if (key === 'n') {
        e.preventDefault()
        leaveField()
        setShowShortcuts(false)
        startNew()
      } else if (key === ',') {
        e.preventDefault()
        leaveField()
        setShowShortcuts(false)
        setView('settings')
      } else {
        const index = viewKeyIndex(e, navEntries.length)
        if (index === null) return
        e.preventDefault()
        leaveField()
        setShowShortcuts(false)
        setShowSearch(false)
        setView(navEntries[index].view)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [navEntries, startNew])

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          {/* The app's mark (#182): a heavy Δ with a gold diamond inside, as in build/icon.svg. */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              fillRule="evenodd"
              d="M12 1.97 23 22.03H1Z M12 7.47 5.06 19.75h13.89Z"
            />
            <path
              style={{ fill: 'var(--canvas-amber)' }}
              d="M12 12.69 14.61 15.3 12 17.91 9.39 15.3Z"
            />
          </svg>
          <span className="sidebar-brand-name">Delta Explorer</span>
        </div>
        <nav className="sidebar-nav">
          {navEntries.map((entry, index) => (
            <button
              key={entry.view}
              className={`sidebar-nav-item${view === entry.view ? ' active' : ''}`}
              title={`${entry.label} (Ctrl+${index + 1})`}
              aria-current={view === entry.view ? 'page' : undefined}
              onClick={(e) => {
                // A clicked tab lets go of focus, so Enter asks on the board rather than
                // pressing the tab again; one reached by key keeps it.
                if (e.detail > 0) e.currentTarget.blur()
                setView(entry.view)
              }}
            >
              {ICONS[entry.icon]}
              <span className="sidebar-nav-label">{entry.label}</span>
            </button>
          ))}
        </nav>
        <SidebarRecents
          activeId={
            view === 'chat'
              ? chat.canvasId
              : view === 'canvas'
                ? canvas.canvasId
                : view === 'plain-chat'
                  ? conversationId
                  : null
          }
          iconOf={recentIcon}
          onOpen={openConversation}
          onSeeAll={openSearch}
        />
        <div className="sidebar-divider sidebar-divider--bottom" />
        <nav className="sidebar-nav">
          <SidebarUpdate />
          <button
            className={`sidebar-nav-item${view === settingsNavEntry.view ? ' active' : ''}`}
            title={`${settingsNavEntry.label} (Ctrl+,)`}
            aria-current={view === settingsNavEntry.view ? 'page' : undefined}
            onClick={() => setView(settingsNavEntry.view)}
          >
            {ICONS[settingsNavEntry.icon]}
            <span className="sidebar-nav-label">{settingsNavEntry.label}</span>
          </button>
        </nav>
      </aside>
      <div className="app-main">
        {view === 'home' && (
          <HomeView
            features={features}
            onNavigate={setView}
            onOpenConversation={openConversation}
            onOpenSearch={openSearch}
          />
        )}
        {view === 'plain-chat' && (
          <ToolActivityContext.Provider value={toolActivity}>
            <ExpansionHistoryContext.Provider value={expansionHistory}>
              <Conversation
                state={state}
                rewriting={rewriting}
                loading={loading}
                onSend={send}
                onStop={stop}
                onRetry={retry}
                onRegenerate={regenerate}
                onEditMessage={editMessage}
                onRename={renameConversation}
                onDelete={deleteConversation}
                onNewChat={newChat}
                onOpenSearch={openSearch}
                searchOpen={showSearch}
                input={draft}
                onInputChange={setDraft}
                attachments={draftAttachments}
                onAttachmentsChange={setDraftAttachments}
                conversationId={conversationId}
                conversationTitle={conversationTitle}
                saveError={saveError}
                onExpand={expand}
                onFold={fold}
                onUnfold={unfold}
                onRetryExpansion={retryExpansion}
                onEditExpansion={editExpansion}
                onDismissExpansion={dismissExpansion}
                onUndo={undo}
                onRedo={redo}
                onHighlight={toggleHighlight}
                onTransform={transform}
                onGuidance={guide}
                transferKey={transferKey}
                findRequest={findRequest}
                onFindRequestDone={finishFindRequest}
                onMaterialsAdded={addMaterials}
                onMaterialRemove={removeMaterial}
              />
            </ExpansionHistoryContext.Provider>
          </ToolActivityContext.Provider>
        )}
        {view === 'chat' && (
          <CanvasView
            canvas={chat}
            onOpenSearch={openSearch}
            focusExpansion={canvasFocus}
            offerOtherBoard
          />
        )}
        {view === 'canvas' && (
          <FreeCanvasView
            canvas={canvas}
            onOpenSearch={openSearch}
            focusExpansion={canvasFocus}
            offerOtherBoard
          />
        )}
        {view === 'explored' && (
          <ExploredView onOpenTerm={openExploredTerm} onOpenNote={openWithFind} />
        )}
        {view === 'knowledge' && <KnowledgeView />}
        {view === 'lookup-guide' && <LookupGuideView />}
        {view === 'settings' && <Settings initialTab={settingsTab} onTryDemo={openNewChat} />}
      </div>
      {showSearch && (
        <ConversationSearch
          onSelect={openWithFind}
          onClose={closeSearch}
          openConversationIds={[conversationId, chat.canvasId, canvas.canvasId]}
        />
      )}
      {showShortcuts && <ShortcutsDialog onClose={closeShortcuts} />}
      <MemoryIndicator />
    </div>
  )
}

export default App
