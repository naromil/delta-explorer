import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CanvasExpansionCard,
  CanvasMessageCard,
  CanvasPageCard,
  CanvasRect
} from '@delta/core/canvas'
import type { LinearRole, SquareEdges } from '@delta/core/linear-canvas'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { flattenMarkdown } from '@delta/core/rich-text'
import Markdown from '../conversation/Markdown'
import type { GuidanceAction } from '../conversation/useGuidanceHover'
import { OriginalText } from '../conversation/ExpansionFrame'
import { selectingIn } from '../lib/editable'
import ToolActivityLine from '../conversation/ToolActivityLine'
import { useToolActivity } from '../lib/tool-activity'
import { safeHref } from '../lib/safe-url'
import { canScrollBy, joinClasses, layerStyle } from './board-helpers'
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
  /** The card's content changed height by itself (its question opened): fit it again. */
  onRefit: (id: string) => void
  /** Keys pressed while the card itself has focus (not a button or field inside it). */
  onCardKeyDown: (e: React.KeyboardEvent, id: string) => void
  /** A click that reached the card rather than a control inside it. */
  onCardClick: (e: React.MouseEvent, id: string) => void
  onCardMenu: (e: React.MouseEvent, id: string) => void
  /** A press on the title bar of a card beside the thread, which may turn into a drag. */
  onDragStart: (e: React.PointerEvent, id: string) => void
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
   * The answer's title in about ten words (T83): the title bar shows it instead of the
   * question, which always opens the body.
   */
  title?: string
  status: CanvasCardStatus
  /** Why the card has no answer, when `status` is `failed`. */
  failure?: string
  /** A passage of the answer is being rewritten (T98), and shows so far once `writing`. */
  rewriting?: 'waiting' | 'writing'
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
  /** Its corners where it joins the cards above and below it on the thread. */
  square?: SquareEdges
  /** Stands beside the thread, so a drag moves it to the other side or another place (T97). */
  movable: boolean
  dragging: boolean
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

/**
 * What was asked, as the body's first lines: two at most, and the rest on a click or Enter. Only
 * a question that was cut is a button.
 */
function CardQuestion({
  text,
  onResize
}: {
  text: string
  onResize: () => void
}): React.JSX.Element {
  const textRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)

  useLayoutEffect(() => {
    const element = textRef.current
    if (!element || open) return
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, text])

  const toggle = (): void => {
    setOpen(!open)
    onResize()
  }

  return (
    <p
      className={`canvas-card-question${open ? ' is-open' : ''}${cut ? ' is-cut' : ''}`}
      {...(cut
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-expanded': open,
            title: open ? 'Show two lines' : 'Show the whole question',
            onClick: (e: React.MouseEvent<HTMLElement>) => {
              if (!selectingIn(e.currentTarget)) toggle()
            },
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              toggle()
            }
          }
        : {})}
    >
      <span ref={textRef}>{text}</span>
    </p>
  )
}

