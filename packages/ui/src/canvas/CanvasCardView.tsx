import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CanvasExpansionCard,
  CanvasMessageCard,
  CanvasPageCard,
  CanvasRect
} from '@delta/core/canvas'
import type { LinearRole } from '@delta/core/linear-canvas'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { flattenMarkdown } from '@delta/core/rich-text'
import Markdown from '../conversation/Markdown'
import type { GuidanceAction } from '../conversation/useGuidanceHover'
import { OriginalText } from '../conversation/ExpansionFrame'
import { selectingIn } from '../lib/editable'
import ToolActivityLine from '../conversation/ToolActivityLine'
import { useToolActivity } from '../lib/tool-activity'
import { nextPinned } from '../lib/stick-to-bottom'
import { safeHref } from '../lib/safe-url'
import { layerStyle } from './board-helpers'
import { cardKeyAction } from './card-keys'

export type CanvasCardStatus = 'streaming' | 'done' | 'failed'

export interface CanvasCardActions {
  onStop: (id: string) => void
  /** Retry on a failed card, Regenerate on a finished one: both use its current size. */
  /** `viaKey`: Shift+R, which always asks first; the button asks only when later cards would go. */
  onRegenerate: (id: string, viaKey?: boolean) => void
  /** Returns `false` when the edit was not sent (the user declined a confirm). */
  onEdit: (id: string, question: string) => boolean | Promise<boolean>
  onDelete: (id: string) => void
  /** The `+` under a card of the thread: the composer continues it (Enter does the same). */
  onContinue: (id: string) => void
  onContextMenu: (e: React.MouseEvent) => void
  onOpenExpansion: (expansionId: number) => void
  /** Back along the session: an expansion's term, or the card a message continues. */
  onGoToSource: (id: string) => void
  /** Keys pressed while the card itself has focus (not a button or field inside it). */
  onCardKeyDown: (e: React.KeyboardEvent, id: string) => void
  /** A click that reached the card rather than a control inside it. */
  onCardClick: (e: React.MouseEvent, id: string) => void
  onCardMenu: (e: React.MouseEvent, id: string) => void
  /** Expand or Silence a guidance mark in this card's answer. */
  onGuidance: (id: string, mark: GuidanceMark, action: GuidanceAction) => void
}

interface CanvasCardViewProps extends CanvasCardActions {
  card: CanvasMessageCard | CanvasExpansionCard | CanvasPageCard
  rect: CanvasRect
  caption: string
  /** The question typed about an expanded term; a message's caption is its question. */
  question?: string
  answer: string
  expansions: ExpansionNode[]
  highlights?: TextHighlight[]
  marks?: GuidanceMark[]
  /**
   * The answer's title in about ten words (T83): the title bar and the face far out show it
   * instead of the question, which moves to the top of the body.
   */
  title?: string
  status: CanvasCardStatus
  /** Why the card has no answer, when `status` is `failed`. */
  failure?: string
  /** The whole card, or its title bar alone (T89: cards off the main thread). */
  face: 'full' | 'title'
  /** How it takes part in the linear canvas: on a thread, or beside one. */
  role: LinearRole
  /** How many cards hang from it that are not shown. */
  hidden: number
  /** An expansion that lies over the card it expands (#167 A). */
  over: boolean
  /** How many layers down it is from the main card's: dimmed, and only a way back (T94). */
  behind: number
  /** The last card of the thread shows its `+`, for continuing it with the pointer. */
  continuable: boolean
  /** Its height in the pile where cards overlap. */
  stackLevel: number
  pulsing: boolean
  dimmed: boolean
  selected: boolean
  /** On the session history of the selected card. */
  onPath: boolean
  /** The card a rectangle being drawn, or a waiting draft, would continue. */
  continued: boolean
  /** An expanded term in this card to flash, after navigating back to it. */
  pulseTermId: number | null
}

/** Expansions here are cards, so a term has nothing to fold. */
const noop = (): void => undefined

const CARD_KIND_LABEL = { message: 'Question', expansion: 'Expansion', page: 'Page' } as const

/** What a title beside the thread is, said before its words. */
const ROLE_LABEL: Partial<Record<LinearRole, string>> = {
  branch: 'Branch',
  expansion: 'Expansion',
  visual: 'Visual'
}

function Skeleton({ lines }: { lines: number }): React.JSX.Element {
  return (
    <div className="canvas-skeleton" aria-label="Writing an answer">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} style={{ animationDelay: `${i * 90}ms` }} />
      ))}
    </div>
  )
}

