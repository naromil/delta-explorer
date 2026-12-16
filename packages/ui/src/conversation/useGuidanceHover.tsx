import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GuidanceKind, GuidanceMark } from '@delta/core/rich-text'
import { beliefHoverLine } from '@delta/core/beliefs'

export type GuidanceAction = 'expand' | 'silence'
/** Expand or Silence on one mark of the answer a `Markdown` renders. */
export type GuidanceRequest = (mark: GuidanceMark, action: GuidanceAction) => void

/** What the user sees each kind called (review #88): a gray area is "Explore", a conflict "Delta". */
const KIND_LABELS: Record<GuidanceKind, string> = {
  'gray-area': 'Explore',
  conflict: 'Delta'
}
const HIDE_DELAY_MS = 220
const LEAVE_MS = 180
/** As long as the bar's fade-out in `markdown.css`. */
const BAR_LEAVE_MS = 120
const BAR_GAP = 6
const EDGE = 8
/** Room the bar needs at the window's right and bottom edges (its max width, about its height). */
const BAR_WIDTH = 320
const BAR_HEIGHT = 84
/** The extra line a Delta mark's belief adds (two lines of quote, at most, before it wraps on). */
const BELIEF_LINE_HEIGHT = 34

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

/** Keeps a press or click on the bar from reaching the card or answer it was rendered in. */
function stopPropagation(e: React.SyntheticEvent): void {
  e.stopPropagation()
}

/**
 * Hovering a guidance mark shows a small bar under it with Expand and Silence. The bar lives
 * in a portal at screen coordinates, so a transformed canvas plane does not move it; any
 * scroll or wheel hides it, since the mark moves away from it. React still bubbles the
 * portal's events through the answer and the card around it, so the answer ignores mouse
 * movement that is not over its own text and the bar stops its presses and clicks.
 */
