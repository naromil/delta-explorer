import type { SquareEdges } from '@delta/core/linear-canvas'
import { joinClasses } from './board-helpers'
import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import { imagesQuestion } from '@delta/core/attachments'
import { useEffect, useRef, useState } from 'react'
import type { CanvasLinkContext, CanvasRect } from '@delta/core/canvas'
import { LOOKUP_DEFAULT_QUERY } from '@delta/core/prompts'
import { AnswerLengthChip } from '../conversation/AnswerLengthChip'
import { AttachedImages } from '../conversation/AttachedImages'
import { useImageAttachments } from '../conversation/useImageAttachments'
import { pastedFiles, splitPictures } from '../lib/materials-drop'
import { LengthPicker } from '../conversation/LengthPicker'
import {
  ANSWER_LENGTH_KEYS_HINT,
  CARD_LENGTH_KEYS_HINT,
  handleAnswerLengthKey,
  handleLengthStepKey
} from '../lib/answer-length'
import type { DraftPictures } from '../lib/draft-pictures'
import { useTakesPictures } from '../lib/draft-pictures'
import type { TypedQuestion } from './kept-drafts'

export interface CanvasDraftSession {
  id: string
  label: string
}

/** Something the composer sends besides the question. */
export interface CanvasDraftContext {
  id: string
  label: string
  /** A note is always sent whole; undefined for one. */
  context: CanvasLinkContext | undefined
  /** Linked further up this branch, so it comes along and can only be changed on its link. */
  inherited: boolean
}

interface CanvasDraftProps {
  draftKey: number
  /** What was typed in it before its board left the screen. */
  typed?: TypedQuestion
  onTyped: (typed: TypedQuestion) => void
  rect: CanvasRect
  /** Its corners where it joins the card it continues. */
  square?: SquareEdges
  /**
   * The linear board: the length sizes the card (T142), so the board holds it. Elsewhere the card is
   * sized by hand and the draft keeps its own length, starting with `initialAnswerLength`.
   */
  sized?: {
    length: AnswerLength | undefined
    onLength: (length: AnswerLength | undefined) => void
  }
  /** The length it asks for until the user picks another; none lets the model choose. */
  initialAnswerLength?: AnswerLength
  /** The words a question of `chars` characters leaves room for, where the card's size sets it. */
  wordsHeld?: (chars: number, pictures: number) => number
  /** Brings the pictures dropped or pasted elsewhere on the board (T147). */
  pictures: DraftPictures
  picturesRefused: () => string | null
  /** What the empty field says. */
  placeholder?: string
  /** Beside the buttons while nothing is being linked. */
  hint?: string
  /** The free board sizes a draft by a corner: where the handle sits, and the press on it. */
  resize?: { corner: string; onStart: (e: React.PointerEvent) => void }
  /** It, or the card it is kept against, is following the pointer, so it must not ease after it. */
  held: boolean
  /** Cards this rectangle could continue, newest first; empty means a new session. */
  sessions: CanvasDraftSession[]
  parentId: string | undefined
  /** How many selected cards the question is about. */
  sourceCount: number
  context: CanvasDraftContext[]
  /** Roughly how much the links send, and whether some of it had to be cut. */
  contextTokens: number
  contextClipped: boolean
  /** Something held over it would link if let go. */
  linkTarget: boolean
  /** Why it cannot be sent yet (the answer it continues is still being written), or null. */
  waiting: string | null
  /** It continues a web page, so a blank question asks for a summary. */
  onPage: boolean
  onParentChange: (parentId: string | undefined) => void
  /** Typing in a draft that is off screen brings it back. */
  onActivity: () => void
  onContextMode: (id: string, context: CanvasLinkContext) => void
  onContextRemove: (id: string) => void
  /**
   * Alt+arrows on the free board: steps to grow (1) or shrink (-1) by: the width through the
   * presets (T87), the height by the board's step (`resizeKeyStep`).
   */
  onResizeBy?: (stepsW: number, stepsH: number) => void
  /** `answerLength` is the preset chosen with Alt+1–3 (T86); none leaves it to the card or the model. */
  onSubmit: (question: string, answerLength?: AnswerLength, pictures?: ImageAttachment[]) => void
  onCancel: () => void
}

