/**
 * Moving between cards: every jump makes its card the main card (T89), which the board then
 * brings on screen as the jump asks (`ViewAim`, T96), and focuses it. Returning from an expansion
 * goes to its term, links travel to their farther end, and each jump that lands on something flashes it (`pulseId`, or `pulseTerm` for
 * one term).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { CanvasCard, CanvasPoint, CanvasRect } from '@delta/core/canvas'
import { clampPointInside, sourceCardId } from '@delta/core/canvas'
import { PULSE_MS } from './board-model'
import type { ViewAim } from './reading-position'

export interface BoardNavigationInput {
  surfaceRef: RefObject<HTMLDivElement | null>
  /** Every card, laid out or not. */
  cardsRef: RefObject<CanvasCard[]>
  /** The cards on the plane, at their places in the layout. */
  viewCardsRef: RefObject<CanvasCard[]>
  pointerInWorld: (e: { clientX: number; clientY: number }) => CanvasPoint
  /** Selects one card, which makes it the main card. */
  select: (ids: Iterable<string>, aim?: ViewAim) => void
  /** Asks for the line of an expansion's term when its card is next read. */
  showTermOf: (expansionId: string, hostId: string) => void
}

export interface BoardNavigation {
  /** The card flashing after a jump. */
  pulseId: string | null
  /** One expanded term flashing inside its card. */
  pulseTerm: { cardId: string; expansionId: number } | null
  flash: (cardId: string, expansionId?: number) => void
  focusCard: (id: string, pulse?: boolean, aim?: ViewAim) => void
  goToSource: (id: string) => void
  handleOpenExpansion: (expansionId: number) => void
  handleFollowLink: (e: React.MouseEvent, id: string, start: CanvasPoint) => void
  handleFollowRelation: (e: React.MouseEvent, from: string, to: string) => void
  goToItem: (id: string) => void
}

export function useBoardNavigation({
  surfaceRef,
  cardsRef,
  viewCardsRef,
  pointerInWorld,
  select,
  showTermOf
}: BoardNavigationInput): BoardNavigation {
  const [pulseId, setPulseId] = useState<string | null>(null)
  const [pulseTerm, setPulseTerm] = useState<{ cardId: string; expansionId: number } | null>(null)
  const pulseTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    }
  }, [])

  /** Flashes a card, or one expanded term inside it. */
  const flash = useCallback((cardId: string, expansionId?: number): void => {
    setPulseId(expansionId === undefined ? cardId : null)
    setPulseTerm(expansionId === undefined ? null : { cardId, expansionId })
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current)
    pulseTimerRef.current = window.setTimeout(() => {
      setPulseId(null)
      setPulseTerm(null)
    }, PULSE_MS)
  }, [])

  /**
   * Every keyboard and link jump lands here: the card becomes the main card and gets focus once
   * the layout has drawn it (it may have been folded away until now).
   */
  const focusCard = useCallback(
    (id: string, pulse = false, aim: ViewAim = 'jump'): void => {
      select([id], aim)
      requestAnimationFrame(() => {
        surfaceRef.current
          ?.querySelector<HTMLElement>(`[data-canvas-card="${CSS.escape(id)}"]`)
          ?.focus({ preventScroll: true })
      })
      if (pulse) flash(id)
    },
    [flash, select, surfaceRef]
  )

  const goToSource = useCallback(
    (id: string): void => {
      const card = cardsRef.current.find((item) => item.id === id)
      if (!card) return
      const source = sourceCardId(card)
      if (source === undefined) return
      if (card.kind !== 'expansion') {
        focusCard(source, true)
        return
      }
      // From an expansion back to its term, flashed in the card that holds it.
      focusCard(source, false, 'stay')
      showTermOf(card.id, source)
      flash(source, card.expansionId)
    },
    [cardsRef, flash, focusCard, showTermOf]
  )

  const handleOpenExpansion = useCallback(
    (expansionId: number): void => {
      const card = cardsRef.current.find(
        (item) => item.kind === 'expansion' && item.expansionId === expansionId
      )
      if (card) focusCard(card.id, true, 'open')
    },
    [cardsRef, focusCard]
  )

  /** A link click travels to whichever end is farther from where it was clicked. */
  const handleFollowLink = useCallback(
    (e: React.MouseEvent, id: string, start: CanvasPoint): void => {
      const card = viewCardsRef.current.find((item) => item.id === id)
      if (!card) return
      const at = pointerInWorld(e)
      const onCard = clampPointInside(at, card.rect)
      const toCard = Math.hypot(at.x - onCard.x, at.y - onCard.y)
      const toStart = Math.hypot(at.x - start.x, at.y - start.y)
      if (toStart < toCard) focusCard(id, true)
      else goToSource(id)
    },
    [focusCard, goToSource, pointerInWorld, viewCardsRef]
  )

  /** A click on a card asked about's faint line goes to whichever card is farther away. */
  const handleFollowRelation = useCallback(
    (e: React.MouseEvent, from: string, to: string): void => {
      const all = viewCardsRef.current
      const start = all.find((card) => card.id === from)
      const end = all.find((card) => card.id === to)
      if (!start || !end) return
      const at = pointerInWorld(e)
      const distance = (rect: CanvasRect): number => {
        const edge = clampPointInside(at, rect)
        return Math.hypot(at.x - edge.x, at.y - edge.y)
      }
      focusCard(distance(start.rect) > distance(end.rect) ? from : to, true)
    },
    [focusCard, pointerInWorld, viewCardsRef]
  )

  /** From the outline or search: the card is read. */
  const goToItem = useCallback((id: string): void => focusCard(id, true), [focusCard])

  return {
    pulseId,
    pulseTerm,
    flash,
    focusCard,
    goToSource,
    handleOpenExpansion,
    handleFollowLink,
    handleFollowRelation,
    goToItem
  }
}
