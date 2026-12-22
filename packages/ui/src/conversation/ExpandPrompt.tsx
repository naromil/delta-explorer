import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ImageAttachment } from '@delta/core/attachments'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@delta/core/attachments'
import type { AnswerLength } from '@delta/core/answer-length'
import type { CanvasExpansionSide } from '@delta/core/canvas'
import {
  DEFAULT_EXPANSION_SIZE,
  defaultAnswerLengthForWidth,
  steppedCardWidth
} from '@delta/core/canvas'
import { AnswerLengthChip } from './AnswerLengthChip'
import { useImageAttachments } from './useImageAttachments'
import { attachmentSrc } from '../lib/image-attachments'
import { ANSWER_LENGTH_KEYS_HINT, handleAnswerLengthKey } from '../lib/answer-length'
import { useBoardPreferences } from '../lib/board-preferences'

/** Where a canvas expansion stands and how wide it is (T89: "Expansions have layout configuration"). */
export interface ExpandPlacement {
  side: CanvasExpansionSide
  width: number
}

/** Where a canvas opens the field: what it starts with, and the card and line it stands under. */
export interface ExpandOpening extends ExpandPlacement {
  /** The card holding the passage, and how far below that card's top the passage ends. */
  under?: { cardId: string; bottom: number }
}

/** What stands in the field, not sent yet. */
export interface TypedExpansion {
  prompt: string
  attachments: ImageAttachment[]
  answerLength: AnswerLength | undefined
  placement: ExpandPlacement | undefined
}

/** The top middle of the card the question will become, on a canvas's plane. */
export interface ExpandInPlace {
  x: number
  y: number
}

export interface ExpandPromptState {
  x: number
  y: number
  /** The passage it is about: the field keeps its place by it while the text moves. */
  passage?: Range
  /** That passage in words, for a field that stands as a card. */
  about?: string
  /** `answerLength` is the preset chosen with Alt+1–3 (T86); never offered while editing. */
  onSubmit: (
    prompt: string,
    attachments: ImageAttachment[],
    answerLength?: AnswerLength,
    placement?: ExpandPlacement
  ) => void
  /**
   * The side and width a new canvas expansion starts with; the field then offers them (Alt+←/→
   * for the side, Alt+Shift+←/→ for the width, which brings its length along, T87).
   */
  initialPlacement?: ExpandOpening
  /** Present when editing an existing question. */
  initialPrompt?: string
  /** The length it starts with; none when absent (T87). */
  initialAnswerLength?: AnswerLength
  /** Offers the same image input as the composer. */
  allowImages?: boolean
  /** The field asks how to rewrite the selection (T90) rather than what to expand. */
  mode?: 'expand' | 'transform'
  /** What was in it before its board left the screen; it goes on from there. */
  typed?: TypedExpansion
  /** Hears what is in the field, for a board that keeps it while it is away. */
  onTyped?: (typed: TypedExpansion) => void
}

interface ExpandPromptProps {
  state: ExpandPromptState | null
  onClose: () => void
  /** Esc, where that does more than close it; `onClose` otherwise. */
  onCancel?: () => void
  /**
   * Set, the field is written on the plane as the card it will become ("The expansion prompt should
   * be written on place instead of a pop-up field"), so it must be rendered there; unset, it floats
   * over the window by its passage.
   */
  inPlace?: ExpandInPlace
}