const NEW_SESSION = ''
const LABEL_CHARS = 32

function shortLabel(label: string): string {
  const flat = label.replace(/\s+/g, ' ').trim()
  return flat.length > LABEL_CHARS ? `${flat.slice(0, LABEL_CHARS - 1)}…` : flat || 'Untitled'
}

function formatTokens(tokens: number): string {
  return tokens < 1000 ? `${tokens}` : `${(tokens / 1000).toFixed(1)}k`
}

function ContextChip({
  item,
  onMode,
  onRemove
}: {
  item: CanvasDraftContext
  onMode: (id: string, context: CanvasLinkContext) => void
  onRemove: (id: string) => void
}): React.JSX.Element {
  const label = shortLabel(item.label)
  if (item.inherited) {
    return (
      <span className="canvas-draft-chip is-inherited" title={`Linked earlier: ${item.label}`}>
        <span className="canvas-draft-chip-label">{label}</span>
      </span>
    )
  }
  const next = item.context === 'branch' ? 'card' : 'branch'
  return (
    <span className="canvas-draft-chip" title={item.label}>
      <span className="canvas-draft-chip-label">{label}</span>
      {item.context ? (
        <button
          type="button"
          title={
            item.context === 'branch'
              ? 'Sends the whole branch up to this card. Click to send only this card.'
              : 'Sends only this card. Click to send the whole branch up to it.'
          }
          onClick={() => onMode(item.id, next)}
        >
          {item.context === 'branch' ? 'Branch' : 'Card'}
        </button>
      ) : null}
      <button type="button" aria-label={`Remove ${label}`} onClick={() => onRemove(item.id)}>
        ×
      </button>
    </span>
  )
}

