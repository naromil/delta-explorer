/**
 * The user's notes on highlighted passages, in the card's margin (T122, #188 "beside the card").
 *
 * A note stands beside the card at its passage's height. Folded, it is a gold rule along the
 * passage, like a pencil line in a margin; a dot on it means the daily dream has replied and the
 * reply is unread. Open, it is a field with the reply under it. Highlight opens an empty field at
 * once: Enter keeps the note, Esc (or leaving it empty) keeps a plain highlight.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { noteId, type NoteReply, type NoteVerdict } from '@delta/core/note-replies'
import { highlightPassage, type TextHighlight } from '@delta/core/rich-text'
import { HighlightNotesContext, type NoteTarget } from './highlight-notes'

const VERDICT_LABEL: Record<NoteVerdict, string> = {
  holds: 'Holds',
  partly: 'Partly',
  misses: 'Misses'
}

const sameScope = (a: NoteTarget, turnId: number, parentExpansionId?: number): boolean =>
  a.turnId === turnId && a.parentExpansionId === parentExpansionId

interface Placed {
  start: number
  top: number
  height: number
}

/** Where each highlight's passage stands in the card, in the card's own pixels. */
function measure(article: HTMLElement, highlights: readonly TextHighlight[]): Placed[] {
  const box = article.getBoundingClientRect()
  // The board is scaled: a screen pixel is not a card pixel.
  const scale = article.offsetHeight > 0 ? box.height / article.offsetHeight : 1
  if (!(scale > 0)) return []
  const spans = [...article.querySelectorAll<HTMLElement>('.md-highlight[data-src]')]
  const placed: Placed[] = []
  for (const item of highlights) {
    let top = Infinity
    let bottom = -Infinity
    for (const span of spans) {
      const at = Number(span.dataset.src)
      if (!(at >= item.start && at < item.end)) continue
      for (const rect of span.getClientRects()) {
        top = Math.min(top, rect.top)
        bottom = Math.max(bottom, rect.bottom)
      }
    }
    if (!Number.isFinite(top)) continue
    placed.push({
      start: item.start,
      top: (top - box.top) / scale,
      height: Math.max(8, (bottom - top) / scale)
    })
  }
  return placed
}

function NoteField({
  initial,
  fresh,
  reply,
  onKeep,
  onClose
}: {
  initial: string
  fresh: boolean
  reply?: NoteReply
  onKeep: (note: string) => void
  onClose: () => void
}): React.JSX.Element {
  const [text, setText] = useState(initial)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)

  // The field grows with the note, so a long one reads whole.
  useLayoutEffect(() => {
    const field = fieldRef.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${field.scrollHeight}px`
  }, [text])

  useEffect(() => {
    const field = fieldRef.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])

  const finish = (keep: boolean): void => {
    if (done.current) return
    done.current = true
    if (keep) onKeep(text)
    onClose()
  }

  return (
    <div
      className="canvas-margin-note"
      role="group"
      aria-label="Your note on this passage"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        // A click elsewhere keeps what was typed; an empty field leaves a plain highlight.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        finish(true)
      }}
    >
      <textarea
        ref={fieldRef}
        className="canvas-margin-note-field"
        value={text}
        rows={2}
        placeholder={
          fresh ? 'Your note (Enter keeps it, Esc leaves a plain highlight)' : 'Your note'
        }
        aria-keyshortcuts="Enter Escape"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            finish(true)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            finish(false)
          }
        }}
      />
      {reply ? (
        <div className="canvas-margin-reply">
          {reply.verdict ? (
            <span className={`canvas-margin-verdict is-${reply.verdict}`}>
              <span className="canvas-margin-verdict-mark" aria-hidden="true" />
              {VERDICT_LABEL[reply.verdict]}
            </span>
          ) : null}
          <p>{reply.reply}</p>
        </div>
      ) : null}
    </div>
  )
}

/**
 * The margin beside one card: a rule for each note, and the open note's field. Renders nothing
 * outside the Chat board (no `HighlightNotesContext`).
 */
export function HighlightNotes({
  articleRef,
  turnId,
  parentExpansionId,
  source,
  highlights,
  layoutKey
}: {
  articleRef: RefObject<HTMLElement | null>
  turnId: number
  parentExpansionId?: number
  source: string
  highlights?: TextHighlight[]
  /** Changes when the card's text may have moved (its width, its answer). */
  layoutKey: string
}): React.JSX.Element | null {
  const notes = useContext(HighlightNotesContext)
  const [placed, setPlaced] = useState<Placed[]>([])
  const open = notes?.open && sameScope(notes.open, turnId, parentExpansionId) ? notes.open : null
  const openHighlight = open
    ? highlights?.find((item) => item.start <= open.offset && open.offset < item.end)
    : undefined
  const shown = (highlights ?? []).filter((item) => item.note || item === openHighlight)
  const shownKey = shown.map((item) => `${item.start}-${item.end}`).join(',')

  const remeasure = useCallback(() => {
    const article = articleRef.current
    if (!article) return
    setPlaced(measure(article, shown))
    // `shownKey` stands for `shown`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleRef, shownKey])

  useLayoutEffect(() => {
    remeasure()
  }, [remeasure, layoutKey])

  useEffect(() => {
    const article = articleRef.current
    if (!article || shown.length === 0 || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => remeasure())
    observer.observe(article)
    return () => observer.disconnect()
  }, [articleRef, remeasure, shown.length])

  const { markSeen } = notes ?? {}
  const openId =
    openHighlight?.note && notes?.conversationId
      ? noteId(notes.conversationId, highlightPassage(source, openHighlight), openHighlight.note)
      : null
  const openReply = openId ? notes?.replies.get(openId) : undefined
  useEffect(() => {
    if (openReply && !openReply.seenAt) markSeen?.(openReply.id)
  }, [openReply, markSeen])

  if (!notes || shown.length === 0) return null

  return (
    <div className="canvas-margin" aria-label="Notes">
      {shown.map((item) => {
        const at = placed.find((place) => place.start === item.start)
        if (!at) return null
        const id =
          item.note && notes.conversationId
            ? noteId(notes.conversationId, highlightPassage(source, item), item.note)
            : null
        const reply = id ? notes.replies.get(id) : undefined
        const target: NoteTarget = { turnId, parentExpansionId, offset: item.start }
        if (item === openHighlight && open) {
          return (
            <div key={item.start} className="canvas-margin-slot" style={{ top: at.top }}>
              <NoteField
                initial={item.note ?? ''}
                fresh={open.fresh === true}
                reply={reply}
                onKeep={(text) => notes.save(target, text)}
                onClose={() => notes.setOpen(null)}
              />
            </div>
          )
        }
        const unread = reply !== undefined && !reply.seenAt
        return (
          <button
            key={item.start}
            type="button"
            className={`canvas-margin-rule${unread ? ' has-reply' : ''}`}
            style={{ top: at.top, height: at.height }}
            title={
              unread
                ? 'Your note, with a new reply'
                : reply
                  ? 'Your note, with its reply'
                  : 'Your note'
            }
            aria-label={`Your note: ${item.note ?? ''}${unread ? ' (new reply)' : ''}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              notes.setOpen(target)
            }}
          />
        )
      })}
    </div>
  )
}
