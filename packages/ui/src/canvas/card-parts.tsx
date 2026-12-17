/** Pieces of a card's face that the linear board's cards and the free board's share. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { selectingIn } from '../lib/editable'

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
  placeholder,
  optional,
  onSubmit,
  onCancel
}: {
  question: string
  placeholder: string
  /** An expansion may ask nothing in particular, which explains its term. */
  optional: boolean
  onSubmit: (question: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(question)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const trimmed = draft.trim()
  const ready = optional || trimmed !== ''

  // Not autoFocus: that scrolls the clipped plane, which only the viewport may move.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])
  return (
    <form
      className="canvas-card-edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSubmit(trimmed)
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
            if (ready) onSubmit(trimmed)
          }
        }}
      />
      <div className="canvas-draft-actions">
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
