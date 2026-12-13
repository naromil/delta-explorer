/**
 * The main thread (*Convenient Interaction of Canvas*): "the current vertical list of cards that
 * consists a topic that we are engaged on". This is the walk the removed reading mode (T81) used,
 * kept as the seed of the linear canvas (T89), which adds the switched-on branch per fork.
 * Pure: cards in, ids out.
 */
import type { CanvasCard } from './canvas'

/** The card a card hangs from: a continuation's parent, an expansion's host. */
export function upstreamOf(card: CanvasCard): string | undefined {
  if (card.kind === 'message') return card.parentId
  if (card.kind === 'expansion') return card.hostId
  return undefined
}

/**
 * The thread through `cardId`: the card, the cards it continues or expands from up to the start
 * ("the ancestors of the main card are always in the thread, including through an expansion
 * relationship"), and every continuation that follows it, however far. Its own expansions are
 * left out. Empty for a card that is gone; a loop in the links is walked once.
 */
export function threadThrough(cards: readonly CanvasCard[], cardId: string): Set<string> {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const thread = new Set<string>()
  let current = byId.get(cardId)
  while (current && !thread.has(current.id)) {
    thread.add(current.id)
    const up = upstreamOf(current)
    current = up === undefined ? undefined : byId.get(up)
  }
  if (!thread.has(cardId)) return thread
  const continuations = new Map<string, string[]>()
  for (const card of cards) {
    if (card.kind !== 'message' || card.parentId === undefined) continue
    continuations.set(card.parentId, [...(continuations.get(card.parentId) ?? []), card.id])
  }
  const queue = [cardId]
  while (queue.length > 0) {
    for (const next of continuations.get(queue.pop() as string) ?? []) {
      if (thread.has(next)) continue
      thread.add(next)
      queue.push(next)
    }
  }
  return thread
}