export function useGuidanceHover(
  scope: string,
  marks: GuidanceMark[],
  onGuidance: GuidanceRequest | undefined
): {
  onMouseOver: (e: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  onClick: (e: React.MouseEvent<HTMLElement>) => void
  /** A mark reached with Tab shows its bar; Enter expands it and Delete silences it. */
  onFocus: (e: React.FocusEvent<HTMLElement>) => void
  onBlur: (e: React.FocusEvent<HTMLElement>) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void
  /** Starts of marks fading out after Silence; `Markdown` renders them `is-leaving`. */
  leavingStarts: number[]
  bar: React.ReactNode
} {
  const [leavingStarts, setLeavingStarts] = useState<number[]>([])
  const [hovered, setHoveredState] = useState<Hovered | null>(null)
  /** The bar that was just hidden, kept for its fade-out. */
  const [leaving, setLeaving] = useState<Hovered | null>(null)
  const hoveredRef = useRef<Hovered | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const leaveTimerRef = useRef<number | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)

  const setHovered = useCallback((next: Hovered | null): void => {
    const previous = hoveredRef.current
    hoveredRef.current = next
    setHoveredState(next)
    if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
    leaveTimerRef.current = null
    if (next || !previous) {
      setLeaving(null)
      return
    }
    setLeaving(previous)
    leaveTimerRef.current = window.setTimeout(() => setLeaving(null), BAR_LEAVE_MS)
  }, [])

  const cancelHide = useCallback((): void => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = null
  }, [])
  const scheduleHide = useCallback((): void => {
    cancelHide()
    hideTimerRef.current = window.setTimeout(() => setHovered(null), HIDE_DELAY_MS)
  }, [cancelHide, setHovered])

  useEffect(
    () => () => {
      cancelHide()
      if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
    },
    [cancelHide]
  )

  useEffect(() => {
    if (!hovered) return
    const hide = (): void => setHovered(null)
    // Only a scroll that carries the mark: another card's answer streaming and sticking to its
    // newest line scrolls too, and must not take the bar away from under the pointer.
    const hideOnScroll = (e: Event): void => {
      const root = rootRef.current
      const scrolled = e.target
      if (!root || !(scrolled instanceof Node) || scrolled.contains(root)) hide()
    }
    // Selecting text in or past the mark: the bar would stand in the way of the pointer.
    const hideOnSelection = (): void => {
      if (!(window.getSelection()?.isCollapsed ?? true)) hide()
    }
    document.addEventListener('selectionchange', hideOnSelection)
    window.addEventListener('wheel', hide, { capture: true, passive: true })
    window.addEventListener('scroll', hideOnScroll, { capture: true, passive: true })
    return () => {
      document.removeEventListener('selectionchange', hideOnSelection)
      window.removeEventListener('wheel', hide, { capture: true })
      window.removeEventListener('scroll', hideOnScroll, { capture: true })
    }
  }, [hovered, setHovered])

  // A mark that was expanded, silenced or replaced takes its bar with it.
  const shown = hovered && marks.some((mark) => mark.start === hovered.mark.start) ? hovered : null
  const shownStart = shown?.mark.start

  // Every piece of the hovered mark lights up, not only the one under the pointer.
  useEffect(() => {
    const root = rootRef.current
    if (shownStart === undefined || !root) return
    const pieces = markElements(root, guidanceKey(scope, shownStart))
    for (const piece of pieces) piece.classList.add('is-hovered')
    return () => {
      for (const piece of pieces) piece.classList.remove('is-hovered')
    }
  }, [scope, shownStart])

  /** The mark of this answer that an event happened on, or null (another answer's, or none). */
  const markAt = useCallback(
    (root: HTMLElement, target: EventTarget | null): GuidanceMark | null => {
      // The bar's own events arrive here through the portal; they are not over the text.
      if (!onGuidance || !(target instanceof Element) || !root.contains(target)) return null
      const element = target.closest<HTMLElement>('[data-guidance]')
      const [owner, start] = element?.dataset.guidance?.split(/:(?=[^:]*$)/) ?? []
      if (!element || owner !== scope) return null
      return marks.find((item) => item.start === Number(start)) ?? null
    },
    [scope, marks, onGuidance]
  )

  /**
   * Shows the bar under a mark: under the line the pointer is on, so a wrapped mark's bar is not
   * a journey across other text away (that line's piece starts where the bar does), or under
   * the mark's first line when it was reached with Tab.
   */
  const showBar = useCallback(
    (root: HTMLElement, mark: GuidanceMark, pointerY?: number): void => {
      cancelHide()
      if (hoveredRef.current?.mark.start === mark.start) return
      rootRef.current = root
      const pieces = markElements(root, guidanceKey(scope, mark.start))
      const rects = pieces.flatMap((piece) => [...piece.getClientRects()])
      if (rects.length === 0) return
      const line =
        (pointerY === undefined
          ? rects[0]
          : rects.find((rect) => pointerY >= rect.top && pointerY <= rect.bottom)) ??
        rects[rects.length - 1]
      setHovered({
        mark,
        left: Math.max(EDGE, Math.min(line.left, window.innerWidth - BAR_WIDTH - EDGE)),
        top: Math.min(
          line.bottom + BAR_GAP,
          window.innerHeight - BAR_HEIGHT - (mark.belief ? BELIEF_LINE_HEIGHT : 0) - EDGE
        )
      })
    },
    [scope, cancelHide, setHovered]
  )

  const onMouseOver = useCallback(
    (e: React.MouseEvent<HTMLElement>): void => {
      if (!onGuidance || !e.currentTarget.contains(e.target as Node)) return
      // A press on its way across the text is selecting it.
      if (e.buttons !== 0) return
      const mark = markAt(e.currentTarget, e.target)
      if (!mark) {
        if (hovered) scheduleHide()
        return
      }
      showBar(e.currentTarget, mark, e.clientY)
    },
    [onGuidance, markAt, showBar, hovered, scheduleHide]
  )

  const onFocus = useCallback(
    (e: React.FocusEvent<HTMLElement>): void => {
      const mark = markAt(e.currentTarget, e.target)
      if (mark) showBar(e.currentTarget, mark)
    },
    [markAt, showBar]
  )

  /**
   * Leaving a mark hides its bar, as moving the pointer off it does; a term's blur does not.
   * While the pointer is still on the mark (a click hands focus on to its card), the bar stays
   * until the pointer leaves, as it would for a hover.
   */
  const onBlur = useCallback(
    (e: React.FocusEvent<HTMLElement>): void => {
      const mark = markAt(e.currentTarget, e.target)
      if (!mark) return
      const pieces = markElements(e.currentTarget, guidanceKey(scope, mark.start))
      if (pieces.some((piece) => piece.matches(':hover'))) return
      scheduleHide()
    },
    [scope, markAt, scheduleHide]
  )

  const actOn = (mark: GuidanceMark, action: GuidanceAction): void => {
    if (!onGuidance) return
    setHovered(null)
    // Through React, not `classList`: once the mark is gone, React reuses its spans for the
    // next mark, and a class it did not set would hide that mark's outline too.
    if (action === 'silence') {
      setLeavingStarts((starts) => [...starts, mark.start])
      window.setTimeout(() => {
        setLeavingStarts((starts) => starts.filter((start) => start !== mark.start))
        onGuidance(mark, action)
      }, LEAVE_MS)
      return
    }
    onGuidance(mark, action)
  }
  const act = (action: GuidanceAction): void => {
    if (shown) actOn(shown.mark, action)
  }

  /**
   * On a focused mark, Enter expands it and Delete (or Backspace) silences it, as the bar's
   * buttons do. The key stops here, so a canvas does not also continue or delete the card.
   */
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return
    const action: GuidanceAction | null =
      e.key === 'Enter' ? 'expand' : e.key === 'Delete' || e.key === 'Backspace' ? 'silence' : null
    if (!action) return
    // Only the mark's own Tab stop, not a key pressed somewhere else in the answer.
    if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute('tabindex')) return
    const mark = markAt(e.currentTarget, e.target)
    if (!mark) return
    e.preventDefault()
    e.stopPropagation()
    rootRef.current = e.currentTarget
    cancelHide()
    // The mark goes away; focus stays with what holds it (a canvas card), so arrows and Tab
    // carry on from there instead of from the top of the page.
    e.target.parentElement?.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true })
    actOn(mark, action)
  }

  /**
   * Ctrl (Cmd) + click on a mark silences it at once. The click stops here, so on a canvas it
   * does not also add the card to the selection, which Ctrl + click on a body does elsewhere.
   */
  const onClick = (e: React.MouseEvent<HTMLElement>): void => {
    if (!onGuidance || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
    if (!e.currentTarget.contains(e.target as Node)) return
    const target = (e.target as Element).closest<HTMLElement>('[data-guidance]')
    const [owner, start] = target?.dataset.guidance?.split(/:(?=[^:]*$)/) ?? []
    if (!target || owner !== scope) return
    const mark = marks.find((item) => item.start === Number(start))
    if (!mark) return
    e.preventDefault()
    e.stopPropagation()
    rootRef.current = e.currentTarget
    cancelHide()
    actOn(mark, 'silence')
  }

  const visible = shown ?? leaving
  const bar =
    visible && onGuidance
      ? createPortal(
          <div
            key={visible.mark.start}
            className={`guidance-bar${shown ? '' : ' is-leaving'}`}
            data-kind={visible.mark.kind}
            role="toolbar"
            aria-label={KIND_LABELS[visible.mark.kind]}
            style={{ left: visible.left, top: visible.top }}
            onMouseEnter={cancelHide}
            onMouseLeave={scheduleHide}
            onMouseOver={stopPropagation}
            onPointerDown={stopPropagation}
            onPointerUp={stopPropagation}
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onMouseUp={stopPropagation}
            onClick={stopPropagation}
            onDoubleClick={stopPropagation}
            onContextMenu={stopPropagation}
          >
            <p className="guidance-bar-question">{visible.mark.question}</p>
            {/* The user's own words the Delta mark pushes against, as the note quotes them. */}
            {visible.mark.belief && (
              <p className="guidance-bar-belief">{beliefHoverLine(visible.mark.belief)}</p>
            )}
            <div className="guidance-bar-actions">
              <span className="guidance-bar-kind">{KIND_LABELS[visible.mark.kind]}</span>
              {/* Equal choices, neither styled as the default (the user, T66). */}
              <button
                type="button"
                className="guidance-bar-button"
                title="Hide this mark (or Ctrl+click it, or Delete when it has focus)"
                onClick={() => act('silence')}
              >
                Silence
              </button>
              <button
                type="button"
                className="guidance-bar-button"
                title="Open an expansion that asks this (or Enter when the mark has focus)"
                onClick={() => act('expand')}
              >
                Expand
              </button>
            </div>
          </div>,
          document.body
        )
      : null

  return {
    onMouseOver,
    onMouseLeave: scheduleHide,
    onClick,
    onFocus,
    onBlur,
    leavingStarts,
    onKeyDown,
    bar
  }
}
