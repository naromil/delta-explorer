import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  CanvasExpansionCard,
  CanvasMessageCard,
  CanvasPageCard,
  CanvasRect,
  CanvasSide
} from '@delta/core/canvas'
import type { ImageAttachment } from '@delta/core/attachments'
import type { DraftPictures } from '../../lib/draft-pictures'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { flattenMarkdown } from '@delta/core/rich-text'
import Markdown from '../../conversation/Markdown'
import type { GuidanceAction } from '../../conversation/useGuidanceHover'
import { TermText } from '../TermText'
import { ownPress, selectingIn } from '../../lib/editable'
import ToolActivityLine from '../../conversation/ToolActivityLine'
import { useToolActivity } from '../../lib/tool-activity'
import { nextPinned } from '../../lib/stick-to-bottom'
import { safeHref } from '../../lib/safe-url'
import type { CanvasCardStatus } from '../CanvasCardView'
import {
  ActionIcon,
  CARD_KIND_LABEL,
  CardPictures,
  CardQuestion,
  CardQuestionEditor,
  Skeleton
} from '../card-parts'
import type { CornerName } from './board-helpers'
import { cardKeyAction } from './card-keys'
import { titleFontSize } from './far-face'

export interface CanvasCardActions {
  /** The card's content changed height by itself (its question opened): fit it again. */
  onRefit: (id: string) => void
  onDragStart: (e: React.PointerEvent, id: string) => void
  onResizeStart: (e: React.PointerEvent, id: string) => void
  onStop: (id: string) => void
  /** Retry on a failed card, Regenerate on a finished one: both use its current size. */
  /** `viaKey`: Shift+R, which always asks first; the button asks only when later cards would go. */
  onRegenerate: (id: string, viaKey?: boolean) => void
  /** Returns `false` when the edit was not sent (the user declined a confirm). */
  onEdit: (id: string, question: string, pictures: ImageAttachment[]) => boolean | Promise<boolean>
  picturesRefused: () => string | null
  /** Brings pictures dropped or pasted on the board to a question being edited. */
  draftPictures: DraftPictures
  onDelete: (id: string) => void
  /** The keyboard's way to the `+`; a pointer goes through `onContinueStart`. */
  onContinue: (id: string, side: CanvasSide) => void
  onContinueStart: (e: React.PointerEvent, id: string, side: CanvasSide) => void
  onContextMenu: (e: React.MouseEvent) => void
  onOpenExpansion: (expansionId: number) => void
  /** Back along the session: an expansion's term, or the card a message continues. */
  onGoToSource: (id: string) => void
  /** Keys pressed while the card itself has focus (not a button or field inside it). */
  onCardKeyDown: (e: React.KeyboardEvent, id: string) => void
  /** A click that reached the card rather than a control inside it. */
  onCardClick: (e: React.MouseEvent, id: string) => void
  onCardMenu: (e: React.MouseEvent, id: string) => void
  onToggleCollapse: (id: string) => void
  /** Expand or Silence a guidance mark in this card's answer. */
  onGuidance: (id: string, mark: GuidanceMark, action: GuidanceAction) => void
}

interface CanvasCardViewProps extends CanvasCardActions {
  card: CanvasMessageCard | CanvasExpansionCard | CanvasPageCard
  rect: CanvasRect
  caption: string
  /** The question typed about an expanded term; a message's caption is its question. */
  question?: string
  /** The pictures sent with the question (T147). */
  pictures?: ImageAttachment[]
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
  /** A passage of the answer is being rewritten (T98), and shows so far once `writing`. */
  rewriting?: 'waiting' | 'writing'
  /** Why the card has no answer, when `status` is `failed`. */
  failure?: string
  dragging: boolean
  /** Whether each side's `+` has open space to sit in. */
  handleRight: boolean
  handleBottom: boolean
  /** Its height in the pile where cards overlap; a held card rises above all of them. */
  stackLevel: number
  /** The corner its resize handle sits on: the one on its free sides. */
  resizeCorner: CornerName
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

const COPIED_MS = 1500

function CanvasCardView(props: CanvasCardViewProps): React.JSX.Element {
  const { card, rect, caption, question, answer, expansions, highlights, status, failure } = props
  const { marks, title, rewriting, onGuidance, pictures, picturesRefused, draftPictures } = props
  const { dragging, handleRight, handleBottom, stackLevel, pulsing, dimmed, selected, onPath } =
    props
  const { continued, pulseTermId, onCardClick, onCardMenu, onToggleCollapse } = props
  const { onDragStart, onResizeStart, onRefit, onStop, onRegenerate, onEdit, onDelete } = props
  const { onContinue, onContinueStart } = props
  const { onContextMenu, onOpenExpansion, onGoToSource, onCardKeyDown } = props
  const cardId = card.id
  const handleGuidance = useCallback(
    (mark: GuidanceMark, action: GuidanceAction) => onGuidance(cardId, mark, action),
    [onGuidance, cardId]
  )
  const refit = useCallback(() => onRefit(cardId), [onRefit, cardId])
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
    function renderTerm(node: ExpansionNode, group: ExpansionNode[], inside: ExpansionNode[]) {
      const flat = flattenMarkdown(node.originalText).slice(0, 80)
      return (
        <span
          className={`queried canvas-term${group.some((item) => item.id === pulseTermId) ? ' is-pulsing' : ''}`}
          data-expansion-id={node.id}
          data-canvas-terms={group.map((item) => item.id).join(' ')}
          data-term-start={node.start}
          data-term-end={node.end}
          role="button"
          tabIndex={0}
          aria-label={`Go to the expansion of ${flat}`}
          title={node.title || node.prompt?.trim() || 'Go to this expansion'}
          onClick={(e) => {
            if (ownPress(e) && !selectingIn(e.currentTarget)) onOpenExpansion(node.id)
          }}
          onKeyDown={(e) => {
            if (!ownPress(e) || (e.key !== 'Enter' && e.key !== ' ')) return
            e.preventDefault()
            onOpenExpansion(node.id)
          }}
        >
          <TermText node={node} inside={inside} renderExpansion={renderTerm} />
        </span>
      )
    },
    [onOpenExpansion, pulseTermId]
  )

