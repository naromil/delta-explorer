/**
 * Reading mode (T81, *Critique on Sensecape*: "we can develop a reading mode that should be
 * entered easily. In this state, we track the card the user is reading. On a stream of cards
 * representing the current thread, the expansion cards not in the way will be dimmed,
 * transitioned to default size or a even smaller fixed size, and they will show their
 * pre-generated summary in their card."). The card read is the selected one (#158), so it moves
 * as the user moves by keyboard. Pure, and view-only: the plane draws aside cards smaller, but
 * no stored rectangle changes, so there is nothing to undo or save.
 */
import type { CanvasCard, CanvasRect } from '@delta/core/canvas'

/** The box an aside card shrinks into, in plane pixels: about half a default answer card. */
export const ASIDE_SIZE = { w: 280, h: 220 } as const

/**
 * How an aside card is drawn: scaled toward the card it hangs from, keeping its shape. `dx`,
 * `dy` move it so the side or corner facing that card stays where it is (the scale is taken
 * from the card's top-left, so the transform eases the same way in and out).
 */
export interface AsideView {
  scale: number
  dx: number
  dy: number
}

/** A card that can be read: an answer, asked by the user or added by the model. */
export function isReadable(card: CanvasCard | undefined): boolean {
  return card?.kind === 'message' || card?.kind === 'expansion'
}

/** The card a card hangs from: a continuation's parent, an expansion's host. */
function upstream(card: CanvasCard): string | undefined {
  if (card.kind === 'message') return card.parentId
  if (card.kind === 'expansion') return card.hostId
  return undefined
}

/**
 * The thread of `readId`: the card read, the cards it continues or expands from up to the
 * start, and the continuations that follow it, however far.
 */
export function readingThread(cards: readonly CanvasCard[], readId: string): Set<string> {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const thread = new Set<string>()
  let current = byId.get(readId)
  while (current && !thread.has(current.id)) {
    thread.add(current.id)
    const up = upstream(current)
    current = up === undefined ? undefined : byId.get(up)
  }
  if (!thread.has(readId)) return thread
  const continuations = new Map<string, string[]>()
  for (const card of cards) {
    if (card.kind !== 'message' || card.parentId === undefined) continue
    continuations.set(card.parentId, [...(continuations.get(card.parentId) ?? []), card.id])
  }
  const queue = [readId]
  while (queue.length > 0) {
    for (const next of continuations.get(queue.pop() as string) ?? []) {
      if (thread.has(next)) continue
      thread.add(next)
      queue.push(next)
    }
  }
  return thread
}

/** Where in `rect` it shrinks toward, as shares of its width and height: the side facing `toward`. */
function anchorToward(rect: CanvasRect, toward: CanvasRect | undefined): { x: number; y: number } {
  if (!toward) return { x: 0.5, y: 0.5 }
  const cx = toward.x + toward.w / 2
  const cy = toward.y + toward.h / 2
  return {
    x: cx <= rect.x ? 0 : cx >= rect.x + rect.w ? 1 : 0.5,
    y: cy <= rect.y ? 0 : cy >= rect.y + rect.h ? 1 : 0.5
  }
}

/**
 * The cards that step aside while `readId` is read: every expansion card, and every card the
 * model added, off its thread. Each shrinks into `ASIDE_SIZE` toward the card it hangs from.
 * Collapsed cards are already only their titles and stay as they are, as do notes and pages.
 */
export function readingAsides(
  cards: readonly CanvasCard[],
  readId: string
): Map<string, AsideView> {
  const thread = readingThread(cards, readId)
  const asides = new Map<string, AsideView>()
  if (thread.size === 0) return asides
  const byId = new Map(cards.map((card) => [card.id, card]))
  for (const card of cards) {
    if (thread.has(card.id)) continue
    const aside = card.kind === 'expansion' || (card.kind === 'message' && card.spawned === true)
    if (!aside || card.collapsedFrom !== undefined) continue
    const { rect } = card
    const scale = Math.min(1, ASIDE_SIZE.w / rect.w, ASIDE_SIZE.h / rect.h)
    const up = upstream(card)
    const from = up === undefined ? undefined : byId.get(up)
    const anchor = anchorToward(rect, from?.rect)
    asides.set(card.id, {
      scale,
      dx: anchor.x * rect.w * (1 - scale),
      dy: anchor.y * rect.h * (1 - scale)
    })
  }
  return asides
}
