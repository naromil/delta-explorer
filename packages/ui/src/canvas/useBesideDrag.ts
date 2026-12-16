/**
 * Dragging a title beside the thread (T97): an expansion to the other side of its card, a branch to
 * another place among the branches of its fork. "We can't drag expansions into specific position
 * however, they are either left or right", so while the title follows the pointer the layout already
 * stands as the drop would leave it, with a dashed slot where the title will land. Esc puts it back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { CanvasCard, CanvasViewport } from '@delta/core/canvas'
import { screenToWorld } from '@delta/core/canvas'
import type { BesideMove, LinearLayout } from '@delta/core/linear-canvas'
import { besideMoveAt, movedBeside } from '@delta/core/linear-canvas'

/** How far the pointer goes before a press on a title is a drag rather than a click. */
const DRAG_SLOP = 5

export interface BesideDrag {
  /** The cards as a drop right now would leave them; the canvas's own when nothing is dragged. */
  cards: CanvasCard[]
  draggedId: string | null
  start: (e: React.PointerEvent, id: string) => void
  /** Ends the drag and changes nothing; null when nothing is dragged. */
  cancel: (() => void) | null
  /** The board hands over each layout, which says what a place on the plane means. */
  trackLayout: (layout: LinearLayout) => void
  /** Whether the click now arriving is only the end of a drag; asking forgets it. */
  dragEnded: () => boolean
}

function sameMove(a: BesideMove | null, b: BesideMove | null): boolean {
  if (a === null || b === null) return a === b
  if ('side' in a) return 'side' in b && a.side === b.side
  return 'index' in b && a.index === b.index
}

export function useBesideDrag(
  cards: CanvasCard[],
  viewportRef: RefObject<CanvasViewport>,
  surfaceRef: RefObject<HTMLDivElement | null>,
  commit: (id: string, to: BesideMove) => void
): BesideDrag {
  const [held, setHeld] = useState<{ id: string; to: BesideMove | null } | null>(null)
  const layoutRef = useRef<LinearLayout | null>(null)
  const cardsRef = useRef(cards)
  const commitRef = useRef(commit)
  useEffect(() => {
    cardsRef.current = cards
    commitRef.current = commit
  })
  const stopRef = useRef<((drop: boolean) => void) | null>(null)
  const endedRef = useRef(false)

  const start = useCallback(
    (e: React.PointerEvent, id: string): void => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey) return
      if ((e.target as Element).closest('button, a')) return
      const article = e.currentTarget.closest<HTMLElement>('[data-canvas-card]')
      const { clientX, clientY, pointerId } = e
      const rect = layoutRef.current?.items.get(id)?.rect
      if (!article || !rect) return
      stopRef.current?.(false)
      endedRef.current = false
      let to: BesideMove | null = null
      let dragging = false

      const pointAt = (x: number, y: number): { x: number; y: number } => {
        const box = surfaceRef.current?.getBoundingClientRect()
        return screenToWorld(viewportRef.current, {
          x: x - (box?.left ?? 0),
          y: y - (box?.top ?? 0)
        })
      }
      const from = pointAt(clientX, clientY)
      const grip = { x: from.x - rect.x, y: from.y - rect.y }

      const move = (event: PointerEvent): void => {
        if (event.pointerId !== pointerId) return
        const far = Math.hypot(event.clientX - clientX, event.clientY - clientY)
        if (!dragging) {
          if (far < DRAG_SLOP) return
          dragging = true
          setHeld({ id, to: null })
        }
        const point = pointAt(event.clientX, event.clientY)
        // `translate` adds to the place React gives the card, so it is measured from there.
        article.style.setProperty('--drag-x', `${point.x - grip.x}px`)
        article.style.setProperty('--drag-y', `${point.y - grip.y}px`)
        if (!layoutRef.current) return
        const next = besideMoveAt(cardsRef.current, layoutRef.current, id, point)
        if (sameMove(next, to)) return
        to = next
        setHeld({ id, to })
      }
      const stop = (drop: boolean): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancelled)
        stopRef.current = null
        if (!dragging) return
        endedRef.current = true
        if (drop && to) commitRef.current(id, to)
        setHeld(null)
      }
      const up = (event: PointerEvent): void => {
        if (event.pointerId !== pointerId) return
        stop(true)
        // The click of this release arrives before the next task; none arrives if it landed elsewhere.
        window.setTimeout(() => {
          endedRef.current = false
        }, 0)
      }
      const cancelled = (): void => stop(false)
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancelled)
      stopRef.current = stop
    },
    [surfaceRef, viewportRef]
  )

  useEffect(() => () => stopRef.current?.(false), [])

  const shown = useMemo(
    () => (held?.to ? (movedBeside(cards, held.id, held.to) as CanvasCard[]) : cards),
    [cards, held]
  )
  const trackLayout = useCallback((layout: LinearLayout): void => {
    layoutRef.current = layout
  }, [])
  const dragEnded = useCallback((): boolean => {
    const ended = endedRef.current
    endedRef.current = false
    return ended
  }, [])
  return {
    cards: shown,
    draggedId: held?.id ?? null,
    start,
    cancel: held ? () => stopRef.current?.(false) : null,
    trackLayout,
    dragEnded
  }
}