function CanvasCardView(props: CanvasCardViewProps): React.JSX.Element {
  const {
    card,
    rect,
    caption,
    question,
    answer,
    expansions,
    highlights,
    status,
    failure,
    rewriting
  } = props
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
  const { square, movable, dragging, onDragStart } = props
  const { continued, pulseTermId, onCardClick, onCardMenu } = props
  const { onStop, onRegenerate, onEdit, onDelete, onContinue } = props
  const { onContextMenu, onOpenExpansion, onRefit, onCardKeyDown } = props
  const cardId = card.id
  const handleGuidance = useCallback(
    (mark: GuidanceMark, action: GuidanceAction) => onGuidance(cardId, mark, action),
    [onGuidance, cardId]
  )
  const refit = useCallback(() => onRefit(cardId), [onRefit, cardId])
  // Parsing an answer is the slow part of drawing a card, and a switch to another branch brings a
  // dozen titles at once: a card that has only been a title holds no answer until it is read (T104).
  const [drawn, setDrawn] = useState(face === 'full')
  if (face === 'full' && !drawn) setDrawn(true)
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)
  const articleRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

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
    dragging ? 'is-dragging' : '',
    behind > 0 ? 'is-behind' : '',
    hidden > 0 ? 'has-folded' : '',
    selected ? 'is-selected' : '',
    onPath ? 'is-on-path' : '',
    title ? '' : 'is-untitled',
    status === 'streaming' ? 'is-streaming' : '',
    rewriting ? 'is-rewriting' : '',
    status === 'failed' ? 'is-failed' : '',
    pulsing ? 'is-pulsing' : '',
    dimmed ? 'is-dimmed' : '',
    continued ? 'is-continued' : ''
  ]
    .filter(Boolean)
    .join(' ')
    .concat(joinClasses(square))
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
  const noting =
    status !== 'done' || collapsed
      ? undefined
      : card.kind === 'message'
        ? toolActivity.notes.turns.get(card.turnId)
        : card.kind === 'expansion'
          ? toolActivity.notes.expansions.get(card.expansionId)
          : undefined
  const expansionId = card.kind === 'expansion' ? card.expansionId : undefined
  // A page is the text it was opened on: nothing to edit or answer again.
  const answered = card.kind !== 'page'
  const pageUrl = card.kind === 'page' ? safeHref(card.url) : undefined
  const copyLabel = answered ? 'Copy answer' : 'Copy the page text'
  const label = question ? `${caption}: ${question}` : caption
  // The title bar names the answer once it has a title; the question opens the body from the
  // start, so nothing moves down when the title comes. A visual's question is only its title.
  const heading = title || label
  const asked = answered && !(card.kind === 'message' && card.visual) ? label : ''
  // Behind, a card of the thread is the way back to it and everything beside it is out of reach.
  const onThread = role === 'thread' || role === 'main'
  // A card the model added says how it relates to the one it continues (`relation`), on the thread
  // as beside it: joined cards have no line between them to write it on (T97).
  const relation = card.kind === 'message' && !card.visual ? card.relation : undefined
  const roleLabel =
    relation !== undefined && (onThread || role === 'branch')
      ? relation
      : !collapsed && role !== 'branch'
        ? undefined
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
      aria-busy={status === 'streaming' || rewriting !== undefined}
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.w,
          height: rect.h,
          '--card-width': `${rect.w}px`,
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
        // Paging reads on inside a card with text left to scroll (a page's); a card fitted to its
        // answer has none, so the board moves the view instead.
        if ((e.key === 'PageDown' || e.key === 'PageUp') && bodyRef.current) {
          const page = bodyRef.current.clientHeight * 0.85 * (e.key === 'PageDown' ? 1 : -1)
          if (canScrollBy(bodyRef.current, 0, page)) {
            e.preventDefault()
            bodyRef.current.scrollBy({ top: page, behavior: 'smooth' })
            return
          }
        }
        onCardKeyDown(e, card.id)
      }}
    >
      <div className="canvas-card-surface" inert={behind > 0}>
        <header
          className="canvas-card-header"
          title={
            collapsed ? 'Click to read, Ctrl+click to open it here, drag to move it' : undefined
          }
          onContextMenu={(e) => onCardMenu(e, card.id)}
          onPointerDown={movable ? (e) => onDragStart(e, card.id) : undefined}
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
                aria-label="Regenerate (Shift+R)"
                title="Regenerate (Shift+R)"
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
          onContextMenu={rewriting === 'writing' ? undefined : onContextMenu}
        >
          {!drawn ? null : editing ? (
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
            // While a rewrite is written, offsets in the shown text are not the answer's, so nothing
            // in it can be selected, expanded or marked.
            <div className="message-content" inert={rewriting === 'writing'}>
              {asked ? <CardQuestion text={asked} onResize={refit} /> : null}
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
        {noting ? (
          <div className="canvas-card-noting">
            <ToolActivityLine label={noting} />
          </div>
        ) : null}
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
