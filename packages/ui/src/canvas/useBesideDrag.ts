/**
 * Dragging a title beside the thread (T97): an expansion to the other side of its card, a branch to
 * another place among the branches of its fork. "We can't drag expansions into specific position
 * however, they are either left or right", so while the title follows the pointer the layout already
 * stands as the drop would leave it, with a dashed slot where the title will land. Esc puts it back.
 * What is in hand stays attached: the line to its term follows it (`HeldCard`), and the slot glides
 * from side to side ("it should actually look like being dragged instead of jumping instantly").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { CanvasCard, CanvasViewport } from '@delta/core/canvas'
import { screenToWorld } from '@delta/core/canvas'
import type { BesideMove, LinearLayout } from '@delta/core/linear-canvas'
import { besideMoveAt, movedBeside } from '@delta/core/linear-canvas'

/** How far the pointer goes before a press on a title is a drag rather than a click. */
const DRAG_SLOP = 5

/** The dragged card's place on the plane, which moves with the pointer and outside React. */
export interface HeldPlace {
  id: string
  x: number
  y: number
}

/** Where the dragged card is, for `useSyncExternalStore`; null when nothing is dragged. */
export interface HeldCard {
  get: () => HeldPlace | null
  subscribe: (heard: () => void) => () => void
}

export interface BesideDrag {
  /** The cards as a drop right now would leave them; the canvas's own when nothing is dragged. */
  cards: CanvasCard[]
  draggedId: string | null
  held: HeldCard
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
  const [dragged, setDragged] = useState<{ id: string; to: BesideMove | null } | null>(null)
  const placeRef = useRef<HeldPlace | null>(null)
  const heardRef = useRef(new Set<() => void>())
  const movePlace = useCallback((place: HeldPlace | null): void => {
    placeRef.current = place
    for (const heard of heardRef.current) heard()
  }, [])
  const held = useMemo<HeldCard>(
    () => ({
      get: () => placeRef.current,
      subscribe: (heard) => {
        heardRef.current.add(heard)
        return () => heardRef.current.delete(heard)
      }
    }),
    []
  )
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
          setDragged({ id, to: null })
        }
        const point = pointAt(event.clientX, event.clientY)
        // `translate` adds to the place React gives the card, so it is measured from there.
        const place = { id, x: point.x - grip.x, y: point.y - grip.y }
        article.style.setProperty('--drag-x', `${place.x}px`)
        article.style.setProperty('--drag-y', `${place.y}px`)
        movePlace(place)
        if (!layoutRef.current) return
        const next = besideMoveAt(cardsRef.current, layoutRef.current, id, point)
        if (sameMove(next, to)) return
        to = next
        setDragged({ id, to })
      }
      const stop = (drop: boolean): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancelled)
        stopRef.current = null
        if (!dragging) return
        endedRef.current = true
        if (drop && to) commitRef.current(id, to)
        movePlace(null)
        setDragged(null)
      }
      // The click of a release arrives before the next task; none arrives if it landed elsewhere.
      const released = (): void => {
        window.setTimeout(() => {
          endedRef.current = false
        }, 0)
      }
      const up = (event: PointerEvent): void => {
        if (event.pointerId !== pointerId) return
        stop(true)
        released()
      }
      const cancelled = (): void => {
        stop(false)
        endedRef.current = false
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancelled)
      // Ended by Esc, the button is still down: only the click of its release is part of the drag,
      // not the next one, wherever that lands.
      stopRef.current = (drop) => {
        stop(drop)
        if (dragging) window.addEventListener('pointerup', released, { once: true })
      }
    },
    [movePlace, surfaceRef, viewportRef]
  )

  useEffect(() => () => stopRef.current?.(false), [])

  const shown = useMemo(
    () => (dragged?.to ? (movedBeside(cards, dragged.id, dragged.to) as CanvasCard[]) : cards),
    [cards, dragged]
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
    draggedId: dragged?.id ?? null,
    held,
    start,
    cancel: dragged ? () => stopRef.current?.(false) : null,
    trackLayout,
    dragEnded
  }
}
