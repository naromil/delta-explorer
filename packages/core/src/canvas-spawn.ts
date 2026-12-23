/**
 * Cards the model adds beside its own answer through the canvas tools: an exploration card
 * asks a follow-up in its own space, a visual card shows a graph, chart or diagram the model
 * wrote. Both continue the answering card (`parentId`), with the relation on their line.
 * Main validates the tool input; this distrusts it again and places the cards, each on the
 * side its role belongs to, and tidies them once the answer and its cards have settled. The
 * expansion card of a guidance mark is placed the same way, on the side the mark names.
 */
import type { CanvasArrangeResult } from './canvas-arrange'
import type { CanvasCard, CanvasRect } from './canvas'
import { CARD_WIDTHS, cardRects, rectClearOf, rectsOverlap, withoutField } from './canvas'
import type { AnswerLength } from './prompts'
import { tidySelection } from './canvas-tidy'
import type { TidyItems } from './canvas-tidy'
import type { GuidanceMark, GuidanceSide, GuidanceSize } from './rich-text'
import type { Turn } from './conversation'

/**
 * What an exploration card is for, which decides its side: background the answer builds on
 * goes on the left, going deeper on the right (the default), a worked example below.
 */
export const EXPLORE_ROLES = ['background', 'deeper', 'example'] as const
export type ExploreRole = (typeof EXPLORE_ROLES)[number]
/** Visuals always go below the answer they illustrate. */
export type SpawnRole = ExploreRole | 'visual'

/**
 * The widths an answer may give the visual it adds (*Convenient Interaction of Canvas*: "Visual
 * cards can have custom width mandated by their parent card"), on the presets every card keeps to.
 */
export const VISUAL_WIDTH_NAMES = ['small', 'medium', 'large', 'full'] as const
export type VisualWidth = (typeof VISUAL_WIDTH_NAMES)[number]
export const VISUAL_WIDTHS: Record<VisualWidth, number> = {
  small: CARD_WIDTHS[3],
  medium: CARD_WIDTHS[2],
  large: CARD_WIDTHS[1],
  full: CARD_WIDTHS[0]
}

export type CanvasSpawn =
  | {
      kind: 'explore'
      question: string
      relation: string
      role?: ExploreRole
      /** The length the model chose for the card's answer, with the width it carries (T123). */
      length?: AnswerLength
    }
  | {
      kind: 'visual'
      title: string
      content: string
      relation: string
      /** The width the answer that added it chose; none keeps the usual one. */
      width?: VisualWidth
    }

export function spawnRole(spawn: CanvasSpawn): SpawnRole {
  return spawn.kind === 'visual' ? 'visual' : (spawn.role ?? 'deeper')
}

function isAnswerLength(value: unknown): value is AnswerLength {
  return value === 'brief' || value === 'standard' || value === 'detailed'
}

function isExploreRole(value: unknown): value is ExploreRole {
  return typeof value === 'string' && (EXPLORE_ROLES as readonly string[]).includes(value)
}

function isVisualWidth(value: unknown): value is VisualWidth {
  return typeof value === 'string' && (VISUAL_WIDTH_NAMES as readonly string[]).includes(value)
}

export const SPAWN_SIZES = {
  explore: { w: 480, h: 340 },
  visual: { w: 440, h: 340 }
} as const

/** Room for the line and its relation label between the answer and what it adds. */
const SPAWN_REACH = 120
const SPAWN_GAP = 24
const QUESTION_LIMIT = 400
const TITLE_LIMIT = 80
const RELATION_LIMIT = 40
const CONTENT_LIMIT = 6000

function clip(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat
}

/** A spawn as the renderer received it, made sound; null when nothing usable is left. */
export function soundSpawn(raw: unknown): CanvasSpawn | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const relation = clip(value.relation, RELATION_LIMIT)
  if (value.kind === 'explore') {
    const question = clip(value.question, QUESTION_LIMIT)
    if (!question) return null
    // An unknown role is not worth refusing the card over; it goes where deeper ones go. An
    // unknown length (or "none") leaves the length to the answer, at today's width (T123).
    return {
      kind: 'explore',
      question,
      relation,
      ...(isExploreRole(value.role) ? { role: value.role } : {}),
      ...(isAnswerLength(value.length) ? { length: value.length } : {})
    }
  }
  if (value.kind === 'visual' && typeof value.content === 'string') {
    const content = value.content.trim().slice(0, CONTENT_LIMIT)
    const title = clip(value.title, TITLE_LIMIT) || 'Visual'
    if (!content) return null
    return {
      kind: 'visual',
      title,
      content,
      relation,
      ...(isVisualWidth(value.width) ? { width: value.width } : {})
    }
  }
  return null
}

