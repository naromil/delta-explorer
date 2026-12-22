import type { RefObject } from 'react'
import { useLayoutEffect, useRef } from 'react'
import { cardHeightAt } from './board-helpers'

/**
 * Whether a card shown `shown` tall is fitted again now that its content needs `needed`. After
 * its title bar changed, to exactly that. After something in the answer did, only to grow: a
 * visual stepped back and forth would otherwise move the cards under it at every step.
 */
export function fitsNoMore(needed: number, shown: number, barChanged: boolean): boolean {
  return barChanged ? needed !== shown : needed > shown
}

/**
 * Keeps a card shown whole as tall as what is in it. An answer is fitted where its text changes;
 * this is for everything else that takes room by itself: the title bar, which gains a label and
 * a count (and may wrap) as the card moves beside the thread, a visual whose next step is taller.
 */
export function useKeptFit({
  articleRef,
  cardId,
  whole,
  width,
  height,
  refit
}: {
  articleRef: RefObject<HTMLElement | null>
  cardId: string
  /** The card shows its answer: not a title, nor a page (which scrolls), nor a question editor. */
  whole: boolean
  width: number
  height: number
  refit: () => void
}): void {
  const sizeRef = useRef({ width, height })
  useLayoutEffect(() => {
    sizeRef.current = { width, height }
  }, [width, height])

  useLayoutEffect(() => {
    const article = articleRef.current
    const board = article?.parentElement
    const bar = article?.querySelector('.canvas-card-header')
    const content = article?.querySelector('.message-content')
    if (!whole || !board || !bar || !content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      // Off the board, everything measures nothing.
      if (bar.getBoundingClientRect().height === 0) return
      const { width, height } = sizeRef.current
      const needed = cardHeightAt(board, cardId)?.(width) ?? null
      const barChanged = entries.some((entry) => entry.target === bar)
      if (needed !== null && fitsNoMore(needed, height, barChanged)) refit()
    })
    observer.observe(bar)
    observer.observe(content)
    return () => observer.disconnect()
  }, [articleRef, cardId, refit, whole])
}
