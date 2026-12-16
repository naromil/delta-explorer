import type { AnswerLength } from '@delta/core/answer-length'
import { useCallback, useRef, useState, useEffect } from 'react'
import type { ImageAttachment } from '@delta/core/attachments'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@delta/core/attachments'
import type { ConversationState } from '@delta/core/conversation'
import { CONVERSATION_TITLE_MAX_LENGTH, lastUserTurnId } from '@delta/core/conversation'
import {
  ContextMenu,
  ExpandPrompt,
  confirmAction,
  ExpandSelectionBar,
  useExpansionContextMenu,
  useImageAttachments
} from '@delta/ui/conversation'
import type { ExpandRequest, HighlightRequest, TransformHandler } from '@delta/ui/conversation'
import { useStickToBottom } from '@delta/ui/lib/stick-to-bottom'
import { attachmentSrc } from '@delta/ui/lib/image-attachments'
import { useMaterialsDrop } from '@delta/ui/lib/materials-drop'
import {
  AnswerLengthChip,
  ANSWER_LENGTH_KEYS_HINT,
  handleAnswerLengthKey,
  MaterialChips
} from '@delta/ui/conversation'
import type { MaterialRef } from '@delta/core/materials'
import { dropQuestion } from '@delta/core/materials'
import { previewTransforms } from '@delta/core/transform'
import type { PendingTransform } from '@delta/core/transform'
import Turn from './Turn'
import type { GuidanceHandler } from '../../hooks/useChatStreaming'
import { useUndoKeys } from '../../hooks/useUndoKeys'
import FindBar from './FindBar'
import type { FindRequest } from './find-text'

const NOTHING_TO_UNDO = (): boolean => false

interface ConversationProps {
  state: ConversationState
  loading: boolean
  /** `answerLength` is the preset chosen with Alt+1–3 (T86); none lets the model choose. */
  onSend: (content: string, attachments?: ImageAttachment[], answerLength?: AnswerLength) => void
  onStop: () => void
  onRetry: (turnId: number) => void
  onRegenerate?: (turnId: number) => void
  onEditMessage?: (turnId: number, content: string) => void
  onRename?: (title: string) => void
  onDelete?: () => Promise<void>
  onNewChat: () => void
  onOpenSearch?: () => void
  searchOpen?: boolean
  /** The composer draft is owned by the caller so it survives unmounting. */
  input: string
  onInputChange: (value: string) => void
  attachments: ImageAttachment[]
  onAttachmentsChange: React.Dispatch<React.SetStateAction<ImageAttachment[]>>
  onExpand: ExpandRequest
  onFold: (id: number) => void
  onUnfold: (id: number) => void
  onRetryExpansion?: (expansionId: number) => void
  onEditExpansion?: (expansionId: number, prompt: string) => void
  onDismissExpansion?: (expansionId: number) => void
  /** Ctrl/Cmd+Z brings back a removed answer; Shift or Y removes it again. */
  onUndo?: () => boolean
  onRedo?: () => boolean
  onHighlight?: HighlightRequest
  /** Offers Transform on an answer's selection (T90); the look-up popup has none. */
  onTransform?: TransformHandler
  /** Passages being rewritten now; the ones with words so far show in place (T98). */
  rewriting?: readonly PendingTransform[]
  onGuidance?: GuidanceHandler
  hideToolbar?: boolean
  transferKey?: number
  conversationId?: string | null
  conversationTitle?: string | null
  saveError?: string | null
  /** A search result to show: the find bar opens on its query once that conversation is here. */
  findRequest?: FindRequest | null
  onFindRequestDone?: (key: number) => void
  /** Files and folders dropped on this chat (T77); without it, only images can be dropped. */
  onMaterialsAdded?: (items: MaterialRef[]) => void
  onMaterialRemove?: (id: string) => void
}

const NO_REWRITES: readonly PendingTransform[] = []

const SUGGESTIONS = [
  'What have I been learning recently?',
  'Map out a field that is new to me',
  'Explain a concept step by step'
]

