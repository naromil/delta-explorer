/**
 * Where the view stands over the thread (T96). The thread reads as one page, so the view moves
 * only when the reader asks for another card, and never to the start of one they are in the
 * middle of. Everything here is a distance down the plane: a point at `y` is on screen at
 * `y + view`, in a view `height` tall.
 */
import type { CanvasRect } from '@delta/core/canvas'
import type { LinearItem } from '@delta/core/linear-canvas'

type Span = Pick<CanvasRect, 'y' | 'h'>

/** The first line below the title bar, which floats over the top of the view. */
export const READING_TOP = 72
/** Kept clear around a card held in the middle, and under one brought up from below. */
export const READING_MARGIN = 48
/** A card just opened starts no lower than this share of the view, so its answer has room. */
const NEW_CARD_LOWEST = 1 / 3
/** Where the end of a card comes back to when the reader was left past it. */
const CARD_END = 2 / 3

/**
 * What brought the main card on: `jump` goes to the card (↑, ↓, the outline, the tree); `open`
 * shows the start of a card that was a title or was just asked; `stay` only makes sure the
 * reader is not left looking at nothing.
 */
export type ViewAim = 'jump' | 'open' | 'stay'

/** The card in the middle of the view, or its start under the title bar when it is too tall. */
export function jumpView(card: Span, height: number): number {
  const fits = card.h + READING_TOP * 2 <= height
  return fits ? height / 2 - (card.y + card.h / 2) : READING_TOP - card.y
}

/** The smallest move that brings a short stretch (the composer, a term's line) on screen. */
export function revealView(span: Span, view: number, height: number): number {
  const top = span.y + view
  if (top < READING_TOP || span.h > height - READING_TOP - READING_MARGIN) {
    return READING_TOP - span.y
  }
  const over = top + span.h - (height - READING_MARGIN)
  return over > 0 ? view - over : view
}

export function viewFor(aim: ViewAim, card: Span, view: number, height: number): number {
  if (aim === 'jump') return jumpView(card, height)
  const top = card.y + view
  if (aim === 'open') {
    return Math.min(Math.max(top, READING_TOP), height * NEW_CARD_LOWEST) - card.y
  }
  const bottom = top + card.h
  const middle = height / 2
  if (top <= middle && bottom >= middle) return view
  if (card.h <= height - READING_TOP - READING_MARGIN) return revealView(card, view, height)
  return bottom < middle ? height * CARD_END - (card.y + card.h) : height * NEW_CARD_LOWEST - card.y
}

/**
 * A scroll from `view` to `next`, held to the cards: the first stops under the title bar and the
 * last in the middle of the view, and cards that all fit stay in the middle. A view already past an end can only come back. With nothing on
 * the plane there is nowhere to go.
 */
export function scrolledView(
  view: number,
  next: number,
  spans: readonly Span[],
  height: number
): number {
  if (spans.length === 0) return view
  const top = Math.min(...spans.map((span) => span.y))
  const bottom = Math.max(...spans.map((span) => span.y + span.h))
  const highest = Math.max(READING_TOP, (height - (bottom - top)) / 2) - top
  // What fits in the view has nothing to scroll to, so it stays in the middle.
  const fits = bottom - top + READING_TOP * 2 <= height
  const lowest = fits ? highest : Math.min(height / 2 - bottom, highest)
  return next > view
    ? Math.max(view, Math.min(next, highest))
    : Math.min(view, Math.max(next, lowest))
}

/**
 * How far the card under the reader's eyes moved between two layouts, which the view undoes so
 * that its text stays put: the card shown whole in both that is nearest the middle of the view,
 * one of the layer being read before one behind it.
 */
export function readerShift(
  before: ReadonlyMap<string, LinearItem>,
  after: ReadonlyMap<string, LinearItem>,
  view: number,
  height: number
): number {
  const middle = height / 2 - view
  let best: { distance: number; behind: number; shift: number } | null = null
  for (const [id, item] of before) {
    const now = after.get(id)
    if (item.face !== 'full' || now?.face !== 'full') continue
    const { y, h } = item.rect
    const distance = Math.max(0, y - middle, middle - (y + h))
    const behind = item.behind ?? 0
    const nearer =
      !best || behind < best.behind || (behind === best.behind && distance < best.distance)
    if (nearer) best = { distance, behind, shift: now.rect.y - y }
  }
  return best?.shift ?? 0
}

/**
 * The card the reader has scrolled to (T124: "the selection moves to the other card automatically
 * as I scroll"): of the layer being read, the card under the middle of the view, or the one
 * nearest it in a gap. A first card shown whole under the title bar is the one read, as a short
 * one never reaches the middle. Titles beside the thread and layers behind are never picked.
 */
export function cardAtMiddle(
  thread: readonly string[],
  items: ReadonlyMap<string, LinearItem>,
  view: number,
  height: number
): string | null {
  const read = thread.flatMap((id) => {
    const item = items.get(id)
    const inThread = item?.role === 'main' || item?.role === 'thread'
    return item && inThread && item.face === 'full' && !item.behind ? [{ id, rect: item.rect }] : []
  })
  const first = read[0]
  if (!first) return null
  if (first.rect.y + view >= READING_TOP - 0.5) return first.id
  const middle = height / 2 - view
  let best: { id: string; distance: number } | null = null
  for (const { id, rect } of read) {
    const distance = Math.max(0, rect.y - middle, middle - (rect.y + rect.h))
    if (!best || distance < best.distance) best = { id, distance }
  }
  return best?.id ?? null
}
