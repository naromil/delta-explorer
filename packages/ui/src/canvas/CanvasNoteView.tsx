import { memo, useEffect, useRef, useState } from 'react'
import type { CanvasNoteCard, CanvasRect } from '@delta/core/canvas'
import { flattenMarkdown } from '@delta/core/rich-text'
import type { SquareEdges } from '@delta/core/linear-canvas'
import { joinClasses, layerStyle } from './board-helpers'
import Markdown from '../conversation/Markdown'

const noop = (): void => undefined
const noExpansion = (): null => null

interface NoteEditorProps {
  text: string
  onCommit: (text: string) => void
  onCancel: () => void
}

/** Enter makes a new line, so Ctrl+Enter or clicking away is what finishes. */
function NoteEditor({ text, onCommit, onCancel }: NoteEditorProps): React.JSX.Element {
  const [value, setValue] = useState(text)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const finishedRef = useRef(false)

  // Not autoFocus: that scrolls the clipped plane, which only the viewport may move.
  useEffect(() => {
    const input = inputRef.current
    input?.focus({ preventScroll: true })
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [])

  const finish = (action: () => void): void => {
    if (finishedRef.current) return
    finishedRef.current = true
    action()
  }

  return (
    <textarea
      ref={inputRef}
      className="canvas-note-input"
      aria-label="Note text"
      placeholder="Write a note…"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(() => onCommit(value))}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(onCancel)
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          finish(() => onCommit(value))
        }
      }}
    />
  )
}

interface CanvasNoteDraftProps {
  rect: CanvasRect
  /** Its corners where it joins the card it is written after. */
  square?: SquareEdges
  onCommit: (text: string) => void
  onCancel: () => void
}

/** A note before it has any text: blank, it never reaches the canvas or its history. */
export function CanvasNoteDraft({
  rect,
  square,
  onCommit,
  onCancel
}: CanvasNoteDraftProps): React.JSX.Element {
  return (
    <article
      className={`canvas-card canvas-card--note is-editing${joinClasses(square)}`}
      data-canvas-draft=""
      style={{ transform: `translate(${rect.x}px, ${rect.y}px)`, width: rect.w, height: rect.h }}
    >
      <div className="canvas-card-surface">
        <NoteEditor text="" onCommit={onCommit} onCancel={onCancel} />
      </div>
    </article>
  )
}

interface CanvasNoteViewProps {
  card: CanvasNoteCard
  editing: boolean
  selected: boolean
  /** Its height in the pile where cards overlap. */
  stackLevel: number
  /** The whole note, or one line of it beside the thread (T89). */
  face: 'full' | 'title'
  /** How many layers down it is from the main card's: dimmed, and only a way back (T94). */
  behind: number
  /** Its corners where it joins the cards above and below it on the thread. */
  square?: SquareEdges
  /** Another branch of a fork, which a drag puts in another place (T97). */
  movable: boolean
  dragging: boolean
  /** Whether it stands on a thread, so a click on it while behind goes back to it. */
  onThread: boolean
  pulsing: boolean
  dimmed: boolean
  /** A connection being drawn starts or would end here. */
  continued: boolean
  onClick: (e: React.MouseEvent, id: string) => void
  onDragStart: (e: React.PointerEvent, id: string) => void
  onKeyDown: (e: React.KeyboardEvent, id: string) => void
  onMenu: (e: React.MouseEvent, id: string) => void
  onEdit: (id: string | null) => void
  onCommit: (id: string, text: string) => void
}

function CanvasNoteView(props: CanvasNoteViewProps): React.JSX.Element {
  const { card, editing, selected, stackLevel, face, pulsing, dimmed, continued } = props
  const {
    behind,
    square,
    movable,
    dragging,
    onDragStart,
    onThread,
    onClick,
    onKeyDown,
    onMenu,
    onEdit,
    onCommit
  } = props
  const { rect } = card
  const articleRef = useRef<HTMLElement>(null)
  const classes = [
    'canvas-card',
    'canvas-card--note',
    editing ? 'is-editing' : '',
    dragging ? 'is-dragging' : '',
    selected ? 'is-selected' : '',
    face === 'title' ? 'is-title' : '',
    behind > 0 ? 'is-behind' : '',
    pulsing ? 'is-pulsing' : '',
    dimmed ? 'is-dimmed' : '',
    continued ? 'is-continued' : ''
  ]
    .filter(Boolean)
    .join(' ')
    .concat(joinClasses(square))

  const stopEditing = (): void => {
    onEdit(null)
    articleRef.current?.focus({ preventScroll: true })
  }

  return (
    <article
      ref={articleRef}
      className={classes}
      data-canvas-card={card.id}
      data-color={card.color}
      tabIndex={0}
      inert={behind > 0 && !onThread}
      aria-label={`Note: ${card.text.slice(0, 120)}`}
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.w,
        height: rect.h,
        zIndex: stackLevel,
        ...layerStyle(behind)
      }}
      onClick={(e) => onClick(e, card.id)}
      onPointerDown={movable ? (e) => onDragStart(e, card.id) : undefined}
      onContextMenu={behind > 0 ? undefined : (e) => onMenu(e, card.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
        if (behind === 0 && (e.key === 'e' || e.key === 'E' || e.key === 'F2')) {
          e.preventDefault()
          onEdit(card.id)
          return
        }
        onKeyDown(e, card.id)
      }}
    >
      <div className="canvas-card-surface" inert={behind > 0}>
        {editing ? (
          <NoteEditor
            text={card.text}
            onCancel={stopEditing}
            onCommit={(text) => {
              onCommit(card.id, text)
              stopEditing()
            }}
          />
        ) : face === 'title' ? (
          <div className="canvas-note-body canvas-note-title" title={card.text}>
            <span className="canvas-card-kind">Note</span> {flattenMarkdown(card.text)}
          </div>
        ) : (
          <div
            className="canvas-note-body"
            title="Double-click to edit"
            onDoubleClick={() => onEdit(card.id)}
          >
            {card.text.trim() === '' ? (
              <p className="canvas-note-empty">Double-click to write</p>
            ) : (
              <div className="message-content">
                <Markdown
                  source={card.text}
                  expansions={[]}
                  anchored={false}
                  onFold={noop}
                  onUnfold={noop}
                  renderExpansion={noExpansion}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

export default memo(CanvasNoteView)
