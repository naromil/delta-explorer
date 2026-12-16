/**
 * The main thread (*Convenient Interaction of Canvas*): "the current vertical list of cards that
 * consists a topic that we are engaged on". This is the walk the removed reading mode (T81) used,
 * kept as the seed of the linear canvas (T89), which adds the switched-on branch per fork.
 * Pure: cards in, ids out.
 */
import type { CanvasCard } from './canvas'

/** The card a card hangs from: a continuation's (or a note's) parent, an expansion's host. */
export function upstreamOf(card: CanvasCard): string | undefined {
  if (card.kind === 'message' || card.kind === 'note') return card.parentId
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

/* ---- The linear canvas (T89) ---- */

/**
 * Whether a card stands beside the card it hangs from rather than after it: an expansion, and a
 * visual the model drew (#170: "a card's kind follows how it relates to its parent").
 */
export function isSideCard(card: CanvasCard): boolean {
  return card.kind === 'expansion' || (card.kind === 'message' && card.visual === true)
}

/**
 * What hangs from each card: what continues it, in the order its branches stand in (the user's,
 * else oldest first), and what stands beside it, oldest first.
 */
export interface CanvasChildren {
  successors: ReadonlyMap<string, readonly string[]>
  sides: ReadonlyMap<string, readonly string[]>
  /** The newest successor the user asked, whatever its place: the one a fork goes on with. */
  newest: ReadonlyMap<string, string>
}

export function canvasChildren(cards: readonly CanvasCard[]): CanvasChildren {
  const ids = new Set(cards.map((card) => card.id))
  const successors = new Map<string, string[]>()
  const sides = new Map<string, string[]>()
  const newest = new Map<string, string>()
  const order = new Map<string, number>()
  for (const card of cards) {
    const up = upstreamOf(card)
    if (up === undefined || !ids.has(up)) continue
    const into = isSideCard(card) ? sides : successors
    into.set(up, [...(into.get(up) ?? []), card.id])
    if (isSideCard(card)) continue
    if ((card.kind === 'message' || card.kind === 'note') && card.order !== undefined) {
      order.set(card.id, card.order)
    }
    // An exploration the model added waits to be switched on, never on by itself.
    if (!(card.kind === 'message' && card.spawned)) newest.set(up, card.id)
  }
  // A branch asked after the user put the others in order stands after them.
  const placeOf = (id: string): number => order.get(id) ?? Number.MAX_VALUE
  if (order.size > 0) {
    for (const [up, ids] of successors) {
      successors.set(
        up,
        [...ids].sort((a, b) => placeOf(a) - placeOf(b))
      )
    }
  }
  return { successors, sides, newest }
}

/**
 * The successor a fork continues with: the one switched on (`choices`), else the newest the user
 * asked ("Every new card, branch or expansion, switches on"). An exploration the model added is a
 * predicted direction (#170), so it continues the thread only once it is switched on.
 */
export function chosenSuccessor(
  children: CanvasChildren,
  id: string,
  choices: Readonly<Record<string, string>>
): string | undefined {
  const next = children.successors.get(id) ?? []
  const chosen = choices[id]
  if (chosen !== undefined && next.includes(chosen)) return chosen
  return children.newest.get(id)
}

/**
 * The main thread through `mainId`, top to bottom: every card it hangs from up to the start of
 * its session (through expansions too), then the switched-on successor of each card after it.
 * Empty when the card is gone; a loop in the links is walked once.
 */
export function mainThread(
  cards: readonly CanvasCard[],
  mainId: string,
  choices: Readonly<Record<string, string>>,
  children: CanvasChildren = canvasChildren(cards)
): string[] {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const up: string[] = []
  let current = byId.get(mainId)
  while (current && !up.includes(current.id)) {
    up.push(current.id)
    const parent = upstreamOf(current)
    current = parent === undefined ? undefined : byId.get(parent)
  }
  if (up.length === 0) return []
  const thread = up.reverse()
  for (let next = chosenSuccessor(children, mainId, choices); next !== undefined;) {
    if (thread.includes(next)) break
    thread.push(next)
    next = chosenSuccessor(children, next, choices)
  }
  return thread
}

/**
 * The choices that put `id` on the thread: at every fork above it, the successor leading to it.
 * The rest of `choices` stays, so a branch switched on further down is still on.
 */
export function choicesThrough(
  cards: readonly CanvasCard[],
  id: string,
  choices: Readonly<Record<string, string>>
): Record<string, string> {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const next = { ...choices }
  const seen = new Set<string>()
  let current = byId.get(id)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    const parent = upstreamOf(current)
    if (parent === undefined) break
    if (!isSideCard(current)) next[parent] = current.id
    current = byId.get(parent)
  }
  return next
}

/** The successors of the card `id` continues, in the order they stand in, with `id` among them. */
export function forkOf(
  children: CanvasChildren,
  cards: readonly CanvasCard[],
  id: string
): string[] {
  const card = cards.find((item) => item.id === id)
  const parent = card && !isSideCard(card) ? upstreamOf(card) : undefined
  return parent === undefined ? [] : [...(children.successors.get(parent) ?? [])]
}
