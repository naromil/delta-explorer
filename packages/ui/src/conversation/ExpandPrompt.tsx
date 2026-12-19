import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ImageAttachment } from '@delta/core/attachments'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@delta/core/attachments'
import type { AnswerLength } from '@delta/core/answer-length'
import type { CanvasExpansionSide } from '@delta/core/canvas'
import { defaultAnswerLengthForWidth, steppedCardWidth } from '@delta/core/canvas'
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

export interface ExpandPromptState {
  x: number
  y: number
  /** The passage it is about: the field keeps its place by it while the text moves. */
  passage?: Range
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
  initialPlacement?: ExpandPlacement
  /** Present when editing an existing question. */
  initialPrompt?: string
  /** The length it starts with; none when absent (T87). */
  initialAnswerLength?: AnswerLength
  /** Offers the same image input as the composer. */
  allowImages?: boolean
  /** The field asks how to rewrite the selection (T90) rather than what to expand. */
  mode?: 'expand' | 'transform'
}

interface ExpandPromptProps {
  state: ExpandPromptState | null
  onClose: () => void
}

function ExpandPromptPanel({
  state,
  onClose
}: {
  state: ExpandPromptState
  onClose: () => void
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const { transformDefault } = useBoardPreferences()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  /** How far the passage has moved since the field opened on it. */
  const [shift, setShift] = useState({ x: 0, y: 0 })
  const [attachments, setAttachments] = useState<ImageAttachment[]>([])
  const [answerLength, setAnswerLength] = useState<AnswerLength | undefined>(
    state.initialAnswerLength
  )
  const [placement, setPlacement] = useState<ExpandPlacement | undefined>(state.initialPlacement)
  const allowImages = state.allowImages === true
  const { notice, busy, addFiles } = useImageAttachments(
    attachments,
    allowImages ? setAttachments : undefined
  )

  // The canvas moves its plane without a scroll event, so the passage is watched frame by frame.
  const { passage } = state
  useEffect(() => {
    if (!passage) return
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
  }, [passage])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const rect = panel.getBoundingClientRect()
    setPosition({
      x: Math.max(8, Math.min(state.x + shift.x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(state.y + shift.y, window.innerHeight - rect.height - 8))
    })
  }, [state, shift, attachments.length, notice])

  useEffect(() => {
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus()
      if (state.initialPrompt) inputRef.current?.select()
    }, 0)

    const handleMouseDown = (e: MouseEvent): void => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose()
      }
    }

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }

    document.addEventListener('mousedown', handleMouseDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      clearTimeout(focusTimer)
      document.removeEventListener('mousedown', handleMouseDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [state, onClose])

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

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>): void => {
    if (!allowImages) return
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) return
    e.preventDefault()
    void addFiles(images)
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!allowImages) return
    e.preventDefault()
    void addFiles(Array.from(e.dataTransfer.files))
  }

  return (
    <div
      ref={panelRef}
      id="expandPrompt"
      className="visible"
      style={{ left: (position ?? state).x, top: (position ?? state).y }}
      onDragOver={allowImages ? (e) => e.preventDefault() : undefined}
      onDrop={handleDrop}
    >
      {attachments.length > 0 ? (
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
      ) : null}
      <div className="expand-prompt-row">
        <input
          ref={inputRef}
          type="text"
          className="expand-prompt-input"
          placeholder={
            transforming
              ? transformDefault
                ? `How to rewrite it, or Enter for "${transformDefault}"`
                : 'How to rewrite it, or Enter to simplify'
              : editing
                ? 'Blank for a plain explanation'
                : 'Ask about it, or Enter to expand'
          }
          aria-label={transforming ? 'Transform' : editing ? 'Edit question' : 'Expand'}
          autoComplete="off"
          defaultValue={state.initialPrompt}
          onPaste={handlePaste}
          title={offersLength ? ANSWER_LENGTH_KEYS_HINT : undefined}
          onKeyDown={(e) => {
            if (offersLength && handleAnswerLengthKey(e, setAnswerLength)) return
            if (handlePlacementKey(e)) return
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit(inputRef.current?.value ?? '')
            }
          }}
        />
        {!offersLength ? null : (
          <AnswerLengthChip value={answerLength} onClear={() => setAnswerLength(undefined)} />
        )}
        {placement ? (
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
        ) : null}
        {allowImages ? (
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
        ) : null}
      </div>
      {notice ? (
        <p className="expand-prompt-notice" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  )
}

/** A new position is a new prompt, so its draft images and text start empty. */
function ExpandPrompt({ state, onClose }: ExpandPromptProps): React.JSX.Element | null {
  if (!state) return null
  return <ExpandPromptPanel key={`${state.x}:${state.y}`} state={state} onClose={onClose} />
}

export default ExpandPrompt
