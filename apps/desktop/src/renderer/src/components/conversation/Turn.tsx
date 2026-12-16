import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { Turn as TurnType } from '@delta/core/conversation'
import type { ExpansionNode, GuidanceMark } from '@delta/core/rich-text'
import { attachmentSrc } from '@delta/ui/lib/image-attachments'
import { ExpansionFrame, Markdown, ToolActivityLine, useToolActivity } from '@delta/ui/conversation'
import type { FramePopupAt, GuidanceAction } from '@delta/ui/conversation'
import type { GuidanceHandler } from '../../hooks/useChatStreaming'

interface TurnProps {
  turn: TurnType
  loading: boolean
  onFold: (id: number) => void
  onUnfold: (id: number) => void
  /**
   * A passage shows as it is being rewritten (T98). Offsets in the shown text are not the
   * answer's then, so nothing in it can be selected, expanded or marked.
   */
  rewriting?: boolean
  onRetry?: (turnId: number) => void
  onRegenerate?: (turnId: number) => void
  /** Returns `false` when the edit was not sent (e.g. the user cancelled a confirm). */
  /** Resolves true once the edit is sent (it may first ask to drop later messages). */
  onEdit?: (turnId: number, content: string) => Promise<boolean>
  onRetryExpansion?: (expansionId: number) => void
  onEditExpansion?: (expansionId: number, at: FramePopupAt) => void
  onDismissExpansion?: (expansionId: number) => void
  onPickExpansionAnswer?: (expansionId: number, at: FramePopupAt) => void
  /** Expand or Silence a guidance mark, in this turn or in one of its expansions. */
  onGuidance?: GuidanceHandler
  /** Opens the editor each time it changes to a new number (Up in an empty composer). */
  editRequest?: number
  /** The last message: Up in an empty composer edits it, and its Edit button says so. */
  editByKey?: boolean
}