/** A drawn rectangle waiting for its question: the canvas's composer. */
function CanvasDraft({
  draftKey,
  typed,
  onTyped,
  rect,
  square,
  sized,
  initialAnswerLength,
  wordsHeld,
  pictures,
  picturesRefused,
  placeholder = 'What should go here?',
  hint = '',
  resize,
  held,
  sessions,
  parentId,
  sourceCount,
  context,
  contextTokens,
  contextClipped,
  linkTarget,
  waiting,
  onPage,
  onParentChange,
  onActivity,
  onContextMode,
  onContextRemove,
  onResizeBy,
  onSubmit,
  onCancel
}: CanvasDraftProps): React.JSX.Element {
  const [question, setQuestion] = useState(typed?.question ?? '')
  const [ownLength, setOwnLength] = useState<AnswerLength | undefined>(
    typed ? typed.answerLength : initialAnswerLength
  )
  const answerLength = sized ? sized.length : ownLength
  const setAnswerLength = sized?.onLength ?? setOwnLength
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [images, setImages] = useState<ImageAttachment[]>(typed?.pictures ?? [])
  const { notice, busy, addFiles } = useImageAttachments(images, setImages, picturesRefused)
  const trimmed = question.trim()
  // Sent with no words, pictures are asked about as a dropped file is.
  const wordless =
    images.length > 0 ? imagesQuestion(images.length) : onPage ? LOOKUP_DEFAULT_QUERY : ''
  const asked = trimmed || wordless
  const canSend = asked !== '' && waiting === null && !busy

  // Not autoFocus: that scrolls the clipped plane, which only the viewport may move.
  useEffect(() => {
    const input = inputRef.current
    input?.focus({ preventScroll: true })
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [])

  useEffect(() => {
    onTyped({
      key: draftKey,
      question,
      answerLength,
      ...(images.length > 0 ? { pictures: images } : {})
    })
  }, [answerLength, draftKey, images, onTyped, question])

  const takesPictures = useTakesPictures(pictures, (files) => {
    void addFiles(files)
    inputRef.current?.focus({ preventScroll: true })
  })

  const submit = (): void => {
    if (canSend) onSubmit(asked, answerLength, images)
  }

  // A picture is this question's; other files go on to the board, which keeps them for all of them.
  const handlePaste = (e: React.ClipboardEvent): void => {
    const files = pastedFiles(e.nativeEvent)
    if (files.length === 0 || splitPictures(files).others.length > 0) return
    e.preventDefault()
    onActivity()
    void addFiles(files)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (handleAnswerLengthKey(e, setAnswerLength)) return
    if (sized && handleLengthStepKey(e, answerLength, setAnswerLength)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    } else if (onResizeBy && e.altKey && e.key.startsWith('Arrow')) {
      e.preventDefault()
      e.stopPropagation()
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
        e.key
      ]
      if (step) onResizeBy(step[0], step[1])
    }
  }

  return (
    <article
      className={`canvas-card canvas-card--draft${held ? ' is-held' : ''}${
        linkTarget ? ' is-link-target' : ''
      }${joinClasses(square)}`}
      data-canvas-draft=""
      style={{ transform: `translate(${rect.x}px, ${rect.y}px)`, width: rect.w, height: rect.h }}
      {...takesPictures}
    >
      <form
        className="canvas-card-surface canvas-draft"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="canvas-draft-meta">
          {sessions.length === 0 ? (
            <span>
              {sourceCount > 0
                ? `About ${sourceCount === 1 ? 'this card' : `these ${sourceCount} cards`}`
                : 'New session'}
            </span>
          ) : (
            <label className="canvas-draft-session">
              <span>Continues</span>
              <select
                value={parentId ?? NEW_SESSION}
                title="Which conversation this answer follows. Only that history is sent."
                onChange={(e) =>
                  onParentChange(e.target.value === NEW_SESSION ? undefined : e.target.value)
                }
              >
                {sessions.map((session) => (
                  <option key={session.id} value={session.id}>
                    {shortLabel(session.label)}
                  </option>
                ))}
                <option value={NEW_SESSION}>Nothing (new session)</option>
              </select>
            </label>
          )}
          {sized ? (
            <LengthPicker value={answerLength} onChange={setAnswerLength} />
          ) : wordsHeld && !answerLength ? (
            <span
              className="canvas-draft-words"
              title="How long the answer will be. Drag the corner or press Alt+arrows to change it."
            >
              ≈ {wordsHeld(trimmed.length, images.length)} words
            </span>
          ) : (
            <AnswerLengthChip value={answerLength} onClear={() => setAnswerLength(undefined)} />
          )}
        </div>
        <textarea
          ref={inputRef}
          className="canvas-draft-input"
          aria-label="Question"
          placeholder={onPage ? 'Ask about this page, or press Enter to summarize it' : placeholder}
          value={question}
          title={sized ? CARD_LENGTH_KEYS_HINT : ANSWER_LENGTH_KEYS_HINT}
          onChange={(e) => {
            setQuestion(e.target.value)
            onActivity()
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        <AttachedImages
          images={images}
          onRemove={(index) => setImages((prev) => prev.filter((_, i) => i !== index))}
        />
        {context.length > 0 ? (
          <div className="canvas-draft-context" aria-label="Context sent with this question">
            {context.map((item) => (
              <ContextChip
                key={item.id}
                item={item}
                onMode={onContextMode}
                onRemove={onContextRemove}
              />
            ))}
            {contextTokens > 0 ? (
              <span
                className="canvas-draft-context-size"
                title={
                  contextClipped
                    ? 'This was too long to send whole, so the oldest or furthest part is left out.'
                    : 'Roughly how much these links add to the request.'
                }
              >
                ≈ {formatTokens(contextTokens)} tokens{contextClipped ? ' (cut to fit)' : ''}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="canvas-draft-actions">
          <span className="canvas-draft-hint" role={notice ? 'status' : undefined}>
            {linkTarget ? 'Drop to link' : (notice ?? hint)}
          </span>
          {waiting ? (
            <span className="canvas-draft-waiting" role="status">
              {waiting}
            </span>
          ) : null}
          <button type="button" className="btn btn--sm" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn--sm btn--primary" disabled={!canSend}>
            Ask
          </button>
        </div>
        {resize ? (
          <div
            className="canvas-card-resize"
            data-corner={resize.corner}
            title="Drag to resize"
            onPointerDown={resize.onStart}
          />
        ) : null}
      </form>
    </article>
  )
}

export default CanvasDraft