/**
 * A `size` rectangle beside `parent` on `side`: right or left starting level with its top,
 * below starting level with its left edge, moved down past whatever is already there (`taken`).
 */
export function rectBeside(
  taken: CanvasRect[],
  parent: CanvasRect,
  size: { w: number; h: number },
  side: GuidanceSide
): CanvasRect {
  const { x, y, w, h } = parent
  const start =
    side === 'left'
      ? { x: x - SPAWN_REACH - size.w, y }
      : side === 'right'
        ? { x: x + w + SPAWN_REACH, y }
        : { x, y: y + h + SPAWN_REACH }
  return rectClearOf({ ...start, w: size.w, h: size.h }, taken, SPAWN_GAP)
}

const ROLE_SIDES: Record<SpawnRole, GuidanceSide> = {
  background: 'left',
  deeper: 'right',
  example: 'below',
  visual: 'below'
}

/**
 * Where a card added to `parentId` goes, by its role: deeper cards in a column on the parent's
 * right, background in a column on its left, both starting level with its top; examples and
 * visuals below it, starting level with its left edge. Each moves down past whatever is
 * already there, earlier additions included (the settling tidy turns those below into a row). The sides stay clear of the parent's own growth,
 * since an answer only grows downward, and fitting an answer pushes what is below it down.
 * `width` is the one the model chose, by a length (T123) or for a visual; none keeps the usual size.
 */
export function spawnRect(
  cards: CanvasCard[],
  parentId: string,
  kind: CanvasSpawn['kind'],
  role: SpawnRole = kind === 'visual' ? 'visual' : 'deeper',
  width?: number
): CanvasRect | null {
  const parent = cards.find((card) => card.id === parentId)
  if (!parent) return null
  const size = { ...SPAWN_SIZES[kind], ...(width === undefined ? {} : { w: width }) }
  return rectBeside(cardRects(cards), parent.rect, size, ROLE_SIDES[role])
}

/**
 * Where a card added beside `parentId` would land right now on each side, so the model can
 * choose a side whose card stays near (T57): `gap` is how far out from the parent's edge, `drop`
 * how far it was pushed down past cards already there (from level with the parent's top for
 * left and right, from the first spot under it for below). Null when the parent is gone.
 */
export interface SpawnDistance {
  side: GuidanceSide
  gap: number
  drop: number
}

export function spawnDistances(
  cards: CanvasCard[],
  parentId: string,
  size: { w: number; h: number } = SPAWN_SIZES.explore
): SpawnDistance[] | null {
  const parent = cards.find((card) => card.id === parentId)
  if (!parent) return null
  const { x, y, w, h } = parent.rect
  return (['right', 'left', 'below'] as const).map((side) => {
    const rect = rectBeside(cardRects(cards), parent.rect, size, side)
    if (side === 'below') {
      const gap = Math.round(rect.y - (y + h))
      return { side, gap, drop: Math.max(0, gap - SPAWN_REACH) }
    }
    const gap = Math.round(side === 'right' ? rect.x - (x + w) : x - (rect.x + rect.w))
    return { side, gap, drop: Math.max(0, Math.round(rect.y - y)) }
  })
}

/**
 * The expansion card sizes a guidance mark may ask for, on the width presets (T87): the height is
 * only where the card starts, as it fits its answer.
 */
export const GUIDANCE_CARD_SIZES: Record<GuidanceSize, { w: number; h: number }> = {
  small: { w: 400, h: 240 },
  medium: { w: 480, h: 360 },
  large: { w: 560, h: 500 }
}

/**
 * Where the expansion card of a guidance mark in `hostId` goes: on the side and at the size
 * the guidance pass chose, right and medium when it chose nothing, clear of every card.
 */
export function guidanceCardRect(
  cards: CanvasCard[],
  hostId: string,
  mark: Pick<GuidanceMark, 'side' | 'size'>
): CanvasRect | null {
  const host = cards.find((card) => card.id === hostId)
  if (!host) return null
  return rectBeside(
    cardRects(cards),
    host.rect,
    GUIDANCE_CARD_SIZES[mark.size ?? 'medium'],
    mark.side ?? 'right'
  )
}

/**
 * The cards under `rootId` that the agent placed and the user has not moved since: the root's
 * children in `placed`, their children in `placed`, and so on. A card the user moved cuts off
 * everything under it, which then stays where it is too.
 */
