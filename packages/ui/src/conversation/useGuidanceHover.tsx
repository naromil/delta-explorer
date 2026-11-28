import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GuidanceKind, GuidanceMark } from '@delta/core/rich-text'

export type GuidanceAction = 'expand' | 'silence'
/** Expand or Silence on one mark of the answer a `Markdown` renders. */
export type GuidanceRequest = (mark: GuidanceMark, action: GuidanceAction) => void

const KIND_LABELS: Record<GuidanceKind, string> = {
  'gray-area': 'Gray area',
  conflict: 'Conflict'
}
const HIDE_DELAY_MS = 220
const LEAVE_MS = 180
const BAR_GAP = 6
const EDGE = 8

interface Hovered {
  mark: GuidanceMark
  left: number
  top: number
}

/** The `data-guidance` value of a mark in one `Markdown`; the scope keeps nested answers apart. */
export function guidanceKey(scope: string, start: number): string {
  return `${scope}:${start}`
}

function markElements(root: HTMLElement, key: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-guidance]')].filter(
    (element) => element.dataset.guidance === key
  )
}

/**
 * Hovering a guidance mark shows a small bar under it with Expand and Silence. The bar lives
 * in a portal at screen coordinates, so a transformed canvas plane does not move it; any
 * scroll or wheel hides it, since the mark moves away from it.
 */
export function useGuidanceHover(
  scope: string,
  marks: GuidanceMark[],
  onGuidance: GuidanceRequest | undefined
): {
  onMouseOver: (e: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  bar: React.ReactNode
} {
  const [hovered, setHovered] = useState<Hovered | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)

  const cancelHide = useCallback((): void => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = null
  }, [])
  const scheduleHide = useCallback((): void => {
    cancelHide()
    hideTimerRef.current = window.setTimeout(() => setHovered(null), HIDE_DELAY_MS)
  }, [cancelHide])

  useEffect(() => cancelHide, [cancelHide])

  useEffect(() => {
    if (!hovered) return
    const hide = (): void => setHovered(null)
    window.addEventListener('wheel', hide, { capture: true, passive: true })
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => {
      window.removeEventListener('wheel', hide, { capture: true })
      window.removeEventListener('scroll', hide, { capture: true })
    }
  }, [hovered])

  // A mark that was expanded, silenced or replaced takes its bar with it.
  const shown = hovered && marks.some((mark) => mark.start === hovered.mark.start) ? hovered : null

  const onMouseOver = useCallback(
    (e: React.MouseEvent<HTMLElement>): void => {
      if (!onGuidance) return
      const target = (e.target as Element).closest<HTMLElement>('[data-guidance]')
      const [owner, start] = target?.dataset.guidance?.split(/:(?=[^:]*$)/) ?? []
      if (!target || owner !== scope) {
        if (hovered) scheduleHide()
        return
      }
      const mark = marks.find((item) => item.start === Number(start))
      if (!mark) return
      cancelHide()
      if (hovered?.mark.start === mark.start) return
      rootRef.current = e.currentTarget
      const pieces = markElements(e.currentTarget, guidanceKey(scope, mark.start))
      const rects = pieces.flatMap((piece) => [...piece.getClientRects()])
      if (rects.length === 0) return
      // Under the passage's last line, from where that line starts, as a wrapped mark ends there.
      const last = rects[rects.length - 1]
      setHovered({
        mark,
        left: Math.max(EDGE, Math.min(last.left, window.innerWidth - 240)),
        top: Math.min(last.bottom + BAR_GAP, window.innerHeight - 40)
      })
    },
    [scope, marks, onGuidance, hovered, cancelHide, scheduleHide]
  )

  const act = (action: GuidanceAction): void => {
    if (!shown || !onGuidance) return
    const { mark } = shown
    setHovered(null)
    const root = rootRef.current
    if (action === 'silence' && root) {
      for (const piece of markElements(root, guidanceKey(scope, mark.start))) {
        piece.classList.add('is-leaving')
      }
      window.setTimeout(() => onGuidance(mark, action), LEAVE_MS)
      return
    }
    onGuidance(mark, action)
  }

  const bar =
    shown && onGuidance
      ? createPortal(
          <div
            className="guidance-bar"
            role="toolbar"
            aria-label={KIND_LABELS[shown.mark.kind]}
            style={{ left: shown.left, top: shown.top }}
            onMouseEnter={cancelHide}
            onMouseLeave={scheduleHide}
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="guidance-bar-kind" title={shown.mark.question}>
              {KIND_LABELS[shown.mark.kind]}
            </span>
            <button
              type="button"
              className="guidance-bar-button is-primary"
              title={shown.mark.question}
              onClick={() => act('expand')}
            >
              Expand
            </button>
            <button
              type="button"
              className="guidance-bar-button"
              title="Hide this mark"
              onClick={() => act('silence')}
            >
              Silence
            </button>
          </div>,
          document.body
        )
      : null

  return { onMouseOver, onMouseLeave: scheduleHide, bar }
}
