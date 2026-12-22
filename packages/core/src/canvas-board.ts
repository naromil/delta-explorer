/**
 * Moving a canvas between its two boards (T100). The linear board reads a canvas from its tree and
 * never looks at where cards stand; the free board shows them exactly where they stand. So a canvas
 * goes to the linear board as it is, taking along where its cards stood (`places`), and comes back
 * to the free one exactly there, with the cards added meanwhile beside what they hang from. One
 * that was never on the free board goes as it is too, unless cards that were only ever read as a
 * thread lie over each other: those are laid out from the tree. Everything is pure.
 */
import { tidySelection } from './canvas-tidy'
import type {
  CanvasCard,
  CanvasExpansionSide,
  CanvasFrame,
  CanvasLayout,
  CanvasPlace,
  CanvasPoint,
  CanvasRect
} from './canvas'
import { DEFAULT_VIEWPORT, containsRect, rectsOverlap, withoutField } from './canvas'
import { boundsOf } from './canvas-selection'
import { rectBeside } from './canvas-spawn'
import { expansionSide } from './linear-canvas'
import { canvasChildren, isSideCard, upstreamOf } from './main-thread'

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

/**
 * Every card back where it stood, and the ones asked on the linear board beside the card they hang
 * from, clear of the rest and of any frame that card is not in.
 */
function returned(
  cards: CanvasCard[],
  places: readonly CanvasPlace[],
  frames: readonly CanvasFrame[]
): CanvasCard[] {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const rects = new Map(places.filter(({ id }) => byId.has(id)).map(({ id, rect }) => [id, rect]))
  const place = (card: CanvasCard, above: ReadonlySet<string>): CanvasRect => {
    const known = rects.get(card.id)
    if (known) return known
    const parent = byId.get(upstreamOf(card) ?? '')
    const beside =
      parent && !above.has(parent.id) ? place(parent, new Set(above).add(card.id)) : undefined
    const all = [...rects.values()]
    const from = beside ?? boundsOf([...all, ...frames.map((frame) => frame.rect)]) ?? card.rect
    const taken = frames.map((frame) => frame.rect).filter((rect) => !containsRect(rect, from))
    const side = beside && isSideCard(card) ? expansionSide(card, parent) : 'below'
    const rect = rectBeside([...all, ...taken], from, card.rect, side)
    rects.set(card.id, rect)
    return rect
  }
  return cards.map((card) => ({ ...card, rect: place(card, new Set()) }))
}

export function toFreeBoard(layout: CanvasLayout): CanvasLayout {
  let cards = layout.cards
  if (layout.places) {
    cards = returned(cards, layout.places, layout.frames)
  } else if (anyOverlap(cards)) {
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
    ...withoutField(layout, 'places'),
    board: 'free',
    cards,
    viewport: bounds
      ? { x: FIRST_VIEW.x - bounds.x, y: FIRST_VIEW.y - bounds.y, zoom: 1 }
      : DEFAULT_VIEWPORT
  }
}

export function toLinearBoard(layout: CanvasLayout): CanvasLayout {
  const places = layout.cards.map(({ id, rect }) => ({ id, rect }))
  return { ...withoutField(layout, 'board'), places, viewport: DEFAULT_VIEWPORT }
}