export function untouchedSpawns(
  cards: CanvasCard[],
  rootId: string,
  placed: ReadonlySet<string>
): string[] {
  const found: string[] = []
  const reached = new Set([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const card of cards) {
      if (card.kind !== 'message' || reached.has(card.id) || !placed.has(card.id)) continue
      if (card.parentId === undefined || !reached.has(card.parentId)) continue
      reached.add(card.id)
      found.push(card.id)
      grew = true
    }
  }
  return found
}

/**
 * The tidy for an answer whose cards have settled: the answer and the cards the agent placed
 * under it that nobody moved, laid out as a tree that keeps each card on its side. The answer
 * itself stays exactly where it is, since the user is reading it; when the tree would then land
 * on anything else, nothing moves.
 */
export function settleSpawns(
  items: TidyItems,
  rootId: string,
  placed: ReadonlySet<string>
): CanvasArrangeResult {
  const root = items.cards.find((card) => card.id === rootId)
  const spawns = untouchedSpawns(items.cards, rootId, placed)
  if (!root || spawns.length === 0) return { ok: false }
  const tidied = tidySelection(items, new Set([rootId, ...spawns]))
  if (!tidied.ok) return tidied
  const rootMove = tidied.cards.find((update) => update.id === rootId)
  const dx = rootMove ? root.rect.x - rootMove.rect.x : 0
  const dy = rootMove ? root.rect.y - rootMove.rect.y : 0
  const shift = (rect: CanvasRect): CanvasRect => ({ ...rect, x: rect.x + dx, y: rect.y + dy })
  const cards = tidied.cards.map((update) => ({ ...update, rect: shift(update.rect) }))
  const frames = tidied.frames.map((update) => ({ ...update, rect: shift(update.rect) }))
  const moving = new Set(cards.map((update) => update.id))
  const others = cardRects(items.cards, moving)
  if (cards.some((update) => others.some((rect) => rectsOverlap(update.rect, rect)))) {
    return { ok: false }
  }
  const before = new Map(items.cards.map((card) => [card.id, card.rect]))
  const changed = cards.filter((update) => {
    const old = before.get(update.id)
    return !old || old.x !== update.rect.x || old.y !== update.rect.y
  })
  return changed.length > 0 ? { ok: true, cards: changed, frames } : { ok: false }
}

/**
 * How the user has treated the cards the model added on this canvas so far (T78), so the model
 * can judge whether another would be welcome rather than add one by habit: `followed` cards the
 * user went on from (a question continuing one, a term expanded in it, or a question asking about
 * it), `left` answered ones with none of that, `folded` ones they collapsed. Each is named by its
 * question or title. `asked` counts the questions the user asked themselves, the card being
 * answered not included. Cards under `cardId` (an answer asked again) and cards still waiting
 * for their answer are left out: the user has not had a chance to treat them yet.
 */
export interface AddedCardHistory {
  asked: number
  followed: string[]
  left: string[]
  folded: string[]
}

const HISTORY_NAME_LIMIT = 80

export function addedCardHistory(
  cards: CanvasCard[],
  turns: Turn[],
  cardId: string
): AddedCardHistory {
  const text = new Map(turns.map((turn) => [turn.id, turn.content]))
  const history: AddedCardHistory = { asked: 0, followed: [], left: [], folded: [] }
  const under = new Set(untouchedSpawns(cards, cardId, new Set(cards.map((card) => card.id))))
  for (const card of cards) {
    if (card.kind !== 'message' || card.id === cardId || under.has(card.id)) continue
    if (!card.spawned) {
      history.asked += 1
      continue
    }
    if (!(text.get(card.turnId) ?? '').trim()) continue
    const name = clip(text.get(card.userTurnId), HISTORY_NAME_LIMIT) || 'an added card'
    const followed = cards.some(
      (other) =>
        (other.kind === 'message' && other.parentId === card.id && !other.spawned) ||
        (other.kind === 'expansion' && other.hostId === card.id) ||
        (other.kind === 'message' && (other.sources ?? []).includes(card.id))
    )
    if (followed) history.followed.push(name)
    else if (card.collapsedFrom !== undefined) history.folded.push(name)
    else history.left.push(name)
  }
  return history
}

/**
 * The cards once the user asks card `id` as `question`: a card the model added is theirs from the
 * moment they rewrite its question, and no longer counts as the model's. Asked again unchanged, it
 * stays the model's.
 */
export function withQuestionRewritten(
  cards: CanvasCard[],
  turns: Turn[],
  id: string,
  question: string
): CanvasCard[] {
  return cards.map((card) => {
    if (card.id !== id || card.kind !== 'message' || !card.spawned) return card
    const asked = turns.find((turn) => turn.id === card.userTurnId)?.content.trim()
    return asked === question.trim() ? card : withoutField(card, 'spawned')
  })
}
