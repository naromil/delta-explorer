import type { CanvasCard } from '@delta/core/canvas'

/**
 * When a card of the linear board has to be drawn again. The layout hands out new card, rectangle
 * and corner objects at every switch between branches, mostly with the values they had, so these
 * are compared by what they hold; everything else is compared as `memo` would.
 */
const BY_VALUE = new Set(['card', 'rect', 'square'])

function sameFields(a: unknown, b: unknown, skipped?: string): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every((key) => key === skipped || Object.is(left[key], right[key]))
}

/** A card's own `rect` is left out: where it is drawn comes as the `rect` prop. */
export function sameCardProps(previous: object, next: object): boolean {
  const before = previous as Record<string, unknown>
  const after = next as Record<string, unknown>
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].every((key) =>
    BY_VALUE.has(key)
      ? sameFields(before[key], after[key], key === 'card' ? 'rect' : undefined)
      : Object.is(before[key], after[key])
  )
}

/** How many answers stay drawn, counting those on the board. */
export const KEPT_CARDS = 60

/** The cards to keep drawn: those read now, then those read before, the latest first. */
export function keptCards(
  kept: readonly string[],
  shown: readonly string[],
  limit = KEPT_CARDS
): readonly string[] {
  if (shown.every((id) => kept.includes(id))) return kept
  return [...shown, ...kept.filter((id) => !shown.includes(id))].slice(
    0,
    Math.max(limit, shown.length)
  )
}

/**
 * The cards on the board, at their places in the layout, and the kept ones off it, always in the
 * order of `cards`. Out of order, React would move cards in the page, which starts their motion over
 * and focuses the focused one again, as if the reader had gone back to it.
 */
export function cardsToDraw(
  cards: readonly CanvasCard[],
  onBoard: readonly CanvasCard[],
  kept: ReadonlySet<string>
): CanvasCard[] {
  const placed = new Map(onBoard.map((card) => [card.id, card]))
  return cards.flatMap((card) => {
    const shown = placed.get(card.id)
    if (shown) return [shown]
    return card.kind !== 'note' && kept.has(card.id) ? [card] : []
  })
}

/**
 * The next answer to draw ahead of being read, while the board rests: the titles on the board
 * first, as they are a click away, then the newest of the rest.
 */
export function nextToDraw(
  candidates: readonly string[],
  onBoard: (id: string) => boolean,
  kept: readonly string[],
  limit = KEPT_CARDS
): string | undefined {
  const known = new Set(kept)
  const left = candidates.filter((id) => !known.has(id))
  // Counted among these cards only: `kept` may still name cards deleted, or of another canvas.
  if (candidates.length - left.length >= limit) return undefined
  return left.find(onBoard) ?? left.at(-1)
}