function ExpandPromptPanel({
  state,
  onClose,
  onCancel = onClose,
  inPlace
}: ExpandPromptProps & { state: ExpandPromptState }): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const { transformDefault } = useBoardPreferences()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  /** How far the passage has moved since the field opened on it. */
  const [shift, setShift] = useState({ x: 0, y: 0 })
  const { typed, onTyped } = state
  const [attachments, setAttachments] = useState<ImageAttachment[]>(typed?.attachments ?? [])
  const [answerLength, setAnswerLength] = useState<AnswerLength | undefined>(
    typed ? typed.answerLength : state.initialAnswerLength
  )
  const [placement, setPlacement] = useState<ExpandPlacement | undefined>(
    typed?.placement ?? state.initialPlacement
  )
  const allowImages = state.allowImages === true
  const { notice, busy, addFiles } = useImageAttachments(
    attachments,
    allowImages ? setAttachments : undefined
  )

  // The canvas moves its plane without a scroll event, so the passage is watched frame by frame.
  const { passage } = state
  const onPlane = inPlace !== undefined
  useEffect(() => {
    if (!passage || onPlane) return
    const from = passage.getBoundingClientRect()
    let frame = 0
    const follow = (): void => {
      const now = passage.getBoundingClientRect()
      // A passage no longer on the page measures nothing; the field stays where it was.
      if (now.width > 0 || now.height > 0) {
        const x = now.left - from.left
        const y = now.top - from.top
        setShift((prev) => (prev.x === x && prev.y === y ? prev : { x, y }))
      }
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [onPlane, passage])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || onPlane) return
    const rect = panel.getBoundingClientRect()
    setPosition({
      x: Math.max(8, Math.min(state.x + shift.x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(state.y + shift.y, window.innerHeight - rect.height - 8))
    })
  }, [state, shift, attachments.length, notice, onPlane])

  useEffect(() => {
    const focusTimer = setTimeout(() => {
      // The canvas alone moves its plane; focus must not scroll it.
      inputRef.current?.focus({ preventScroll: onPlane })
      if (state.initialPrompt) inputRef.current?.select()
    }, 0)

    const handleMouseDown = (e: MouseEvent): void => {
      if (!panelRef.current || panelRef.current.contains(e.target as Node)) return
      // A question begun on the plane stays, as the composer's does, while the reader looks around.
      if (onPlane && inputRef.current?.value.trim()) return
      onClose()
    }

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (onPlane) e.preventDefault()
      onCancel()
    }

    document.addEventListener('mousedown', handleMouseDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      clearTimeout(focusTimer)
      document.removeEventListener('mousedown', handleMouseDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [state, onClose, onCancel, onPlane])

  const report = useCallback((): void => {
    onTyped?.({ prompt: inputRef.current?.value ?? '', attachments, answerLength, placement })
  }, [answerLength, attachments, onTyped, placement])
  useEffect(report, [report])

  const editing = state.initialPrompt !== undefined
  const transforming = state.mode === 'transform'
  // Lengths belong to answers: neither an edited question nor a rewrite offers one.
  const offersLength = !editing && !transforming

  const submit = (prompt: string): void => {
    if (busy) return
    state.onSubmit(prompt, attachments, offersLength ? answerLength : undefined, placement)
    onClose()
  }

  /** Alt+←/→ turns the side; with Shift it steps the width, and the length that width carries. */
  const handlePlacementKey = (e: React.KeyboardEvent): boolean => {
    if (!placement || !e.altKey || e.ctrlKey || e.metaKey) return false
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false
    e.preventDefault()
    if (e.shiftKey) {
      const width = steppedCardWidth(placement.width, e.key === 'ArrowRight' ? 'wider' : 'narrower')
      setPlacement({ ...placement, width })
      setAnswerLength(defaultAnswerLengthForWidth(width))
    } else {
      setPlacement({ ...placement, side: e.key === 'ArrowLeft' ? 'left' : 'right' })
    }
    return true
  }

  const handlePaste = (e: React.ClipboardEvent): void => {
    if (!allowImages) return
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) return
    e.preventDefault()
    void addFiles(images)
  }

  const handleDrop = (e: React.DragEvent): void => {
    if (!allowImages) return
    e.preventDefault()
    void addFiles(Array.from(e.dataTransfer.files))
  }

  const field = {
    className: 'expand-prompt-input',
    placeholder: transforming
      ? transformDefault
        ? `How to rewrite it, or Enter for "${transformDefault}"`
        : 'How to rewrite it, or Enter to simplify'
      : editing
        ? 'Blank for a plain explanation'
        : 'Ask about it, or Enter to expand',
    'aria-label': transforming ? 'Transform' : editing ? 'Edit question' : 'Expand',
    autoComplete: 'off',
    defaultValue: typed?.prompt ?? state.initialPrompt,
    onInput: report,
    onPaste: handlePaste,
    title: offersLength ? ANSWER_LENGTH_KEYS_HINT : undefined,
    onKeyDown: (e: React.KeyboardEvent): void => {
      if (offersLength && handleAnswerLengthKey(e, setAnswerLength)) return
      if (handlePlacementKey(e)) return
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        submit(inputRef.current?.value ?? '')
      }
    }
  }
  const imageRow =
    attachments.length > 0 ? (
      <div className="composer-attachments">
        {attachments.map((attachment, index) => (
          <div key={index} className="composer-attachment">
            <img src={attachmentSrc(attachment)} alt={attachment.name} title={attachment.name} />
            <button
              type="button"
              className="composer-attachment-remove"
              aria-label={`Remove ${attachment.name}`}
              onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== index))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    ) : null
  const lengthChip = !offersLength ? null : (
    <AnswerLengthChip value={answerLength} onClear={() => setAnswerLength(undefined)} />
  )
  const placementChip = placement ? (
    <button
      type="button"
      className="answer-length-chip expand-placement-chip"
      title="Where the expansion stands: Alt+← or Alt+→ for the side, Alt+Shift+← or → for the width"
      onClick={() =>
        setPlacement({ ...placement, side: placement.side === 'left' ? 'right' : 'left' })
      }
    >
      {placement.side === 'left' ? '← Left' : 'Right →'} · {placement.width}
    </button>
  ) : null
  const imageButton = allowImages ? (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(Array.from(e.target.files ?? []))
          // Picking the same file twice must fire `change` again.
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className="composer-attach"
        onClick={() => fileInputRef.current?.click()}
        disabled={busy || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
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
        >
          <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
        </svg>
      </button>
    </>
  ) : null
  const noticeLine = notice ? (
    <p className="expand-prompt-notice" role="status">
      {notice}
    </p>
  ) : null
  const dropProps = {
    onDragOver: allowImages ? (e: React.DragEvent) => e.preventDefault() : undefined,
    onDrop: handleDrop
  }

  if (inPlace) {
    const width = placement?.width ?? DEFAULT_EXPANSION_SIZE.w
    return (
      <div
        ref={panelRef}
        className="canvas-card canvas-card--expansion canvas-expand-draft"
        // Moved by its transform, which eases with the width: both sides then ease together (T140).
        style={{ transform: `translate(${inPlace.x - width / 2}px, ${inPlace.y}px)`, width }}
        {...dropProps}
      >
        <div className="canvas-card-surface">
          <div className="canvas-card-header">
            <div className="canvas-card-caption">
              <span className="canvas-card-kind">Expansion</span>
              <span>{state.about}</span>
            </div>
          </div>
          {imageRow}
          <textarea ref={inputRef} rows={1} {...field} />
          <div className="canvas-expand-draft-foot">
            {lengthChip}
            {placementChip}
            {imageButton}
          </div>
          {noticeLine}
        </div>
      </div>
    )
  }
  return (
    <div
      ref={panelRef}
      id="expandPrompt"
      className="visible"
      style={{ left: (position ?? state).x, top: (position ?? state).y }}
      {...dropProps}
    >
      {imageRow}
      <div className="expand-prompt-row">
        <input ref={inputRef} type="text" {...field} />
        {lengthChip}
        {placementChip}
        {imageButton}
      </div>
      {noticeLine}
    </div>
  )
}

/** A new position is a new prompt, so its draft images and text start empty. */
function ExpandPrompt({ state, ...rest }: ExpandPromptProps): React.JSX.Element | null {
  if (!state) return null
  return <ExpandPromptPanel key={`${state.x}:${state.y}`} state={state} {...rest} />
}

export default ExpandPrompt