  const collapsed = card.collapsedFrom !== undefined
  const classes = [
    'canvas-card',
    `canvas-card--${card.kind}`,
    collapsed ? 'is-collapsed' : '',
    selected ? 'is-selected' : '',
    onPath ? 'is-on-path' : '',
    title ? '' : 'is-untitled',
    status === 'streaming' ? 'is-streaming' : '',
    rewriting ? 'is-rewriting' : '',
    status === 'failed' ? 'is-failed' : '',
    dragging ? 'is-dragging' : '',
    pulsing ? 'is-pulsing' : '',
    dimmed ? 'is-dimmed' : '',
    continued ? 'is-continued' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const canContinue = status === 'done' && !collapsed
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
  // Far out a finished titled card shows its title sized to fill the card; one collapsed to its
  // title bar, or without a title yet, shows its heading at the size a question gets.
  const face = title && status === 'done' && !collapsed ? title : undefined
  const faceStyle = face
    ? ({
        '--face-fit': `${titleFontSize(rect.w, rect.h, face)}px`,
        '--face-h': `${rect.h}px`
      } as React.CSSProperties)
    : undefined

  return (
    <article
      ref={articleRef}
      className={classes}
      data-canvas-card={card.id}
      data-color={card.color}
      tabIndex={0}
      aria-label={`${CARD_KIND_LABEL[card.kind]}: ${heading.slice(0, 120)}`}
      aria-busy={status === 'streaming' || rewriting !== undefined}
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.w,
          height: rect.h,
          '--card-width': `${rect.w}px`,
          zIndex: dragging ? undefined : stackLevel
        } as React.CSSProperties
      }
      onClick={(e) => onCardClick(e, card.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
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
      <div className="canvas-card-surface">
        <header
          className="canvas-card-header"
          title="Drag to move, double-click to zoom"
          onPointerDown={(e) => onDragStart(e, card.id)}
          onContextMenu={(e) => onCardMenu(e, card.id)}
        >
          <div className="canvas-card-caption">
            {card.kind !== 'message' ? (
              <span className="canvas-card-kind">{CARD_KIND_LABEL[card.kind]}</span>
            ) : null}
            <span title={heading}>{heading}</span>
          </div>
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
              className="canvas-icon-btn"
              aria-label={collapsed ? 'Expand (.)' : 'Collapse to title (.)'}
              title={collapsed ? 'Expand (.)' : 'Collapse to title (.)'}
              onClick={() => onToggleCollapse(card.id)}
            >
              <ActionIcon>
                <path d={collapsed ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} />
              </ActionIcon>
            </button>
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
          onScroll={handleBodyScroll}
        >
          {editing ? (
            <CardQuestionEditor
              question={card.kind === 'expansion' ? (question ?? '') : caption}
              optional={card.kind === 'expansion'}
              placeholder={
                card.kind === 'expansion'
                  ? `Ask something about “${caption.length > 40 ? `${caption.slice(0, 39)}…` : caption}”`
                  : 'Your question'
              }
              onCancel={finishEditing}
              pictures={pictures}
              draftPictures={draftPictures}
              picturesRefused={picturesRefused}
              onSubmit={(question, pictures) => {
                void Promise.resolve(onEdit(card.id, question, pictures)).then((edited) => {
                  if (edited) finishEditing()
                })
              }}
            />
          ) : (
            // While a rewrite is written, offsets in the shown text are not the answer's, so nothing
            // in it can be selected, expanded or marked.
            <div className="message-content" inert={rewriting === 'writing'}>
              {asked ? <CardQuestion text={asked} onResize={refit} /> : null}
              {pictures ? <CardPictures images={pictures} onResize={refit} /> : null}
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
        {collapsed ? null : (
          <span
            className="canvas-card-resize"
            data-corner={props.resizeCorner}
            title="Drag to resize"
            onPointerDown={(e) => onResizeStart(e, card.id)}
          />
        )}
        <div
          className={face ? 'canvas-card-lod is-title' : 'canvas-card-lod'}
          style={faceStyle}
          onPointerDown={(e) => onDragStart(e, card.id)}
          onContextMenu={(e) => onCardMenu(e, card.id)}
        >
          {face ?? heading}
        </div>
      </div>
      {canContinue && handleRight ? (
        <button
          type="button"
          className="canvas-continue canvas-continue--right"
          aria-label="Continue on the right (Shift+Enter)"
          title="Click to continue here (Shift+Enter). Drag to place it, or onto a new message to link."
          onPointerDown={(e) => onContinueStart(e, card.id, 'right')}
          onClick={(e) => {
            if (e.detail === 0) onContinue(card.id, 'right')
          }}
        >
          +
        </button>
      ) : null}
      {canContinue && handleBottom ? (
        <button
          type="button"
          className="canvas-continue canvas-continue--bottom"
          aria-label="Reply below (Enter)"
          title="Click to continue here (Enter). Drag to place it, or onto a new message to link."
          onPointerDown={(e) => onContinueStart(e, card.id, 'bottom')}
          onClick={(e) => {
            if (e.detail === 0) onContinue(card.id, 'bottom')
          }}
        >
          +
        </button>
      ) : null}
    </article>
  )
}

export default memo(CanvasCardView)
