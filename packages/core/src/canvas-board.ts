/**
 * Moving a canvas between its two boards (T100). The linear board reads a canvas from its tree and
 * never looks at where cards stand; the free board shows them exactly where they stand. So a canvas
 * goes to the linear board as it is, and to the free one as it is too, unless cards that were only
 * ever read as a thread lie over each other: those are laid out from the tree. Everything is pure.
 */
import { tidySelection } from './canvas-tidy'
import type {
  CanvasCard,
  CanvasExpansionSide,
  CanvasLayout,
  CanvasPoint,
  CanvasRect
} from './canvas'
import { DEFAULT_VIEWPORT, rectsOverlap, withoutField } from './canvas'
import { boundsOf } from './canvas-selection'
import { expansionSide } from './linear-canvas'
import { canvasChildren } from './main-thread'

/** Space between cards before they are tidied: clear of joining, so each can still be moved. */
const SPREAD_GAP = 96
/** Where the first card stands on screen when the free board opens, clear of its toolbars. */
const FIRST_VIEW: CanvasPoint = { x: 120, y: 96 }

function anyOverlap(cards: readonly CanvasCard[]): boolean {
  return cards.some((card, i) =>
    cards.slice(i + 1).some((other) => rectsOverlap(card.rect, other.rect))
  )
}

/**
 * Every card near what it hangs from: what continues a card below it, later branches further
 * right, and what stands beside it on its side. Whatever hangs from an expansion goes on outward,
 * or it would stand between the expansion and its card. Only the directions matter, for the tidy
 * to read.
 */
function spread(cards: CanvasCard[]): CanvasCard[] {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const { successors, sides } = canvasChildren(cards)
  const hanging = new Set([...successors.values(), ...sides.values()].flat())
  const rects = new Map<string, CanvasRect>()
  let right = 0

  const place = (id: string, x: number, y: number, outward?: CanvasExpansionSide): void => {
    const card = byId.get(id)
    if (!card || rects.has(id)) return
    const rect = { ...card.rect, x, y }
    rects.set(id, rect)
    right = Math.max(right, x + rect.w)
    const below = { left: x - SPREAD_GAP, right: x + rect.w + SPREAD_GAP }
    let leftY = y
    let rightY = y
    for (const sideId of sides.get(id) ?? []) {
      const side = byId.get(sideId)
      if (!side) continue
      const direction = outward ?? expansionSide(side, card)
      if (direction === 'left') {
        place(sideId, below.left - side.rect.w, leftY, direction)
        leftY += side.rect.h + SPREAD_GAP
      } else {
        place(sideId, below.right, rightY, direction)
        rightY += side.rect.h + SPREAD_GAP
      }
    }
    let nextX = x
    for (const nextId of successors.get(id) ?? []) {
      place(nextId, nextX, y + rect.h + SPREAD_GAP, outward)
      nextX += (byId.get(nextId)?.rect.w ?? 0) + SPREAD_GAP
    }
  }

  for (const card of cards) {
    if (hanging.has(card.id)) continue
    place(card.id, rects.size === 0 ? 0 : right + 2 * SPREAD_GAP, 0)
  }
  // A loop in the links has no start; its cards still need a place.
  for (const card of cards) place(card.id, right + 2 * SPREAD_GAP, 0)
  return cards.map((card) => ({ ...card, rect: rects.get(card.id) ?? card.rect }))
}

export function toFreeBoard(layout: CanvasLayout): CanvasLayout {
  let cards = layout.cards
  if (anyOverlap(cards)) {
    cards = spread(cards)
    const tidied = tidySelection(
      { cards, frames: [], links: layout.links },
      new Set(cards.map((card) => card.id))
    )
    if (tidied.ok) {
      const moved = new Map(tidied.cards.map((update) => [update.id, update.rect]))
      cards = cards.map((card) => ({ ...card, rect: moved.get(card.id) ?? card.rect }))
    }
  }
  const bounds = boundsOf(cards.map((card) => card.rect))
  return {
    ...layout,
    board: 'free',
    cards,
    viewport: bounds
      ? { x: FIRST_VIEW.x - bounds.x, y: FIRST_VIEW.y - bounds.y, zoom: 1 }
      : DEFAULT_VIEWPORT
  }
}

export function toLinearBoard(layout: CanvasLayout): CanvasLayout {
  return { ...withoutField(layout, 'board'), viewport: DEFAULT_VIEWPORT }
}