function Conversation({
  state,
  rewriting = NO_REWRITES,
  loading,
  onSend,
  onStop,
  onRetry,
  onRegenerate,
  onEditMessage,
  onRename,
  onDelete,
  onNewChat,
  onOpenSearch,
  searchOpen = false,
  input,
  onInputChange,
  attachments,
  onAttachmentsChange,
  onExpand,
  onFold,
  onUnfold,
  onRetryExpansion,
  onEditExpansion,
  onDismissExpansion,
  onUndo,
  onRedo,
  onHighlight,
  onTransform,
  onGuidance,
  hideToolbar = false,
  transferKey,
  conversationId,
  conversationTitle,
  saveError,
  findRequest = null,
  onFindRequestDone,
  onMaterialsAdded,
  onMaterialRemove
}: ConversationProps): React.JSX.Element {
  const { scrollRef, atBottom, pin, jumpToLatest, release } = useStickToBottom(state.turns)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const {
    notice: attachNotice,
    busy: attaching,
    addFiles,
    showNotice: showAttachNotice
  } = useImageAttachments(attachments, onAttachmentsChange)
  /*
   * Other files and folders dropped on the box belong to this chat (T77). With nothing typed
   * and no answer coming, the drop asks about them at once, as a drop on the canvas does: no
   * step after the drop (#146). A drop beside a draft only adds them; the draft asks.
   */
  const materialsDropped = useCallback(
    (items: MaterialRef[]): void => {
      onMaterialsAdded?.(items)
      if (input.trim() !== '' || attachments.length > 0 || attaching || loading) return
      pin()
      onSend(dropQuestion(items))
    },
    [attaching, attachments.length, input, loading, onMaterialsAdded, onSend, pin]
  )
  const materialsDrop = useMaterialsDrop(materialsDropped, showAttachNotice)
  const [exporting, setExporting] = useState(false)
  const [exported, setExported] = useState(false)
  const [toolbarError, setToolbarError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)
  /** Find in conversation: `null` while closed, otherwise how often Ctrl/Cmd+F asked for it. */
  const [findKey, setFindKey] = useState<number | null>(null)
  /** The query a search result opened the bar with; its key remounts the bar. */
  const [findSeed, setFindSeed] = useState<{ query: string; key: number } | null>(null)
  const [appliedFind, setAppliedFind] = useState<FindRequest | null>(null)
  const exportSavedTimerRef = useRef<number | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  /** Up in an empty composer: which message to edit, and a key so a repeat opens it again. */
  const [editRequest, setEditRequest] = useState<{ turnId: number; key: number } | null>(null)
  const [titleDraft, setTitleDraft] = useState('')
  const titleSettledRef = useRef(false)
  const turnsRef = useRef(state.turns)
  const conversationIdRef = useRef(conversationId)

  useEffect(() => {
    turnsRef.current = state.turns
  }, [state.turns])
  useEffect(() => {
    conversationIdRef.current = conversationId
  }, [conversationId])

  // A confirmation waits, and meanwhile the popup can open another conversation here: an answer
  // given for one must not act on the next (turn ids repeat across conversations).
  const stillOpen = (id: string | null | undefined): boolean => conversationIdRef.current === id
  const {
    ctxMenu,
    expandPrompt,
    selectionBar,
    notice,
    handleContextMenu,
    regenerateExpansion,
    removeExpansion,
    editExpansion: startEditingExpansion,
    pickExpansionAnswer,
    closeContextMenu,
    closeExpandPrompt,
    dismissNotice
  } = useExpansionContextMenu({
    turns: state.turns,
    onExpand,
    onUnfold,
    onRetryExpansion,
    onEditExpansion,
    onDismissExpansion,
    onHighlight,
    onTransform,
    allowImages: true
  })

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    return () => {
      if (exportSavedTimerRef.current !== null) window.clearTimeout(exportSavedTimerRef.current)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const handleFind = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return
      if (e.key.toLowerCase() !== 'f' || searchOpen) return
      e.preventDefault()
      setFindKey((key) => (key ?? 0) + 1)
    }
    window.addEventListener('keydown', handleFind)
    return () => window.removeEventListener('keydown', handleFind)
  }, [searchOpen])

  // Taken while rendering, so the bar opens in the same commit as the loaded turns.
  if (findRequest && findRequest !== appliedFind && findRequest.conversationId === conversationId) {
    setAppliedFind(findRequest)
    setFindSeed({ query: findRequest.query, key: findRequest.key })
    setFindKey((key) => (key ?? 0) + 1)
  }

  useEffect(() => {
    if (appliedFind) onFindRequestDone?.(appliedFind.key)
  }, [appliedFind, onFindRequestDone])

  const closeFind = useCallback((): void => {
    setFindKey(null)
    setFindSeed(null)
    textareaRef.current?.focus()
  }, [])

  const fillComposer = (text: string): void => {
    onInputChange(text)
    textareaRef.current?.focus()
  }

  useEffect(() => {
    pin()
  }, [transferKey, pin])

  useEffect(() => {
    pin()
  }, [conversationId, pin])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [input])

  useEffect(() => {
    if (searchOpen) closeContextMenu()
  }, [searchOpen, closeContextMenu])

  // Escape stops generation unless something on top of the chat claims it first
  // (context menu, expand prompt, search, title editor, message editor).
  useEffect(() => {
    if (!loading) return
    const handleEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (ctxMenu || expandPrompt || searchOpen) return
      e.preventDefault()
      onStop()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [loading, ctxMenu, expandPrompt, searchOpen, onStop])

  useUndoKeys(
    onUndo ?? NOTHING_TO_UNDO,
    onRedo ?? NOTHING_TO_UNDO,
    !!onUndo && !ctxMenu && !expandPrompt && !searchOpen
  )

  const [answerLength, setAnswerLength] = useState<AnswerLength | undefined>(undefined)

  const editLastMessage = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
    if (input !== '' || attachments.length > 0 || loading || !onEditMessage) return
    const turnId = lastUserTurnId(state.turns)
    if (turnId === null) return
    e.preventDefault()
    setEditRequest((previous) => ({ turnId, key: (previous?.key ?? 0) + 1 }))
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (handleAnswerLengthKey(e, setAnswerLength)) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    } else if (e.key === 'ArrowUp') {
      editLastMessage(e)
    }
  }

  const handleSend = (): void => {
    const trimmed = input.trim()
    if ((trimmed === '' && attachments.length === 0) || attaching || loading) return
    pin()
    onInputChange('')
    onAttachmentsChange([])
    // A length is for the answer it was chosen for; the next one starts with none.
    setAnswerLength(undefined)
    onSend(trimmed, attachments, answerLength)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) return
    e.preventDefault()
    void addFiles(images)
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const files = Array.from(e.dataTransfer.files)
    // Images still attach to the message; anything else (a PDF, notes, a folder) is materials.
    const images = files.filter((f) => f.type.startsWith('image/'))
    const others = files.filter((f) => !f.type.startsWith('image/'))
    if (images.length > 0) void addFiles(images)
    if (others.length > 0 && onMaterialsAdded) materialsDrop.onDrop(e, others)
  }

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>): void => {
    void addFiles(Array.from(e.target.files ?? []))
    // Picking the same file twice must fire `change` again.
    e.target.value = ''
  }

  const handleExport = async (): Promise<void> => {
    if (!conversationId || exporting) return
    if (exportSavedTimerRef.current !== null) {
      window.clearTimeout(exportSavedTimerRef.current)
      exportSavedTimerRef.current = null
    }
    setExported(false)
    setToolbarError(null)
    setExporting(true)
    try {
      const result = await window.api.exportConversation(conversationId)
      if (result.ok) {
        setExported(true)
        exportSavedTimerRef.current = window.setTimeout(() => {
          exportSavedTimerRef.current = null
          setExported(false)
        }, 2000)
      } else if (result.error !== 'Canceled.') {
        setToolbarError(result.error)
      }
    } catch (err) {
      setToolbarError(err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(false)
    }
  }

  const handleCopy = async (): Promise<void> => {
    if (!conversationId) return
    setToolbarError(null)
    try {
      const result = await window.api.copyConversation(conversationId)
      if (!result.ok) {
        setToolbarError(result.error)
        return
      }
      setCopied(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        setCopied(false)
      }, 2000)
    } catch (err) {
      setToolbarError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!onDelete || !conversationId) return
    const label = conversationTitle ? `“${conversationTitle}”` : 'this conversation'
    const asked = conversationId
    const confirmed = await confirmAction({
      message: `Delete ${label}?`,
      detail: 'This cannot be undone.',
      confirmLabel: 'Delete'
    })
    if (!confirmed || !stillOpen(asked)) return
    setToolbarError(null)
    try {
      await onDelete()
    } catch (err) {
      setToolbarError(err instanceof Error ? err.message : 'Failed to delete conversation.')
    }
  }

  const beginTitleEdit = (): void => {
    if (!onRename || !conversationTitle) return
    titleSettledRef.current = false
    setTitleDraft(conversationTitle)
    setEditingTitle(true)
  }

  const commitTitle = (): void => {
    if (titleSettledRef.current) return
    titleSettledRef.current = true
    setEditingTitle(false)
    onRename?.(titleDraft)
  }

  const cancelTitleEdit = (): void => {
    titleSettledRef.current = true
    setEditingTitle(false)
  }

  const handleRegenerate = useCallback(
    (turnId: number) => {
      if (!onRegenerate) return
      const turns = turnsRef.current
      const index = turns.findIndex((turn) => turn.id === turnId)
      if (index < 0) return
      if (index === turns.length - 1) {
        onRegenerate(turnId)
        return
      }
      const removed = turns.length - index
      const asked = conversationIdRef.current
      void confirmAction({
        message: 'Regenerate this answer?',
        detail: `${removed} later message${removed === 1 ? '' : 's'} will be removed.`,
        confirmLabel: 'Regenerate'
      }).then((confirmed) => {
        if (confirmed && conversationIdRef.current === asked) onRegenerate(turnId)
      })
    },
    [onRegenerate]
  )

  const handleEditMessage = useCallback(
    async (turnId: number, content: string): Promise<boolean> => {
      if (!onEditMessage) return false
      const turns = turnsRef.current
      const index = turns.findIndex((turn) => turn.id === turnId)
      if (index < 0) return false
      // The answer right after the edited message is always replaced; only
      // warn when the edit also drops a longer tail of the conversation.
      const removed = turns.length - index - 1
      if (removed > 1) {
        const asked = conversationIdRef.current
        const confirmed = await confirmAction({
          message: 'Resend this message?',
          detail: `${removed} later messages will be removed.`,
          confirmLabel: 'Resend'
        })
        if (!confirmed || conversationIdRef.current !== asked) return false
      }
      pin()
      onEditMessage(turnId, content)
      return true
    },
    [onEditMessage, pin]
  )

  const lastUserId = lastUserTurnId(state.turns)
  const shownTurns = previewTransforms(state.turns, rewriting)
  const visibleTurns = shownTurns.filter(
    (t) => t.content !== '' || (t.role === 'assistant' && loading)
  )

  return (
    <main className="chat">
      {!hideToolbar && (
        <div className="chat-toolbar">
          <button className="new-chat-button" onClick={onNewChat} title="New chat (Ctrl+N)">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 4v16M4 12h16"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            New chat
          </button>
          <button
            className="new-chat-button"
            onClick={onOpenSearch}
            aria-label="Search conversations"
            title="Search conversations (Ctrl+K)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2" fill="none" />
              <path
                d="M21 21l-4.35-4.35"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            Search
          </button>
          {conversationId && (
            <button
              className="new-chat-button"
              onClick={handleExport}
              disabled={exporting}
              aria-label="Export conversation"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
              {exporting ? 'Exporting…' : exported ? 'Saved' : 'Export'}
            </button>
          )}
          {conversationId && (
            <button
              className="new-chat-button"
              onClick={() => void handleCopy()}
              aria-label="Copy conversation as markdown"
              title="Copy the whole conversation as markdown"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M9 9h10a1 1 0 011 1v10a1 1 0 01-1 1H9a1 1 0 01-1-1V10a1 1 0 011-1zM16 9V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
          {conversationId && onDelete && (
            <button
              className="new-chat-button"
              onClick={() => void handleDelete()}
              aria-label="Delete conversation"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12M9 7V4h6v3"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
              Delete
            </button>
          )}
          {toolbarError && (
            <span className="chat-export-error" role="alert">
              {toolbarError}
            </span>
          )}
          {conversationTitle &&
            (editingTitle ? (
              <input
                className="chat-title chat-title-input"
                value={titleDraft}
                maxLength={CONVERSATION_TITLE_MAX_LENGTH}
                autoFocus
                aria-label="Conversation title"
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitTitle()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelTitleEdit()
                  }
                }}
              />
            ) : onRename ? (
              <button
                type="button"
                className="chat-title chat-title-button"
                title={conversationTitle}
                aria-label="Rename conversation"
                onClick={beginTitleEdit}
              >
                {conversationTitle}
              </button>
            ) : (
              <span className="chat-title" title={conversationTitle}>
                {conversationTitle}
              </span>
            ))}
        </div>
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {loading ? 'Delta Explorer is responding' : ''}
      </div>
      {findKey !== null && (
        <FindBar
          key={findSeed?.key ?? 0}
          rootRef={scrollRef}
          signal={state.turns}
          focusKey={findKey}
          seed={findSeed?.query}
          onReveal={release}
          onClose={closeFind}
        />
      )}
      <div className="chat-scroll" ref={scrollRef}>
        {state.context && (
          <details className="chat-screen-context">
            <summary>Screen context</summary>
            <p>{state.context}</p>
          </details>
        )}
        {visibleTurns.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-inner">
              <h1 className="empty-title">Grow with me</h1>
              <p className="empty-subtitle">
                Ask anything, or start from one of these. Delta Explorer remembers what matters from
                every conversation.
              </p>
              <div className="empty-suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    className="empty-suggestion"
                    onClick={() => fillComposer(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="message-list">
            {visibleTurns.map((turn) => (
              <div
                key={turn.id}
                className="message-turn"
                data-turn-id={turn.id}
                onContextMenu={handleContextMenu}
              >
                <Turn
                  turn={turn}
                  rewriting={
                    shownTurns !== state.turns &&
                    rewriting.some((item) => item.text !== null && item.target.turnId === turn.id)
                  }
                  loading={loading}
                  onFold={onFold}
                  onUnfold={onUnfold}
                  onRetry={onRetry}
                  onRegenerate={onRegenerate ? handleRegenerate : undefined}
                  onEdit={onEditMessage ? handleEditMessage : undefined}
                  onRetryExpansion={regenerateExpansion}
                  onEditExpansion={startEditingExpansion}
                  onDismissExpansion={removeExpansion}
                  onPickExpansionAnswer={pickExpansionAnswer}
                  onGuidance={onGuidance}
                  editRequest={editRequest?.turnId === turn.id ? editRequest.key : undefined}
                  editByKey={turn.id === lastUserId}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="composer">
        {!atBottom && visibleTurns.length > 0 && (
          <button className="jump-latest" onClick={jumpToLatest}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12l7 7 7-7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Latest
          </button>
        )}
        {saveError && (
          <p className="composer-notice" role="alert">
            {saveError}
          </p>
        )}
        {attachNotice && (
          <p className="composer-notice" role="status">
            {attachNotice}
          </p>
        )}
        {onMaterialRemove && (
          <MaterialChips
            className="composer-materials"
            items={state.materials ?? []}
            onRemove={onMaterialRemove}
          />
        )}
        {attachments.length > 0 && (
          <div className="composer-attachments">
            {attachments.map((attachment, index) => (
              <div key={index} className="composer-attachment">
                <img
                  src={attachmentSrc(attachment)}
                  alt={attachment.name}
                  title={attachment.name}
                />
                <button
                  type="button"
                  className="composer-attachment-remove"
                  aria-label={`Remove ${attachment.name}`}
                  onClick={() => onAttachmentsChange((prev) => prev.filter((_, i) => i !== index))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="composer-box" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={handleFilePicked}
          />
          <button
            type="button"
            className="composer-attach"
            onClick={() => fileInputRef.current?.click()}
            disabled={attaching || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
            aria-label="Attach images"
            title="Attach images"
          >
            <svg
              viewBox="0 0 24 24"
              className="icon"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 01-7.8-7.8l9.2-9.2a3.7 3.7 0 015.2 5.2l-9.2 9.2a1.8 1.8 0 01-2.6-2.6l8.5-8.5" />
            </svg>
          </button>
          <textarea
            ref={textareaRef}
            className="composer-input"
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder="Message Delta Explorer..."
            aria-label="Message Delta Explorer"
            title={ANSWER_LENGTH_KEYS_HINT}
            rows={1}
          />
          <AnswerLengthChip value={answerLength} onClear={() => setAnswerLength(undefined)} />
          {loading ? (
            <button
              className="composer-send composer-stop"
              onClick={onStop}
              aria-label="Stop generating (Esc)"
              title="Stop generating (Esc)"
            >
              <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
                <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button
              className="composer-send"
              onClick={handleSend}
              disabled={attaching || (input.trim() === '' && attachments.length === 0)}
              aria-label="Send message"
            >
              <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
                <path d="M4 12l16-8-6 16-2-7-8-1z" fill="currentColor" />
              </svg>
            </button>
          )}
        </div>
        <div className="composer-meta">
          <p className="composer-hint">Delta Explorer can make mistakes. Check important info.</p>
          <span className="composer-keys">
            <kbd className="kbd">Enter</kbd> send
            <span className="keys-sep" aria-hidden="true">
              ·
            </span>
            <kbd className="kbd">Shift</kbd>
            <kbd className="kbd">Enter</kbd> newline
            <span className="keys-sep" aria-hidden="true">
              ·
            </span>
            <kbd className="kbd">Alt</kbd>
            <kbd className="kbd">1–3</kbd> length
          </span>
        </div>
      </div>
      <ContextMenu state={ctxMenu} onClose={closeContextMenu} />
      <ExpandPrompt state={expandPrompt} onClose={closeExpandPrompt} />
      <ExpandSelectionBar state={selectionBar} />
      {notice ? (
        <div className="expand-notice" role="status" onClick={dismissNotice}>
          {notice}
        </div>
      ) : null}
    </main>
  )
}

export default Conversation