const COPIED_MS = 1500

function ActionIcon({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

function CardQuestionEditor({
  question,
  placeholder,
  onSubmit,
  onCancel
}: {
  question: string
  placeholder: string
  onSubmit: (question: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(question)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const trimmed = draft.trim()

  // Not autoFocus: that scrolls the clipped plane, which only the viewport may move.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])
  return (
    <form
      className="canvas-card-edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (trimmed !== '') onSubmit(trimmed)
      }}
    >
      <textarea
        ref={inputRef}
        className="canvas-draft-input"
        aria-label="Edit question"
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (trimmed !== '') onSubmit(trimmed)
          }
        }}
      />
      <div className="canvas-draft-actions">
        <button type="button" className="btn btn--sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--sm btn--primary" disabled={trimmed === ''}>
          Send
        </button>
      </div>
    </form>
  )
}

function CanvasCardView(props: CanvasCardViewProps): React.JSX.Element {
  const { card, rect, caption, question, answer, expansions, highlights, status, failure } = props
  const { marks, title, onGuidance } = props
  const {
    face,
    role,
    hidden,
    over,
    behind,
    continuable,
    stackLevel,
    pulsing,
    dimmed,
    selected,
    onPath
  } = props
  const { continued, pulseTermId, onCardClick, onCardMenu } = props
  const { onStop, onRegenerate, onEdit, onDelete, onContinue } = props
  const { onContextMenu, onOpenExpansion, onGoToSource, onCardKeyDown } = props
  const cardId = card.id
  const handleGuidance = useCallback(
    (mark: GuidanceMark, action: GuidanceAction) => onGuidance(cardId, mark, action),
    [onGuidance, cardId]
  )
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)
  const articleRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(true)
  const lastTopRef = useRef(0)
  const lastStatusRef = useRef(status)

  // An answer that outgrows its card while streaming follows its newest line, as a
  // chat does; scrolling up lets go until the reader returns to the end.
  useLayoutEffect(() => {
    const body = bodyRef.current
    const started = status === 'streaming' && lastStatusRef.current !== 'streaming'
    lastStatusRef.current = status
    if (started) pinnedRef.current = true
    if (!body || status !== 'streaming' || !pinnedRef.current) return
    body.scrollTop = body.scrollHeight
    lastTopRef.current = body.scrollTop
  }, [answer, status])

  const handleBodyScroll = (): void => {
    const body = bodyRef.current
    if (!body) return
    const top = body.scrollTop
    const distance = Math.max(0, body.scrollHeight - top - body.clientHeight)
    pinnedRef.current = nextPinned(pinnedRef.current, lastTopRef.current, top, distance)
    lastTopRef.current = top
  }

  const finishEditing = (): void => {
    setEditing(false)
    articleRef.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(answer)
      setCopied(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        setCopied(false)
      }, COPIED_MS)
    } catch {
      /* clipboard unavailable — leave the button unchanged */
    }
  }

  const renderExpansion = useCallback(
    (node: ExpansionNode, group: ExpansionNode[]) => {
      const flat = flattenMarkdown(node.originalText).slice(0, 80)
      return (
        <span
          className={`queried canvas-term${group.some((item) => item.id === pulseTermId) ? ' is-pulsing' : ''}`}
          data-expansion-id={node.id}
          data-canvas-terms={group.map((item) => item.id).join(' ')}
          role="button"
          tabIndex={0}
          aria-label={`Go to the expansion of ${flat}`}
          title={node.prompt?.trim() || 'Go to this expansion'}
          onClick={(e) => {
            if (!selectingIn(e.currentTarget)) onOpenExpansion(node.id)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            onOpenExpansion(node.id)
          }}
        >
          <OriginalText text={node.originalText} />
        </span>
      )
    },
    [onOpenExpansion, pulseTermId]
  )

  // A title beside the thread shows its title bar alone; the card's stored collapse means nothing here.
  const collapsed = face === 'title'
  const classes = [
    'canvas-card',
    `canvas-card--${card.kind}`,
    collapsed ? 'is-collapsed is-title' : '',
    `is-${role}`,
    over ? 'is-over' : '',
    behind > 0 ? 'is-behind' : '',
    hidden > 0 ? 'has-folded' : '',
    selected ? 'is-selected' : '',
    onPath ? 'is-on-path' : '',
    status === 'streaming' ? 'is-streaming' : '',
    status === 'failed' ? 'is-failed' : '',
    pulsing ? 'is-pulsing' : '',
    dimmed ? 'is-dimmed' : '',
    continued ? 'is-continued' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const canContinue = status === 'done' && !collapsed && continuable
  const waiting = status === 'streaming' && answer === ''
  const toolActivity = useToolActivity()
  const activity =
    status !== 'streaming'
      ? undefined
      : card.kind === 'message'
        ? toolActivity.turns.get(card.turnId)
        : card.kind === 'expansion'
          ? toolActivity.expansions.get(card.expansionId)
          : undefined
  const expansionId = card.kind === 'expansion' ? card.expansionId : undefined
  // A page is the text it was opened on: nothing to edit or answer again.
  const answered = card.kind !== 'page'
  const pageUrl = card.kind === 'page' ? safeHref(card.url) : undefined
  const copyLabel = answered ? 'Copy answer' : 'Copy the page text'
  const label = question ? `${caption}: ${question}` : caption
  // A titled answer names itself in the title bar; the question is then the body's first line.
  const heading = title || label
  // Behind, a card of the thread is the way back to it and everything beside it is out of reach.
  const onThread = role === 'thread' || role === 'main'
  // A branch the model added says how it relates to the card it continues (`relation`).
  const roleLabel =
    !collapsed && role !== 'branch'
      ? undefined
      : role === 'branch' && card.kind === 'message' && card.relation
        ? card.relation
        : ROLE_LABEL[role]

  return (
    <article
      ref={articleRef}
      className={classes}
      data-canvas-card={card.id}
      data-color={card.color}
      tabIndex={0}
      inert={behind > 0 && !onThread}
      title={behind > 0 ? 'Click to go back to this card' : undefined}
      aria-label={`${CARD_KIND_LABEL[card.kind]}: ${heading.slice(0, 120)}`}
      aria-busy={status === 'streaming'}
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.w,
          height: rect.h,
          zIndex: stackLevel,
          ...layerStyle(behind)
        } as React.CSSProperties
      }
      onClick={(e) => onCardClick(e, card.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
        if (behind > 0) {
          onCardKeyDown(e, card.id)
          return
        }
        const action = cardKeyAction(e, { answered, status, collapsed, editing })
        if (action !== null) {
          e.preventDefault()
          if (action === 'edit') setEditing(true)
          // Regenerate's own path, but a key always asks first, even with no later cards (#133).
          else if (action === 'regenerate') onRegenerate(card.id, true)
          return
        }
        // Arrows move between cards, so paging is how a long answer is read.
        if ((e.key === 'PageDown' || e.key === 'PageUp') && bodyRef.current) {
          e.preventDefault()
          const page = bodyRef.current.clientHeight * 0.85
          bodyRef.current.scrollBy({ top: e.key === 'PageDown' ? page : -page, behavior: 'smooth' })
          return
        }
        onCardKeyDown(e, card.id)
      }}
    >
      <div className="canvas-card-surface" inert={behind > 0}>
        <header
          className="canvas-card-header"
          title={collapsed ? 'Click to read, Ctrl+click to open it here' : undefined}
          onContextMenu={(e) => onCardMenu(e, card.id)}
        >
          <div className="canvas-card-caption">
            {roleLabel || card.kind !== 'message' ? (
              <span className="canvas-card-kind">{roleLabel ?? CARD_KIND_LABEL[card.kind]}</span>
            ) : null}
            <span title={label}>{heading}</span>
          </div>
          {hidden > 0 ? (
            <span
              className="canvas-card-folded"
              title={`${hidden} more ${hidden === 1 ? 'card hangs' : 'cards hang'} from this one. ${onThread ? 'Ctrl+click to show them.' : 'Read it to see them.'}`}
            >
              +{hidden}
            </span>
          ) : null}
          <div className="canvas-card-actions">
            {card.kind === 'message' && card.parentId !== undefined ? (
              <button
                type="button"
                className="canvas-icon-btn"
                data-drop="1"
                aria-label="Previous card (B)"
                title="Previous card (B)"
                onClick={() => onGoToSource(card.id)}
              >
                <ActionIcon>
                  <path d="M9 14L4 9l5-5" />
                  <path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
                </ActionIcon>
              </button>
            ) : null}
            {status === 'streaming' ? (
              <button
                type="button"
                className="canvas-icon-btn"
                aria-label="Stop (Esc)"
                title="Stop (Esc)"
                onClick={() => onStop(card.id)}
              >
                Stop
              </button>
            ) : null}
            {status === 'failed' && !editing ? (
              <button
                type="button"
                className="canvas-icon-btn"
                onClick={() => onRegenerate(card.id)}
              >
                Retry
              </button>
            ) : null}
            {pageUrl ? (
              <a
                className="canvas-icon-btn"
                data-drop="1"
                href={pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${pageUrl}`}
                aria-label="Open the page"
              >
                <ActionIcon>
                  <path d="M14 4h6v6" />
                  <path d="M20 4l-9 9" />
                  <path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" />
                </ActionIcon>
              </a>
            ) : null}
            {answer !== '' && status !== 'failed' ? (
              <button
                type="button"
                className="canvas-icon-btn"
                data-drop="4"
                aria-label={copied ? 'Copied' : copyLabel}
                title={copied ? 'Copied' : copyLabel}
                onClick={() => void handleCopy()}
              >
                <ActionIcon>
                  {copied ? (
                    <path d="M20 6L9 17l-5-5" />
                  ) : (
                    <>
                      <rect x="9" y="9" width="12" height="12" rx="2" />
                      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                    </>
                  )}
                </ActionIcon>
              </button>
            ) : null}
            {answered && status !== 'streaming' && !editing && !collapsed ? (
              <button
                type="button"
                className="canvas-icon-btn"
                data-drop="2"
                aria-label="Edit and resend (E)"
                title="Edit and resend (E)"
                onClick={() => setEditing(true)}
              >
                <ActionIcon>
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4z" />
                </ActionIcon>
              </button>
            ) : null}
            {answered && status === 'done' && !editing && !collapsed ? (
              <button
                type="button"
                className="canvas-icon-btn"
                data-drop="3"
                aria-label="Regenerate at this size (Shift+R)"
                title="Regenerate at this size (Shift+R)"
                onClick={() => onRegenerate(card.id)}
              >
                <ActionIcon>
                  <path d="M20 11a8 8 0 1 0-2.34 5.66" />
                  <path d="M20 4v7h-7" />
                </ActionIcon>
              </button>
            ) : null}
            <button
              type="button"
              className="canvas-icon-btn canvas-icon-btn--close"
              aria-label="Delete (Delete)"
              title="Delete (Delete)"
              onClick={() => onDelete(card.id)}
            >
              ×
            </button>
          </div>
        </header>
        <div className="canvas-card-progress" aria-hidden="true" />
        <div
          ref={bodyRef}
          className="canvas-card-body"
          data-turn-id={card.turnId}
          data-expansion-id={expansionId}
          onContextMenu={onContextMenu}
          onScroll={handleBodyScroll}
        >
          {editing ? (
            <CardQuestionEditor
              question={card.kind === 'expansion' ? (question ?? '') : caption}
              placeholder={
                card.kind === 'expansion'
                  ? `Ask something about “${caption.length > 40 ? `${caption.slice(0, 39)}…` : caption}”`
                  : 'Your question'
              }
              onCancel={finishEditing}
              onSubmit={(question) => {
                void Promise.resolve(onEdit(card.id, question)).then((edited) => {
                  if (edited) finishEditing()
                })
              }}
            />
          ) : (
            <div className="message-content">
              {title && label ? <p className="canvas-card-question">{label}</p> : null}
              {waiting ? (
                activity ? (
                  <>
                    <ToolActivityLine label={activity} />
                    <Skeleton lines={3} />
                  </>
                ) : (
                  <Skeleton lines={4} />
                )
              ) : null}
              {status === 'failed' ? <p className="canvas-card-failure">{failure}</p> : null}
              {!waiting && status !== 'failed' ? (
                <Markdown
                  source={answer}
                  expansions={expansions}
                  highlights={highlights}
                  marks={marks}
                  onGuidance={status === 'done' ? handleGuidance : undefined}
                  onFold={noop}
                  onUnfold={noop}
                  renderExpansion={renderExpansion}
                />
              ) : null}
              {!waiting && activity ? (
                <div className="canvas-card-activity">
                  <ToolActivityLine label={activity} />
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {canContinue ? (
        <button
          type="button"
          className="canvas-continue canvas-continue--bottom"
          aria-label="Continue below (Enter)"
          title="Continue below (Enter)"
          onClick={() => onContinue(card.id)}
        >
          +
        </button>
      ) : null}
    </article>
  )
}

export default memo(CanvasCardView)