function Turn({
  turn,
  rewriting = false,
  loading,
  onFold,
  onUnfold,
  onRetry,
  onRegenerate,
  onEdit,
  onRetryExpansion,
  onEditExpansion,
  onDismissExpansion,
  onPickExpansionAnswer,
  onGuidance,
  editRequest,
  editByKey = false
}: TurnProps): React.JSX.Element {
  const isUser = turn.role === 'user'
  const hasAttachments = (turn.attachments?.length ?? 0) > 0
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState('')
  const editRef = useRef<HTMLTextAreaElement>(null)
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const el = editRef.current
    if (!editing || !el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [editing, editDraft])

  const beginEdit = (): void => {
    setEditDraft(turn.content)
    setEditing(true)
  }

  // Each new request opens the editor once, during render rather than in an effect, so a
  // later content or loading change cannot reopen it.
  const [seenEditRequest, setSeenEditRequest] = useState(editRequest)
  if (editRequest !== seenEditRequest) {
    setSeenEditRequest(editRequest)
    if (editRequest !== undefined && onEdit && !loading) beginEdit()
  }

  const submitEdit = (): void => {
    const trimmed = editDraft.trim()
    if ((trimmed === '' && !hasAttachments) || loading || !onEdit) return
    void onEdit(turn.id, trimmed).then((sent) => {
      if (sent) setEditing(false)
    })
  }

  const handleEditKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setEditing(false)
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submitEdit()
    }
  }

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(turn.content)
      setCopied(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        setCopied(false)
      }, 1500)
    } catch {
      /* clipboard unavailable — leave the label unchanged */
    }
  }

  const isStreamingPlaceholder = turn.content === '' && loading && !isUser
  const activity = useToolActivity().turns.get(turn.id)

  const turnId = turn.id
  const handleGuidance = useCallback(
    (mark: GuidanceMark, action: GuidanceAction) => onGuidance?.({ turnId }, mark, action),
    [onGuidance, turnId]
  )
  const handleFrameGuidance = useCallback(
    (expansionId: number, mark: GuidanceMark, action: GuidanceAction) =>
      onGuidance?.({ turnId, expansionId }, mark, action),
    [onGuidance, turnId]
  )

  // Stable across streamed chunks, so memoized nested frames are not invalidated.
  const renderExpansion = useCallback(
    (node: ExpansionNode, group: ExpansionNode[]) => (
      <ExpansionFrame
        node={node}
        group={group}
        onFold={onFold}
        onUnfold={onUnfold}
        onRetry={onRetryExpansion}
        onEdit={onEditExpansion}
        onDismiss={onDismissExpansion}
        onPickAnswer={onPickExpansionAnswer}
        onGuidance={onGuidance ? handleFrameGuidance : undefined}
      />
    ),
    [
      onGuidance,
      handleFrameGuidance,
      onFold,
      onUnfold,
      onRetryExpansion,
      onEditExpansion,
      onDismissExpansion,
      onPickExpansionAnswer
    ]
  )

  return (
    <div
      className={`message message-${isUser ? 'user' : 'assistant'}`}
      aria-busy={isStreamingPlaceholder || undefined}
    >
      <div className="message-avatar" aria-hidden="true">
        {isUser ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2L2 22h20L12 2z" />
          </svg>
        )}
      </div>
      <div className="message-body">
        {hasAttachments && (
          <div className="message-attachments">
            {turn.attachments?.map((attachment, index) => (
              <img
                key={index}
                className="message-attachment"
                src={attachmentSrc(attachment)}
                alt={attachment.name}
                title={attachment.name}
              />
            ))}
          </div>
        )}
        {isStreamingPlaceholder ? (
          <div className="message-content">
            {activity ? (
              <ToolActivityLine label={activity} />
            ) : (
              <>
                <div className="loading-dots" aria-hidden="true">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
                <span className="sr-only">Delta Explorer is responding</span>
              </>
            )}
          </div>
        ) : editing ? (
          <div className="message-content message-edit">
            <textarea
              ref={editRef}
              className="message-edit-input"
              value={editDraft}
              autoFocus
              aria-label="Edit message"
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={handleEditKeyDown}
            />
            <div className="message-edit-actions">
              <button type="button" className="btn btn--sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={submitEdit}
                disabled={loading || (editDraft.trim() === '' && !hasAttachments)}
              >
                Send
              </button>
            </div>
          </div>
        ) : turn.content === '' && hasAttachments ? null : (
          <div className={`message-content${turn.error ? ' error' : ''}`} inert={rewriting}>
            <Markdown
              source={turn.content}
              expansions={turn.expansions}
              highlights={turn.highlights}
              marks={turn.marks}
              onGuidance={onGuidance && !isUser ? handleGuidance : undefined}
              onFold={onFold}
              onUnfold={onUnfold}
              renderExpansion={renderExpansion}
            />
            {activity && loading && !isUser ? (
              <div className="message-tool-activity">
                <ToolActivityLine label={activity} />
              </div>
            ) : null}
            {turn.error && onRetry && (
              <button className="message-retry" onClick={() => onRetry(turn.id)}>
                Retry
              </button>
            )}
          </div>
        )}
        {(turn.content !== '' || hasAttachments) && !editing && (
          <div className="message-actions">
            {turn.content !== '' && (
              <button
                type="button"
                className="message-copy"
                onClick={() => void handleCopy()}
                title="Copy message"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="9" width="12" height="12" rx="2" />
                  <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                </svg>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            {isUser && onEdit && !loading && (
              <button
                type="button"
                className="message-edit-button"
                onClick={beginEdit}
                title={editByKey ? 'Edit and resend (↑ in an empty composer)' : 'Edit and resend'}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4z" />
                </svg>
                Edit
              </button>
            )}
            {!isUser && onRegenerate && !isStreamingPlaceholder && (
              <button
                type="button"
                className="message-regenerate"
                onClick={() => onRegenerate(turn.id)}
                title="Regenerate answer"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 11a8 8 0 1 0-2.34 5.66" />
                  <path d="M20 4v7h-7" />
                </svg>
                Regenerate
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(Turn)
