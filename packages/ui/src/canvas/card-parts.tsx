/** Pieces of a card's face that the linear board's cards and the free board's share. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ImageAttachment } from '@delta/core/attachments'
import { imagesQuestion } from '@delta/core/attachments'
import { AttachedImages } from '../conversation/AttachedImages'
import { useImageAttachments } from '../conversation/useImageAttachments'
import { selectingIn } from '../lib/editable'
import { attachmentSrc } from '../lib/image-attachments'
import { pastedFiles, splitPictures } from '../lib/materials-drop'
import type { DraftPictures } from '../lib/draft-pictures'
import { useTakesPictures } from '../lib/draft-pictures'

const NO_PICTURES: ImageAttachment[] = []

export const CARD_KIND_LABEL = {
  message: 'Question',
  expansion: 'Expansion',
  page: 'Page'
} as const

export function Skeleton({ lines }: { lines: number }): React.JSX.Element {
  return (
    <div className="canvas-skeleton" aria-label="Writing an answer">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} style={{ animationDelay: `${i * 90}ms` }} />
      ))}
    </div>
  )
}

export function ActionIcon({ children }: { children: React.ReactNode }): React.JSX.Element {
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

export function CardQuestionEditor({
  question,
  pictures = NO_PICTURES,
  draftPictures,
  picturesRefused,
  placeholder,
  optional,
  onSubmit,
  onCancel
}: {
  question: string
  /** The pictures sent with it, which can be taken off here or joined by more (T147). */
  pictures?: ImageAttachment[]
  /** Brings the pictures dropped or pasted elsewhere on the board. */
  draftPictures: DraftPictures
  picturesRefused: () => string | null
  placeholder: string
  /** An expansion may ask nothing in particular, which explains its term. */
  optional: boolean
  onSubmit: (question: string, pictures: ImageAttachment[]) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(question)
  const [images, setImages] = useState(pictures)
  const { notice, busy, addFiles } = useImageAttachments(images, setImages, picturesRefused)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const takesPictures = useTakesPictures(draftPictures, (files) => {
    void addFiles(files)
    inputRef.current?.focus({ preventScroll: true })
  })
  // An expansion explains its term with no words of its own; a message has to ask something.
  const asked =
    draft.trim() || (optional || images.length === 0 ? '' : imagesQuestion(images.length))
  const ready = (optional || asked !== '') && !busy

  // Not autoFocus: that scrolls the clipped plane, which only the viewport may move.
  useEffect(() => {
    const input = inputRef.current
    input?.focus({ preventScroll: true })
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [])
  return (
    <form
      className="canvas-card-edit"
      {...takesPictures}
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSubmit(asked, images)
      }}
    >
      <textarea
        ref={inputRef}
        className="canvas-draft-input"
        aria-label="Edit question"
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          const files = pastedFiles(e.nativeEvent)
          if (files.length === 0 || splitPictures(files).others.length > 0) return
          e.preventDefault()
          void addFiles(files)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (ready) onSubmit(asked, images)
          }
        }}
      />
      <AttachedImages
        images={images}
        onRemove={(index) => setImages((prev) => prev.filter((_, i) => i !== index))}
      />
      <div className="canvas-draft-actions">
        {notice ? (
          <span className="canvas-draft-hint" role="status">
            {notice}
          </span>
        ) : null}
        <button type="button" className="btn btn--sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn--sm btn--primary" disabled={!ready}>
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
export function CardQuestion({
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

/**
 * The pictures sent with a question, in one row under it. The row's height is fixed, so nothing
 * moves when they are decoded; a click or Enter shows one at the card's whole width, or back.
 */
export function CardPictures({
  images,
  onResize
}: {
  images: readonly ImageAttachment[]
  onResize: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="canvas-card-pictures">
      {images.map((image, index) => (
        <button
          key={index}
          type="button"
          className={open === index ? 'is-open' : undefined}
          aria-expanded={open === index}
          title={open === index ? 'Show it small' : `${image.name}: show it large`}
          onClick={() => {
            setOpen(open === index ? null : index)
            onResize()
          }}
        >
          <img src={attachmentSrc(image)} alt={image.name} draggable={false} />
        </button>
      ))}
    </div>
  )
}
