/**
 * Canvas model: where each message and expansion sits on an infinite plane.
 *
 * A canvas is an ordinary conversation record (`source: 'canvas'`) whose turns
 * and expansions keep their usual shape, so saving, the curator and export need
 * nothing new. This layout is the only addition. Everything here is pure.
 */
import type { AnswerLength } from './answer-length'
import { ANSWER_LENGTH_STEPS } from './answer-length'
import type { Turn } from './conversation'
import type { CanvasContextExcerpt, CanvasSourceExcerpt } from './prompts'
import {
  buildCanvasContextNote,
  buildCanvasSourcesNote,
  buildExpandAncestorQuestion,
  buildExpandPromptedInstruction,
  buildExpandUserInstruction,
  buildPageCanvasContextMessage
} from './prompts'
import type { ProviderMessage } from './messages'
import type { ExpansionNode } from './rich-text'
import { expansionPath, findExpansionInTurns } from './rich-text'

export interface CanvasPoint {
  x: number
  y: number
}

export interface CanvasRect extends CanvasPoint {
  w: number
  h: number
}

/** Screen position = world position * zoom + (x, y). */
export interface CanvasViewport extends CanvasPoint {
  zoom: number
}

export const CANVAS_COLORS = ['red', 'amber', 'green', 'teal', 'blue', 'violet'] as const
export type CanvasColor = (typeof CANVAS_COLORS)[number]

/** One question and its answer. */
export interface CanvasMessageCard {
  kind: 'message'
  id: string
  rect: CanvasRect
  userTurnId: number
  turnId: number
  /** The card this one continues; its session history is what the model sees. */
  parentId?: string
  /** Cards asked about: their text goes with the request, not their history. */
  sources?: string[]
  /** Added by the model through a canvas tool, not asked by the user. */
  spawned?: true
  /** How its parent's answer relates to it, written on the line from the parent. */
  relation?: string
  /**
   * A visual the model drew beside its answer (T89 step 6, #170): laid out as an expansion of
   * its parent, shown whole beside it, rather than as a branch that continues it.
   */
  visual?: true
  /** The side of its parent a visual stands on, once the user moved it. */
  side?: CanvasExpansionSide
  /** Its place among the branches of its fork, once the user put them in order (T97). */
  order?: number
  color?: CanvasColor
  /** Shown as its title alone; this is the height to return to. */
  collapsedFrom?: number
  /** Put down at a default size and not fitted yet: its first fit may keep `centred` (#151). */
  unfixed?: CanvasAxes
  /** Put down centred on a point: its first fit keeps that centre while nothing joins it. */
  centred?: true
  /**
   * On the free board: the height the user gave it, drawn, clicked or resized. Its answer is asked
   * for the words that fit (`card-words.ts`), and `rect` then follows the answer.
   */
  drawnHeight?: number
}

/** One expansion, linked from its term in `hostId`, and otherwise a card like any other. */
export interface CanvasExpansionCard {
  kind: 'expansion'
  id: string
  rect: CanvasRect
  turnId: number
  expansionId: number
  /** The card whose text holds the expanded term. */
  hostId: string
  /** The side of its host its title stands on in the linear canvas (T89); right when unset. */
  side?: CanvasExpansionSide
  color?: CanvasColor
  collapsedFrom?: number
  unfixed?: CanvasAxes
  drawnHeight?: number
}

/** The user's own text. It stands on the plane like a card, but holds no turn. */
export interface CanvasNoteCard {
  kind: 'note'
  id: string
  rect: CanvasRect
  text: string
  /** The card it was written after: a note stands in that card's thread (T89, #166). */
  parentId?: string
  /** Its place among the branches of its fork, once the user put them in order (T97). */
  order?: number
  color?: CanvasColor
}

/**
 * A web page's text, held in a user turn. The extension opens a page as a canvas with this as
 * its first card: every session that continues it gets the page as context, as a look-up does,
 * and its terms expand into cards like an answer's.
 */
export interface CanvasPageCard {
  kind: 'page'
  id: string
  rect: CanvasRect
  turnId: number
  title: string
  url: string
  color?: CanvasColor
  collapsedFrom?: number
}

/** Where an expansion's title stands beside its host. */
export type CanvasExpansionSide = 'left' | 'right'

export type CanvasCard = CanvasMessageCard | CanvasExpansionCard | CanvasNoteCard | CanvasPageCard

/**
 * The dimensions of a card's size that are not fixed yet: a card put down at a default size
 * waits for its answer to choose them. A size the user set is fixed, and so is everything once
 * the answer has fitted it; a card without the field (every older one) is fixed.
 */
export interface CanvasAxes {
  w?: true
  h?: true
}

export const BOTH_AXES: CanvasAxes = { w: true, h: true }

/** A titled region under the cards. What it holds is decided by geometry, at the moment it moves. */
export interface CanvasFrame {
  id: string
  rect: CanvasRect
  title: string
  color?: CanvasColor
}

/** What a link sends: the card at its start alone, or everything leading up to that card. */
export type CanvasLinkContext = 'card' | 'branch'

/** An arrow the user drew between two cards, labelled with how they relate. */
export interface CanvasLink {
  id: string
  from: string
  to: string
  label?: string
  /** Sends the start's text to the end's branch. Without it the arrow is only a drawing. */
  context?: CanvasLinkContext
  /** A passage selected in the start card: a `card` link sends only this, not the whole card. */
  quote?: string
}

/**
 * The web chat (ChatGPT and the like) a canvas mirrors, which the extension asks instead of the
 * user's own model while the chat's tab is open. The chat is one line, so `exchanges` names the
 * card holding each of its question/answer pairs in the chat's order: null where none does (a
 * deleted card, or a card asked again since).
 */
export interface CanvasWebChat {
  site: string
  url: string
  exchanges: Array<string | null>
}

/**
 * Which board shows a canvas (T100). `free` is the one its cards are placed on by hand; without it
 * a canvas is read as a thread on the linear board, which the desktop calls a chat.
 */
export type CanvasBoardKind = 'free'

export interface CanvasLayout {
  board?: CanvasBoardKind
  cards: CanvasCard[]
  viewport: CanvasViewport
  frames: CanvasFrame[]
  links: CanvasLink[]
  /** Standing cards brought forward, lowest first. Any card not named here is above them. */
  stack: string[]
  /**
   * On the linear board only: where each card stood on the free board it came from, for when the
   * canvas goes back (`toFreeBoard`). Reading it as a thread moves and sizes cards as it likes.
   */
  places?: CanvasPlace[]
  webChat?: CanvasWebChat
}

export interface CanvasPlace {
  id: string
  rect: CanvasRect
}

export type CanvasSide = 'right' | 'bottom' | 'left' | 'top'

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 2
/** Below this zoom body text cannot be read, so a card shows its title at a legible size. */
export const FAR_ZOOM = 0.5
export const DEFAULT_VIEWPORT: CanvasViewport = { x: 0, y: 0, zoom: 1 }

export const MIN_MESSAGE_SIZE = { w: 200, h: 120 }
export const MIN_EXPANSION_SIZE = { w: 140, h: 84 }
/** The full width (T98), what a chat or a document viewer gives its text: the first of `CARD_WIDTHS`. */
export const DEFAULT_MESSAGE_SIZE = { w: 720, h: 440 }
/** A card put down by a click on the free board, where several stand side by side (#89). */
export const FREE_MESSAGE_SIZE = { w: 560, h: 440 }
export const DEFAULT_EXPANSION_SIZE = { w: 480, h: 280 }
export const DEFAULT_PAGE_SIZE = { w: 720, h: 640 }
export const MIN_NOTE_SIZE = { w: 100, h: 60 }
export const DEFAULT_NOTE_SIZE = { w: 240, h: 150 }
export const MIN_FRAME_SIZE = { w: 160, h: 100 }
/** Enough for a header holding one line of caption (see .canvas-card-header). */
export const COLLAPSED_CARD_HEIGHT = 40

/** Below this many world pixels of drag, a gesture counts as a click. */
export const CLICK_DRAG_LIMIT = 6

/** Sides this close count as shared, so a rounded rectangle cannot break a session. */
const SIDE_EPSILON = 1
/** Two rectangles must meet along at least this much of a side to share it. */
const MIN_SHARED_LENGTH = 24
/** A seam stops short of the rounded corners of the cards either side of it (`canvas.css`). */
const SEAM_CORNER = 6
const MIN_LINK_REACH = 48

/** A copy without one optional field, keeping the object's own type. */
export function withoutField<T extends object>(item: T, field: keyof T): T {
  const copy = { ...item }
  delete copy[field]
  return copy
}

/* ---- Rectangles ---- */

export function rectFromPoints(a: CanvasPoint, b: CanvasPoint): CanvasRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y)
  }
}

/** A default-sized rectangle placed at the pointer: its corner is there, as when drawing one. */
export function rectFromCorner(point: CanvasPoint, size: { w: number; h: number }): CanvasRect {
  return { x: point.x, y: point.y, w: size.w, h: size.h }
}

export function rectCenteredAt(point: CanvasPoint, size: { w: number; h: number }): CanvasRect {
  return { x: point.x - size.w / 2, y: point.y - size.h / 2, w: size.w, h: size.h }
}

/**
 * The default-sized rectangle drawn by a click at `point`, extending away from cards whose
 * edge the click lies on, so it joins them by its own side: to the left of a card whose left
 * edge was clicked, above one whose top was, right and down on a tie. A click on no edge puts
 * it centred on the point, as a double-click does, since its answer sizes it.
 */
export function clickRectAt(
  point: CanvasPoint,
  size: { w: number; h: number },
  others: CanvasRect[],
  threshold: number
): CanvasRect {
  const near = (edge: number, at: number): boolean => Math.abs(edge - at) <= threshold
  const within = (at: number, start: number, length: number): boolean =>
    at >= start && at <= start + length
  const onSides = { left: false, right: false, top: false, bottom: false }
  for (const rect of others) {
    if (within(point.y, rect.y, rect.h)) {
      if (near(rect.x, point.x)) onSides.right = true
      if (near(rect.x + rect.w, point.x)) onSides.left = true
    }
    if (within(point.x, rect.x, rect.w)) {
      if (near(rect.y, point.y)) onSides.bottom = true
      if (near(rect.y + rect.h, point.y)) onSides.top = true
    }
  }
  if (!onSides.left && !onSides.right && !onSides.top && !onSides.bottom) {
    return rectCenteredAt(point, size)
  }
  return {
    x: onSides.right && !onSides.left ? point.x - size.w : point.x,
    y: onSides.bottom && !onSides.top ? point.y - size.h : point.y,
    w: size.w,
    h: size.h
  }
}

/** Touching along a side is not overlapping: that is how a session is laid out. */
export function rectsOverlap(a: CanvasRect, b: CanvasRect): boolean {
  return (
    a.x + a.w - b.x > SIDE_EPSILON &&
    b.x + b.w - a.x > SIDE_EPSILON &&
    a.y + a.h - b.y > SIDE_EPSILON &&
    b.y + b.h - a.y > SIDE_EPSILON
  )
}

/** `rect` moved straight down until it overlaps none of `others`. */
export function rectClearBelow(rect: CanvasRect, others: CanvasRect[]): CanvasRect {
  const hit = others.find((other) => rectsOverlap(rect, other))
  return hit ? rectClearBelow({ ...rect, y: hit.y + hit.h }, others) : rect
}

/** `rect` moved straight down until it keeps at least `gap` from each of `others`. */
export function rectClearOf(rect: CanvasRect, others: CanvasRect[], gap: number): CanvasRect {
  const grown = others.map((other) => ({
    x: other.x - gap,
    y: other.y - gap,
    w: other.w + gap * 2,
    h: other.h + gap * 2
  }))
  return rectClearBelow(rect, grown)
}

/** The smallest rectangle holding both. */
export function unionRect(a: CanvasRect, b: CanvasRect): CanvasRect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y
  }
}

export function containsRect(outer: CanvasRect, inner: CanvasRect): boolean {
  return (
    inner.x >= outer.x - SIDE_EPSILON &&
    inner.y >= outer.y - SIDE_EPSILON &&
    inner.x + inner.w <= outer.x + outer.w + SIDE_EPSILON &&
    inner.y + inner.h <= outer.y + outer.h + SIDE_EPSILON
  )
}

export function containsPoint(rect: CanvasRect, point: CanvasPoint): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.w &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.h
  )
}

/** Moves `rect` inside `bounds`, shrinking it only when it cannot otherwise fit. */
export function clampRectInside(rect: CanvasRect, bounds: CanvasRect): CanvasRect {
  const w = Math.min(rect.w, bounds.w)
  const h = Math.min(rect.h, bounds.h)
  return {
    x: Math.min(Math.max(rect.x, bounds.x), bounds.x + bounds.w - w),
    y: Math.min(Math.max(rect.y, bounds.y), bounds.y + bounds.h - h),
    w,
    h
  }
}

export function clampPointInside(point: CanvasPoint, bounds: CanvasRect): CanvasPoint {
  return {
    x: Math.min(Math.max(point.x, bounds.x), bounds.x + bounds.w),
    y: Math.min(Math.max(point.y, bounds.y), bounds.y + bounds.h)
  }
}

function overlapLength(aStart: number, aLength: number, bStart: number, bLength: number): number {
  return Math.min(aStart + aLength, bStart + bLength) - Math.max(aStart, bStart)
}

/** The side of `a` that touches `b`, if they share enough of one to count as touching. */
export function sharedSide(a: CanvasRect, b: CanvasRect): CanvasSide | undefined {
  if (overlapLength(a.y, a.h, b.y, b.h) >= MIN_SHARED_LENGTH) {
    if (Math.abs(a.x + a.w - b.x) <= SIDE_EPSILON) return 'right'
    if (Math.abs(b.x + b.w - a.x) <= SIDE_EPSILON) return 'left'
  }
  if (overlapLength(a.x, a.w, b.x, b.w) >= MIN_SHARED_LENGTH) {
    if (Math.abs(a.y + a.h - b.y) <= SIDE_EPSILON) return 'bottom'
    if (Math.abs(b.y + b.h - a.y) <= SIDE_EPSILON) return 'top'
  }
  return undefined
}

export function sharesSide(a: CanvasRect, b: CanvasRect): boolean {
  return sharedSide(a, b) !== undefined
}

/* ---- Snapping ---- */

export interface SnapResult {
  rect: CanvasRect
  guidesX: number[]
  guidesY: number[]
}

function nearestCandidate(
  value: number,
  candidates: number[],
  threshold: number
): number | undefined {
  let best: number | undefined
  let bestDistance = threshold
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - value)
    if (distance <= bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

function edgeCandidates(others: CanvasRect[]): { xs: number[]; ys: number[] } {
  return {
    xs: others.flatMap((rect) => [rect.x, rect.x + rect.w]),
    ys: others.flatMap((rect) => [rect.y, rect.y + rect.h])
  }
}

/** Pulls each edge of a rectangle being drawn or resized onto a nearby card edge. */
export function snapEdges(rect: CanvasRect, others: CanvasRect[], threshold: number): SnapResult {
  const { xs, ys } = edgeCandidates(others)
  const left = nearestCandidate(rect.x, xs, threshold)
  const right = nearestCandidate(rect.x + rect.w, xs, threshold)
  const top = nearestCandidate(rect.y, ys, threshold)
  const bottom = nearestCandidate(rect.y + rect.h, ys, threshold)
  const x = left ?? rect.x
  const y = top ?? rect.y
  return {
    rect: { x, y, w: (right ?? rect.x + rect.w) - x, h: (bottom ?? rect.y + rect.h) - y },
    guidesX: [left, right].filter((value) => value !== undefined),
    guidesY: [top, bottom].filter((value) => value !== undefined)
  }
}

/** Slides a whole rectangle so one of its edges lands on a nearby card edge. */
export function snapMove(rect: CanvasRect, others: CanvasRect[], threshold: number): SnapResult {
  const { xs, ys } = edgeCandidates(others)
  const axis = (start: number, length: number, candidates: number[]): number | undefined => {
    const near = nearestCandidate(start, candidates, threshold)
    const far = nearestCandidate(start + length, candidates, threshold)
    if (near === undefined) return far === undefined ? undefined : far - length
    if (far === undefined) return near
    return Math.abs(near - start) <= Math.abs(far - (start + length)) ? near : far - length
  }
  const x = axis(rect.x, rect.w, xs)
  const y = axis(rect.y, rect.h, ys)
  const snapped = { ...rect, x: x ?? rect.x, y: y ?? rect.y }
  return {
    rect: snapped,
    guidesX: x === undefined ? [] : [xs.includes(x) ? x : x + rect.w],
    guidesY: y === undefined ? [] : [ys.includes(y) ? y : y + rect.h]
  }
}

/* ---- Notes added to a request ---- */

function withNoteBeforeQuestion(messages: ProviderMessage[], note: string): ProviderMessage[] {
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (index < 0) return messages
  return messages.map((message, i) =>
    i === index ? { ...message, content: `${note}\n\n${message.content}` } : message
  )
}

/** Adds the cards asked about to the newest user message, so stored turns never carry them. */
export function withCanvasSources(
  messages: ProviderMessage[],
  sources: CanvasSourceExcerpt[]
): ProviderMessage[] {
  if (sources.length === 0) return messages
  return withNoteBeforeQuestion(messages, buildCanvasSourcesNote(sources))
}

/** Adds what is linked into the branch to the newest user message, like the cards asked about. */
export function withCanvasContext(
  messages: ProviderMessage[],
  items: CanvasContextExcerpt[]
): ProviderMessage[] {
  if (items.length === 0) return messages
  return withNoteBeforeQuestion(messages, buildCanvasContextNote(items))
}

/* ---- Card relationships ---- */

function cardById(cards: CanvasCard[], id: string | undefined): CanvasCard | undefined {
  return id === undefined ? undefined : cards.find((card) => card.id === id)
}

export function cardRects(cards: CanvasCard[], except?: ReadonlySet<string>): CanvasRect[] {
  return cards.filter((card) => !except?.has(card.id)).map((card) => card.rect)
}

/**
 * Every card `rect` could continue, newest first. A rectangle touching several
 * sessions continues only one: the history of the others is not sent.
 */
export function continuationCandidates(rect: CanvasRect, cards: CanvasCard[]): CanvasCard[] {
  return cards.filter((card) => card.kind !== 'note' && sharesSide(rect, card.rect)).reverse()
}

/** The newest card sharing a side with `rect`; none means `rect` starts a new session. */
export function continuationParent(rect: CanvasRect, cards: CanvasCard[]): CanvasCard | undefined {
  return continuationCandidates(rect, cards)[0]
}

/** A rectangle of `size` against one side of `rect`, sharing its top or left edge. */
export function rectAgainst(
  rect: CanvasRect,
  side: CanvasSide,
  size: { w: number; h: number }
): CanvasRect {
  const { x, y, w, h } = rect
  const slots: Record<CanvasSide, CanvasRect> = {
    right: { x: x + w, y, w: size.w, h: size.h },
    bottom: { x, y: y + h, w: size.w, h: size.h },
    left: { x: x - size.w, y, w: size.w, h: size.h },
    top: { x, y: y - size.h, w: size.w, h: size.h }
  }
  return slots[side]
}

/** The size of a card's `+`, which sits centred on its side; mirrors `.canvas-continue`. */
const CONTINUE_HANDLE_SIZE = 26

/**
 * Whether a card's `+` on this side would sit on something rather than in open space. Half of
 * it lies on the card itself, where only a card above this one in the pile (`ranks`) is in the
 * way: one lying under the card there cannot be seen.
 */
export function continueHandleBlocked(
  card: CanvasCard,
  side: CanvasSide,
  cards: CanvasCard[],
  ranks?: ReadonlyMap<string, number>
): boolean {
  const size = CONTINUE_HANDLE_SIZE
  const half = size / 2
  const { x, y, w, h } = card.rect
  const handle = {
    x: (side === 'right' ? x + w : x + w / 2) - half,
    y: (side === 'right' ? y + h / 2 : y + h) - half,
    w: size,
    h: size
  }
  const outside =
    side === 'right' ? { ...handle, x: x + w, w: half } : { ...handle, y: y + h, h: half }
  const level = ranks?.get(card.id)
  return cards.some((other) => {
    if (other.id === card.id) return false
    const above = level === undefined || (ranks?.get(other.id) ?? -1) > level
    return rectsOverlap(above ? handle : outside, other.rect)
  })
}

/** A spot against one side of a card (its own size by default), or null when something is in the way. */
export function adjacentSlot(
  card: CanvasCard,
  side: CanvasSide,
  cards: CanvasCard[],
  size: { w: number; h: number } = card.rect
): CanvasRect | null {
  const slot = rectAgainst(card.rect, side, size)
  return cardRects(cards).some((other) => rectsOverlap(slot, other)) ? null : slot
}

/** Which way each side of a draft can grow: away from the parent it is kept against. */
export function draftGrowth(side: CanvasSide | undefined): { x: 1 | -1; y: 1 | -1 } {
  return { x: side === 'left' ? -1 : 1, y: side === 'top' ? -1 : 1 }
}

/**
 * A draft after growing by `change`, with its far corner moving and the rest staying put.
 * Only the moving edges snap to `others`; a draft may grow over them.
 */
export function resizeDraftRect(
  start: CanvasRect,
  side: CanvasSide | undefined,
  change: { dw: number; dh: number },
  others: CanvasRect[],
  threshold: number
): SnapResult {
  const grow = draftGrowth(side)
  const startEdgeX = grow.x > 0 ? start.x : start.x + start.w
  const startEdgeY = grow.y > 0 ? start.y : start.y + start.h
  const { xs, ys } = edgeCandidates(others)
  const wanted = (edge: number, size: number, sign: number, candidates: number[]): number => {
    const near = nearestCandidate(edge + sign * size, candidates, threshold)
    return near === undefined ? size : sign * (near - edge)
  }
  const w = Math.max(
    wanted(startEdgeX, start.w + change.dw, grow.x, xs),
    Math.min(MIN_MESSAGE_SIZE.w, start.w)
  )
  const h = Math.max(
    wanted(startEdgeY, start.h + change.dh, grow.y, ys),
    Math.min(MIN_MESSAGE_SIZE.h, start.h)
  )
  const placed = (): CanvasRect => ({
    x: grow.x > 0 ? startEdgeX : startEdgeX - w,
    y: grow.y > 0 ? startEdgeY : startEdgeY - h,
    w,
    h
  })
  const rect = placed()
  const movingX = grow.x > 0 ? rect.x + rect.w : rect.x
  const movingY = grow.y > 0 ? rect.y + rect.h : rect.y
  return {
    rect,
    guidesX: threshold > 0 && xs.includes(movingX) ? [movingX] : [],
    guidesY: threshold > 0 && ys.includes(movingY) ? [movingY] : []
  }
}

/** The card a card came from: an expansion's host, or the card a message continues. */
export function sourceCardId(card: CanvasCard): string | undefined {
  if (card.kind === 'page') return undefined
  return card.kind === 'expansion' ? card.hostId : card.parentId
}

function rectCenter(rect: CanvasRect): CanvasPoint {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

/**
 * The card arrow-key navigation lands on: the nearest one whose centre lies that
 * way, where sideways distance counts double so a straight line wins over a diagonal.
 */
export function nearestCardInDirection(
  cards: CanvasCard[],
  id: string,
  side: CanvasSide
): CanvasCard | undefined {
  const from = cardById(cards, id)
  if (!from) return undefined
  const origin = rectCenter(from.rect)
  let best: CanvasCard | undefined
  let bestScore = Infinity
  for (const card of cards) {
    if (card.id === id) continue
    const center = rectCenter(card.rect)
    const dx = center.x - origin.x
    const dy = center.y - origin.y
    const ahead = { right: dx, left: -dx, bottom: dy, top: -dy }[side]
    const sideways = side === 'right' || side === 'left' ? Math.abs(dy) : Math.abs(dx)
    if (ahead <= SIDE_EPSILON) continue
    const score = ahead + sideways * 2
    if (score < bestScore) {
      best = card
      bestScore = score
    }
  }
  return best
}

/**
 * What an Alt+drag pulls out of its group: a card and its attached descendants. A child is
 * attached when it shares a side with its parent; one reached by a link stays, and so does
 * everything beyond it.
 */
export function pulledOutCardIds(cards: CanvasCard[], id: string): Set<string> {
  const pulled = new Set<string>()
  const visit = (cardId: string): void => {
    if (pulled.has(cardId)) return
    const card = cardById(cards, cardId)
    if (!card) return
    pulled.add(cardId)
    for (const other of cards) {
      const isChild =
        (other.kind === 'message' && other.parentId === cardId) ||
        (other.kind === 'expansion' && other.hostId === cardId)
      if (isChild && sharesSide(card.rect, other.rect)) visit(other.id)
    }
  }
  visit(id)
  return pulled
}

/**
 * The block a card belongs to: everything touching it, so adjacent rectangles move as one
 * when align, tidy or duplicate take it (a Shift+drag takes its descendants instead,
 * `cascadeCardIds`, since T54). Only touching counts, so a card pulled out of its session stays out while its
 * history still follows `parentId`, and a distant expansion stays and its link follows.
 */
export function movingCardIds(cards: CanvasCard[], id: string): Set<string> {
  const moving = new Set<string>()
  const visit = (cardId: string): void => {
    if (moving.has(cardId)) return
    const card = cardById(cards, cardId)
    if (!card) return
    moving.add(cardId)
    for (const other of cards) {
      if (sharesSide(card.rect, other.rect)) visit(other.id)
    }
  }
  visit(id)
  return moving
}

/** Everything that depends on a card: its continuations and its expansions. */
export function cascadeCardIds(cards: CanvasCard[], id: string): Set<string> {
  const cascade = new Set<string>()
  const visit = (cardId: string): void => {
    if (cascade.has(cardId)) return
    cascade.add(cardId)
    for (const other of cards) {
      if (other.kind === 'message' && other.parentId === cardId) visit(other.id)
      if (other.kind === 'note' && other.parentId === cardId) visit(other.id)
      if (other.kind === 'expansion' && other.hostId === cardId) visit(other.id)
    }
  }
  visit(id)
  return cascade
}

/* ---- Dropping a dragged card ---- */

export interface CanvasMoveUpdate {
  id: string
  rect: CanvasRect
}

/** Where a drag lands. Cards may overlap, so any drop is allowed. */
export function resolveMove(
  cards: CanvasCard[],
  moving: ReadonlySet<string>,
  dx: number,
  dy: number
): CanvasMoveUpdate[] {
  return cards
    .filter((card) => moving.has(card.id))
    .map((card) => ({
      id: card.id,
      rect: { ...card.rect, x: card.rect.x + dx, y: card.rect.y + dy }
    }))
}

/* ---- Resizing: adjacent cards stay joined ---- */

type CardRects = Map<string, CanvasRect>
type CardDimension = 'w' | 'h'

function rectsById(cards: CanvasCard[]): CardRects {
  return new Map(cards.map((card): [string, CanvasRect] => [card.id, card.rect]))
}

/** Whether `next` begins at the far edge of `from` along a dimension, sharing that side. */
function startsAtEdge(from: CanvasRect, next: CanvasRect, dimension: CardDimension): boolean {
  return dimension === 'w'
    ? Math.abs(from.x + from.w - next.x) <= SIDE_EPSILON &&
        overlapLength(from.y, from.h, next.y, next.h) >= MIN_SHARED_LENGTH
    : Math.abs(from.y + from.h - next.y) <= SIDE_EPSILON &&
        overlapLength(from.x, from.w, next.x, next.w) >= MIN_SHARED_LENGTH
}

/** Everything joined to `start` by shared sides, never passing through `barred`. */
function joinedTo(rects: CardRects, start: string, barred: ReadonlySet<string>): Set<string> {
  const joined = new Set([start])
  for (const id of joined) {
    const rect = rects.get(id) as CanvasRect
    for (const [otherId, other] of rects) {
      if (!barred.has(otherId) && sharesSide(rect, other)) joined.add(otherId)
    }
  }
  return joined
}

/**
 * What must move when the far edge of `id` does: the cards beyond that edge, and
 * whatever is joined to the rest only through them. A card also joined by another
 * route, such as one below a card alongside, keeps its place.
 */
function edgeFollowers(rects: CardRects, id: string, dimension: CardDimension): Set<string> {
  const beyond = new Set<string>()
  const carry = (fromId: string): void => {
    const from = rects.get(fromId) as CanvasRect
    for (const [otherId, other] of rects) {
      if (otherId === id || beyond.has(otherId) || !startsAtEdge(from, other, dimension)) continue
      beyond.add(otherId)
      carry(otherId)
    }
  }
  carry(id)
  if (beyond.size === 0) return beyond

  const anchored = joinedTo(rects, id, beyond)
  const followers = new Set(beyond)
  for (const joined of joinedTo(rects, id, new Set())) {
    if (!anchored.has(joined)) followers.add(joined)
  }
  return followers
}

/** How far followers can come back along a dimension before one reaches a card behind it. */
function roomBehind(
  rects: CardRects,
  id: string,
  followers: ReadonlySet<string>,
  dimension: CardDimension,
  counts: (cardId: string) => boolean
): number {
  let room = Infinity
  for (const follower of followers) {
    const rect = rects.get(follower) as CanvasRect
    for (const [otherId, other] of rects) {
      if (otherId === id || followers.has(otherId) || !counts(otherId)) continue
      const [start, otherEnd, crossing] =
        dimension === 'w'
          ? [rect.x, other.x + other.w, overlapLength(rect.y, rect.h, other.y, other.h)]
          : [rect.y, other.y + other.h, overlapLength(rect.x, rect.w, other.x, other.w)]
      if (crossing > 0 && otherEnd <= start + SIDE_EPSILON) {
        room = Math.min(room, Math.max(start - otherEnd, 0))
      }
    }
  }
  return room
}

type ResizeReach = 'joined' | 'everything'

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\n${b}` : `${b}\n${a}`
}

function overlappingPairs(rects: CardRects): Set<string> {
  const pairs = new Set<string>()
  const entries = [...rects]
  for (const [i, [aId, a]] of entries.entries()) {
    for (const [bId, b] of entries.slice(i + 1)) {
      if (rectsOverlap(a, b)) pairs.add(pairKey(aId, bId))
    }
  }
  return pairs
}

/**
 * Gives a standing card a new width or height. Its followers keep their distance from
 * the moved edge. Shrinking stops where a follower can come back no further, and growing
 * pushes what it newly reaches, with what follows that; cards already overlapping are left
 * that way. Both apply only to what `reach` covers: everything, or just the cards joined to
 * this one, which then never land on each other while it may cover the rest.
 * Returns false, with `rects` of no further use, if a push cannot settle.
 */
function resizeAlong(
  rects: CardRects,
  id: string,
  dimension: CardDimension,
  length: number,
  reach: ResizeReach
): boolean {
  const start = rects.get(id) as CanvasRect
  const followers = edgeFollowers(rects, id, dimension)
  const wanted = length - start[dimension]
  const joined = reach === 'joined' ? joinedTo(rects, id, new Set()) : null
  const counts = (cardId: string): boolean => joined === null || joined.has(cardId)
  const delta =
    wanted < 0 ? Math.max(wanted, -roomBehind(rects, id, followers, dimension, counts)) : wanted
  if (delta === 0) return true
  const settled = overlappingPairs(rects)
  const axis = dimension === 'w' ? 'x' : 'y'
  const shift = (cardId: string, distance: number): void => {
    const before = rects.get(cardId) as CanvasRect
    rects.set(cardId, { ...before, [axis]: before[axis] + distance })
  }

  rects.set(id, { ...start, [dimension]: start[dimension] + delta })
  for (const follower of followers) shift(follower, delta)
  if (delta < 0) return true

  // Everything moves one way and lands clear of what pushed it, so this settles;
  // the budget only guards against a stored layout that never could.
  let budget = rects.size * rects.size * 4
  const queue = [id, ...followers]
  while (queue.length > 0) {
    if (budget-- <= 0) return false
    const pusherId = queue.shift() as string
    for (const [otherId, other] of rects) {
      const pusher = rects.get(pusherId) as CanvasRect
      if (otherId === pusherId || !counts(otherId) || !rectsOverlap(pusher, other)) continue
      if (settled.has(pairKey(pusherId, otherId))) continue
      if (otherId === id) return false
      const distance = pusher[axis] + pusher[dimension] - other[axis]
      const carried = [otherId, ...edgeFollowers(rects, otherId, dimension)].filter(
        (cardId) => cardId !== id
      )
      for (const cardId of carried) shift(cardId, distance)
      queue.push(...carried)
    }
  }
  return true
}

/** The moves that put `cards` where `rects` says. */
function updatesFromRects(cards: CanvasCard[], rects: CardRects, id: string): CanvasMoveUpdate[] {
  return cards.flatMap((card): CanvasMoveUpdate[] => {
    const rect = rects.get(card.id) as CanvasRect
    return card.id === id || rect.x !== card.rect.x || rect.y !== card.rect.y
      ? [{ id: card.id, rect }]
      : []
  })
}

/** The cards a resize of `id` carries along, whose edges it should therefore not snap to. */
export function resizeFollowerIds(
  cards: CanvasCard[],
  id: string,
  corner: { x: 1 | -1; y: 1 | -1 } = { x: 1, y: 1 }
): Set<string> {
  const rects = rectsById(cards)
  if (!rects.has(id)) return new Set()
  // A left or top edge's followers are a mirrored right or bottom edge's.
  const along = (dimension: CardDimension, sign: 1 | -1): Set<string> =>
    edgeFollowers(sign < 0 ? mirroredRects(rects, dimension) : rects, id, dimension)
  return new Set([...along('w', corner.x), ...along('h', corner.y)])
}

/**
 * Which edges a resize moves: always the right and bottom (`far`), as a corner drag does,
 * or on each axis the side with nothing joined to it (`free`), so what is joined to the card
 * stays where it is. When both sides are joined, the side joined to the card's parent stays
 * and the other moves (T56); the right or bottom when neither or both hold the parent, or
 * when both sides are free. `centre` moves both sides of each axis evenly, so the card keeps
 * its centre: the first fit of a card put down centred on the pointer with nothing joined (#151).
 */
export type ResizeFrom = 'far' | 'free' | 'centre'

/** The card a card continues or expands: what a `free` resize keeps it against. */
function parentCardId(cards: CanvasCard[], id: string): string | undefined {
  const card = cardById(cards, id)
  if (card?.kind === 'message') return card.parentId
  if (card?.kind === 'expansion') return card.hostId
  return undefined
}

/**
 * Whether a `free` resize moves the left or top edge: nothing joins there and something does
 * beyond, or both are joined and only the far side holds the parent.
 */
function resizesFromNear(
  rects: CardRects,
  id: string,
  dimension: CardDimension,
  parentId?: string
): boolean {
  const rect = rects.get(id) as CanvasRect
  const [near, far]: CanvasSide[] = dimension === 'w' ? ['left', 'right'] : ['top', 'bottom']
  let nearJoined = false
  let farJoined = false
  let nearParent = false
  let farParent = false
  for (const [otherId, other] of rects) {
    if (otherId === id) continue
    const side = sharedSide(rect, other)
    if (side === near) {
      nearJoined = true
      if (otherId === parentId) nearParent = true
    } else if (side === far) {
      farJoined = true
      if (otherId === parentId) farParent = true
    }
  }
  if (nearJoined && farJoined) return farParent && !nearParent
  return farJoined && !nearJoined
}

/**
 * The rectangles mirrored along a dimension, so the left or top edge becomes the right or
 * bottom one. Everything a resize reads (shared sides, overlaps, order) mirrors with them.
 */
function mirroredRects(rects: CardRects, dimension: CardDimension): CardRects {
  const axis = dimension === 'w' ? 'x' : 'y'
  return new Map(
    [...rects].map(([id, rect]): [string, CanvasRect] => [
      id,
      { ...rect, [axis]: -(rect[axis] + rect[dimension]) }
    ])
  )
}

/** `resizeAlong` from whichever edge `from` picks, writing the result back into `rects`. */
function resizeAlongFrom(
  rects: CardRects,
  id: string,
  dimension: CardDimension,
  length: number,
  reach: ResizeReach,
  from: ResizeFrom,
  parentId?: string
): boolean {
  if (from === 'centre') {
    // Half the change at the left or top edge, the rest at the right or bottom one.
    const start = (rects.get(id) as CanvasRect)[dimension]
    const half = start + Math.round((length - start) / 2)
    return (
      resizeAlongNear(rects, id, dimension, half, reach) &&
      resizeAlong(rects, id, dimension, length, reach)
    )
  }
  if (from === 'far' || !resizesFromNear(rects, id, dimension, parentId)) {
    return resizeAlong(rects, id, dimension, length, reach)
  }
  return resizeAlongNear(rects, id, dimension, length, reach)
}

/** `resizeAlong` moving the left or top edge instead, writing the result back into `rects`. */
function resizeAlongNear(
  rects: CardRects,
  id: string,
  dimension: CardDimension,
  length: number,
  reach: ResizeReach
): boolean {
  const before = mirroredRects(rects, dimension)
  const mirrored = new Map(before)
  if (!resizeAlong(mirrored, id, dimension, length, reach)) return false
  // Unmoved cards keep their own rectangles, so mirroring twice adds no rounding to them.
  const back = mirroredRects(mirrored, dimension)
  for (const [cardId, rect] of mirrored) {
    if (rect !== before.get(cardId)) rects.set(cardId, back.get(cardId) as CanvasRect)
  }
  return true
}

/**
 * Which way each axis of a card grows when resized from its free sides: -1 where the left or
 * top edge moves, 1 for the right or bottom. Its resize handle sits on that corner.
 */
export function resizeCorner(cards: CanvasCard[], id: string): { x: 1 | -1; y: 1 | -1 } {
  const rects = rectsById(cards)
  if (!rects.has(id)) return { x: 1, y: 1 }
  const parentId = parentCardId(cards, id)
  return {
    x: resizesFromNear(rects, id, 'w', parentId) ? -1 : 1,
    y: resizesFromNear(rects, id, 'h', parentId) ? -1 : 1
  }
}

function resizeMoves(
  cards: CanvasCard[],
  id: string,
  size: { w: number; h: number },
  reach: ResizeReach,
  from: ResizeFrom
): CanvasMoveUpdate[] | null {
  const card = cardById(cards, id)
  if (!card) return null
  const rects = rectsById(cards)
  const parentId = parentCardId(cards, id)
  const settled =
    resizeAlongFrom(rects, id, 'w', size.w, reach, from, parentId) &&
    resizeAlongFrom(rects, id, 'h', size.h, reach, from, parentId)
  return settled ? updatesFromRects(cards, rects, id) : null
}

/**
 * The moves for a resize the user asked for: from a card's bottom-right corner, as a drag
 * of that corner does, or from its free sides (`from: 'free'`), as the resize keys do. Cards
 * joined to it follow or are pushed aside, and it may end up over anything else.
 */
export function resizeCard(
  cards: CanvasCard[],
  id: string,
  size: { w: number; h: number },
  from: ResizeFrom = 'far'
): CanvasMoveUpdate[] {
  return resizeMoves(cards, id, size, 'joined', from) ?? []
}

/**
 * The moves for a change of size nobody aimed, such as an answer fitting its card, which
 * must not hide a neighbour: as close to `size` as adjacent cards allow, or null when
 * what it pushes cannot get out of the way.
 */
export function resizeCardKeepingClear(
  cards: CanvasCard[],
  id: string,
  size: { w: number; h: number },
  from: ResizeFrom = 'far'
): CanvasMoveUpdate[] | null {
  return resizeMoves(cards, id, size, 'everything', from)
}

/* ---- Stacking: which card is on top where they overlap ---- */

/** The cards, lowest first: those in `stack`, then the rest in the order they were made. */
function stackedCards(cards: CanvasCard[], stack: readonly string[]): CanvasCard[] {
  const named = new Set(stack)
  return [
    ...stack.flatMap((id) => cards.filter((card) => card.id === id)),
    ...cards.filter((card) => !named.has(card.id))
  ]
}

/** Each card's height in the pile. */
export function cardStackRanks(cards: CanvasCard[], stack: readonly string[]): Map<string, number> {
  return new Map(stackedCards(cards, stack).map((card, rank) => [card.id, rank]))
}

/**
 * Whether a card higher in the pile than `id` lies over `point`, a point on that card.
 * A card that only touches the point with its edge does not cover it.
 */
export function isCoveredAt(
  cards: CanvasCard[],
  ranks: ReadonlyMap<string, number>,
  id: string,
  point: CanvasPoint
): boolean {
  const level = ranks.get(id) ?? -1
  return cards.some(
    (other) =>
      other.id !== id &&
      (ranks.get(other.id) ?? -1) > level &&
      point.x - other.rect.x > SIDE_EPSILON &&
      other.rect.x + other.rect.w - point.x > SIDE_EPSILON &&
      point.y - other.rect.y > SIDE_EPSILON &&
      other.rect.y + other.rect.h - point.y > SIDE_EPSILON
  )
}

/**
 * The stack with `ids` on top, keeping their order among themselves.
 * The same array comes back when nothing covers them, so a click changes nothing to save.
 */
export function raisedStack(cards: CanvasCard[], stack: string[], ids: Iterable<string>): string[] {
  const raised = new Set(ids)
  const order = stackedCards(cards, stack)
  const covered = order.some(
    (card, index) =>
      raised.has(card.id) &&
      order
        .slice(index + 1)
        .some((above) => !raised.has(above.id) && rectsOverlap(card.rect, above.rect))
  )
  if (!covered) return stack
  const inOrder = order.map((card) => card.id)
  return [...inOrder.filter((id) => !raised.has(id)), ...inOrder.filter((id) => raised.has(id))]
}

/* ---- Collapsing a card to its title ---- */

/** The smallest a card may be resized to. */
export function minCardSize(card: CanvasCard): { w: number; h: number } {
  if (card.kind === 'message') return MIN_MESSAGE_SIZE
  return card.kind === 'note' ? MIN_NOTE_SIZE : MIN_EXPANSION_SIZE
}

/**
 * The size of the message a `+` adds against a card of size `parent` on `side`: the parent's
 * width, which a branch inherits (T87), and on the right the parent's height too, so the two
 * line up; below, the usual message height, which its answer then fits.
 */
export function successorSize(
  parent: { w: number; h: number },
  side: CanvasSide
): { w: number; h: number } {
  return side === 'left' || side === 'right'
    ? { w: parent.w, h: parent.h }
    : { w: parent.w, h: DEFAULT_MESSAGE_SIZE.h }
}

/* ---- Width presets (T87) ---- */

/**
 * The widths a card may have, widest first (*Convenient Interaction of Canvas*: "The largest width
 * is similar to what AI chats and document viewers have and is the initial one … There are also
 * three other presets that are usually for expansions"). The full width is a message's and 480 an
 * expansion's (T98).
 */
export const CARD_WIDTHS = [DEFAULT_MESSAGE_SIZE.w, 560, 480, 400] as const

/** The narrowest preset before T98; a card stored at it opens at the narrowest of today. */
const DROPPED_CARD_WIDTH = 320

/** The preset nearest `w`, the wider one on a tie. */
export function nearestCardWidth(w: number): number {
  return CARD_WIDTHS.reduce((best, preset) =>
    Math.abs(preset - w) < Math.abs(best - w) ? preset : best
  )
}

/**
 * The next preset from `w` toward `direction`: the nearest wider or narrower one, so a card drawn
 * between presets lands on one; `w` itself past either end.
 */
export function steppedCardWidth(w: number, direction: 'wider' | 'narrower'): number {
  const next =
    direction === 'wider'
      ? [...CARD_WIDTHS].reverse().find((preset) => preset > w)
      : CARD_WIDTHS.find((preset) => preset < w)
  return next ?? w
}

/**
 * The length a new card of width `w` asks for unless the user picks another (T87, T86): the
 * full width none, so the model chooses; 560 detailed; 480 standard; 400 brief. Shorter cards are
 * narrower.
 */
export function defaultAnswerLengthForWidth(w: number): AnswerLength | undefined {
  const preset = nearestCardWidth(w)
  if (preset > 560) return undefined
  return preset === 560 ? 'detailed' : preset === 480 ? 'standard' : 'brief'
}

/**
 * The width that carries `length` (T87, the other way round from `defaultAnswerLengthForWidth`):
 * brief 400, standard 480, detailed 560, and none, which lets the model choose, the full width.
 * A new card's two are one choice on the linear board (*Convenient Interaction of Canvas*: "users
 * only need to decide the length preset among the four, and the width will automatically match"),
 * and a card the model sizes by its length matches it too (T123).
 */
export function cardWidthForAnswerLength(length: AnswerLength | undefined): number {
  return CARD_WIDTHS[CARD_WIDTHS.length - 1 - ANSWER_LENGTH_STEPS.indexOf(length)]
}

/** The size a card has when open, whether or not it is collapsed now. */
export function openCardSize(card: CanvasCard): { w: number; h: number } {
  const collapsedFrom = card.kind === 'note' ? undefined : card.collapsedFrom
  return { w: card.rect.w, h: collapsedFrom ?? card.rect.h }
}

/**
 * Collapses or reopens a card through `resizeCard`, so what is joined below follows.
 * The same list comes back when nothing changes: a note cannot collapse, and a card
 * cannot reopen when what it would push cannot get out of the way.
 */
export function setCardCollapsed(
  cards: CanvasCard[],
  id: string,
  collapsed: boolean
): CanvasCard[] {
  const card = cardById(cards, id)
  if (!card || card.kind === 'note') return cards
  if ((card.collapsedFrom !== undefined) === collapsed) return cards
  const height = collapsed ? COLLAPSED_CARD_HEIGHT : openCardSize(card).h
  const updates = resizeCardKeepingClear(cards, id, { w: card.rect.w, h: height })
  if (!updates) return cards
  const rects = new Map(updates.map((update) => [update.id, update.rect]))
  return cards.map((item) => {
    const rect = rects.get(item.id) ?? item.rect
    if (item.id !== id || item.kind === 'note') return { ...item, rect }
    return collapsed
      ? { ...item, rect, collapsedFrom: item.rect.h }
      : { ...withoutField(item, 'collapsedFrom'), rect }
  })
}

/* ---- Fitting a card to its answer ---- */

/**
 * The size that shows a card's whole answer: its width as it is, and the height `measure(width)`
 * says the card needs at that width, shorter or taller (never under the card's minimum); null
 * when it cannot tell. The width is never chosen for the user (T85, *Convenient Interaction of
 * Canvas*: "The width are not automatic and only manually set"), so a long answer makes a tall
 * card rather than a wider one.
 */
export function fittedCardSize(
  card: CanvasCard,
  measure: (width: number) => number | null
): { w: number; h: number } | null {
  if (card.kind === 'note' || card.kind === 'page') return null
  const needed = measure(card.rect.w)
  if (needed === null) return null
  return { w: card.rect.w, h: Math.max(Math.ceil(needed), minCardSize(card).h) }
}

/**
 * The moves that size an answer's card to show it whole (`fittedCardSize`), while it streams and
 * once it is finished, through
 * `resizeCardKeepingClear` from its free sides, so what is joined stays and nothing is hidden.
 * An empty result means its size stays, and the body scrolls.
 */
export function fitCardToAnswer(
  cards: CanvasCard[],
  id: string,
  measure: (width: number) => number | null
): CanvasMoveUpdate[] {
  const card = cardById(cards, id)
  // A collapsed card has no body to fit; it fits once it is opened and answered again.
  if (!card || card.kind === 'note' || card.collapsedFrom !== undefined) return []
  const size = fittedCardSize(card, measure)
  if (!size || (size.w === card.rect.w && size.h === card.rect.h)) return []
  const joined = cards.some(
    (other) => other.id !== id && sharedSide(card.rect, other.rect) !== undefined
  )
  const from = card.kind === 'message' && card.centred && !joined ? 'centre' : 'free'
  const updates = resizeCardKeepingClear(cards, id, size, from) ?? []
  const own = updates.find((update) => update.id === id)?.rect
  return own && (own.w !== card.rect.w || own.h !== card.rect.h) ? updates : []
}

/**
 * Fits a card that is collapsed on the free canvas and read on the linear one, which shows it
 * whole at the height it returns to (`openCardSize`): that height is fitted, and it stays
 * collapsed where it was. The same list comes back when nothing changes.
 */
export function fitCollapsedCard(
  cards: CanvasCard[],
  id: string,
  measure: (width: number) => number | null
): CanvasCard[] {
  const card = cardById(cards, id)
  if (!card || card.kind === 'note' || card.collapsedFrom === undefined) return cards
  const size = fittedCardSize(card, measure)
  if (!size || size.h === card.collapsedFrom) return cards
  return cards.map((item) => (item === card ? { ...card, collapsedFrom: size.h } : item))
}

/** `unfixed` less the dimensions a resize from `before` to `after` changed; undefined when none is left. */
export function unfixedAfterResize(
  unfixed: CanvasAxes | undefined,
  before: { w: number; h: number },
  after: { w: number; h: number }
): CanvasAxes | undefined {
  const axes: CanvasAxes = {
    ...(unfixed?.w && after.w === before.w ? { w: true as const } : {}),
    ...(unfixed?.h && after.h === before.h ? { h: true as const } : {})
  }
  return axes.w || axes.h ? axes : undefined
}

/**
 * The least change of height that asks for another length: well under a line of text. A corner
 * dragged sideways always strays a pixel or two, which is no wish for an answer as short as this one.
 */
const GIVEN_HEIGHT_CHANGE = 8

/**
 * Applies moves the user made. A card whose size they changed keeps that size on the
 * dimensions they changed, so its answer will not size them again; a height they gave it is the
 * one its next answer is asked for (`drawnHeight`).
 */
export function withUserMoves(cards: CanvasCard[], updates: CanvasMoveUpdate[]): CanvasCard[] {
  const rects = new Map(updates.map((update) => [update.id, update.rect]))
  return cards.map((card) => {
    const rect = rects.get(card.id)
    if (!rect) return card
    if (card.kind === 'note' || card.kind === 'page') return { ...card, rect }
    const given = Math.abs(rect.h - card.rect.h) >= GIVEN_HEIGHT_CHANGE
    const moved = { ...card, rect, ...(given ? { drawnHeight: rect.h } : {}) }
    if (!card.unfixed) return moved
    const unfixed = unfixedAfterResize(card.unfixed, card.rect, rect)
    return unfixed ? { ...moved, unfixed } : withoutField(moved, 'unfixed')
  })
}

/** The card with its width fixed, as it is once its answer has sized it; its height still follows the next answer. */
export function withSizeFixed(card: CanvasCard): CanvasCard {
  const placed = card.kind === 'message' && card.centred ? withoutField(card, 'centred') : card
  if (placed.kind === 'note' || placed.kind === 'page' || !placed.unfixed) return placed
  return withoutField(placed, 'unfixed')
}

/* ---- Session history ---- */

/** The question an expansion asked: about a page itself, or about an answer. */
function expansionQuestion(node: ExpansionNode, aboutPage: boolean): string {
  if (!aboutPage) return buildExpandAncestorQuestion(node.originalText, node.prompt)
  return node.prompt
    ? buildExpandPromptedInstruction(node.originalText, node.prompt)
    : buildExpandUserInstruction(node.originalText)
}

function expansionHistory(turns: Turn[], card: CanvasExpansionCard): Turn[] {
  const turn = turns.find((item) => item.id === card.turnId)
  const path = turn ? expansionPath(turn.expansions, card.expansionId) : null
  if (!turn || !path) return []
  // A page turn is the user's: the first term in it was selected from the page.
  const onPage = turn.role === 'user'
  return path.flatMap((node, index): Turn[] => [
    {
      id: -node.id,
      role: 'user',
      content: expansionQuestion(node, onPage && index === 0),
      expansions: []
    },
    { id: -node.id, role: 'assistant', content: node.answer, expansions: [] }
  ])
}

/** The card whose text a turn is: the answer of a message, or a page. */
export function turnOwnerCard(
  cards: CanvasCard[],
  turnId: number
): CanvasMessageCard | CanvasPageCard | undefined {
  return cards.find(
    (other): other is CanvasMessageCard | CanvasPageCard =>
      (other.kind === 'message' || other.kind === 'page') && other.turnId === turnId
  )
}

/**
 * The cards whose conversation a card follows, itself first: the same walk as
 * `turnsThroughCard`, as cards. A note has no conversation but still receives nothing else.
 */
export function sessionCardIds(cards: CanvasCard[], id: string | undefined): string[] {
  const path: string[] = []
  let card = cardById(cards, id)
  while (card && !path.includes(card.id)) {
    path.push(card.id)
    if (card.kind === 'page') break
    // A note in a thread holds no turns, but what follows it still follows its card (T89).
    if (card.kind === 'note') {
      card = cardById(cards, card.parentId)
      continue
    }
    card =
      card.kind === 'message' ? cardById(cards, card.parentId) : turnOwnerCard(cards, card.turnId)
  }
  return path
}

/** What one card adds to the conversation: its own turns, or the question and answer of a term. */
function ownTurns(card: CanvasCard, turns: Turn[]): Turn[] {
  if (card.kind === 'note') return []
  if (card.kind === 'page') {
    const turn = turns.find((item) => item.id === card.turnId)
    if (!turn) return []
    const page = { title: card.title, url: card.url }
    return [{ ...turn, content: buildPageCanvasContextMessage(turn.content, page), expansions: [] }]
  }
  if (card.kind === 'message') {
    return turns.filter((turn) => turn.id === card.userTurnId || turn.id === card.turnId)
  }
  return expansionHistory(turns, card)
}

/**
 * The linear conversation leading up to and including a card. Session history
 * follows `parentId`, so a canvas can branch without its branches seeing each other.
 */
export function turnsThroughCard(cards: CanvasCard[], turns: Turn[], id: string): Turn[] {
  return sessionCardIds(cards, id)
    .reverse()
    .flatMap((cardId) => {
      const card = cardById(cards, cardId)
      return card ? ownTurns(card, turns) : []
    })
}

/* ---- Links ---- */

/** A curve leaving and arriving squarely, heading `direction` (+1 or -1) along its axis. */
function squareCurve(
  from: CanvasPoint,
  to: CanvasPoint,
  horizontal: boolean,
  direction: number,
  reach: number
): string {
  const step = direction * reach
  const c1 = horizontal ? { x: from.x + step, y: from.y } : { x: from.x, y: from.y + step }
  const c2 = horizontal ? { x: to.x - step, y: to.y } : { x: to.x, y: to.y - step }
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`
}

/** A curve from a term to the facing side of its expansion, and the point where it arrives. */
export function termLinkGeometry(
  from: CanvasPoint,
  to: CanvasRect
): { d: string; end: CanvasPoint } {
  const centerX = to.x + to.w / 2
  const centerY = to.y + to.h / 2
  const horizontal = Math.abs(from.x - centerX) / to.w >= Math.abs(from.y - centerY) / to.h
  const end = horizontal
    ? { x: from.x < centerX ? to.x : to.x + to.w, y: centerY }
    : { x: centerX, y: from.y < centerY ? to.y : to.y + to.h }
  const direction = Math.sign(horizontal ? end.x - from.x : end.y - from.y)
  const reach = Math.max(Math.hypot(end.x - from.x, end.y - from.y) * 0.4, 24)
  return { d: squareCurve(from, end, horizontal, direction, reach), end }
}

/** A curve from a term to the facing side of its expansion, leaving and arriving squarely. */
export function linkPath(from: CanvasPoint, to: CanvasRect): string {
  return termLinkGeometry(from, to).d
}

/**
 * How a card follows the one before it in its session, always shown one way: `seam` is
 * the boundary they share, and `link` a curve across whatever separates them. `side` is
 * the way the session travels, from the earlier card to `id`.
 */
export type CanvasContinuation =
  | { kind: 'seam'; id: string; start: CanvasPoint; end: CanvasPoint; side: CanvasSide }
  | {
      kind: 'link'
      id: string
      start: CanvasPoint
      end: CanvasPoint
      side: CanvasSide
      d: string
    }

function seamBetween(
  id: string,
  a: CanvasRect,
  b: CanvasRect,
  side: CanvasSide
): CanvasContinuation {
  if (side === 'left' || side === 'right') {
    const x = side === 'right' ? a.x + a.w : a.x
    return {
      kind: 'seam',
      id,
      side,
      start: { x, y: Math.max(a.y, b.y) + SEAM_CORNER },
      end: { x, y: Math.min(a.y + a.h, b.y + b.h) - SEAM_CORNER }
    }
  }
  const y = side === 'bottom' ? a.y + a.h : a.y
  return {
    kind: 'seam',
    id,
    side,
    start: { x: Math.max(a.x, b.x) + SEAM_CORNER, y },
    end: { x: Math.min(a.x + a.w, b.x + b.w) - SEAM_CORNER, y }
  }
}

/**
 * A curve between the facing sides of two cards. Two cards meeting at a corner have no
 * gap to cross, so the curve always bows out rather than lying along their boundary.
 */
function linkBetween(id: string, a: CanvasRect, b: CanvasRect): CanvasContinuation {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2)
  const dy = b.y + b.h / 2 - (a.y + a.h / 2)
  const horizontal = Math.abs(dx) - (a.w + b.w) / 2 >= Math.abs(dy) - (a.h + b.h) / 2
  if (horizontal) {
    const start = { x: dx >= 0 ? a.x + a.w : a.x, y: a.y + a.h / 2 }
    const end = { x: dx >= 0 ? b.x : b.x + b.w, y: b.y + b.h / 2 }
    const reach = Math.max(Math.abs(end.x - start.x) / 2, MIN_LINK_REACH)
    const d = squareCurve(start, end, true, dx >= 0 ? 1 : -1, reach)
    return { kind: 'link', id, side: dx >= 0 ? 'right' : 'left', start, end, d }
  }
  const start = { x: a.x + a.w / 2, y: dy >= 0 ? a.y + a.h : a.y }
  const end = { x: b.x + b.w / 2, y: dy >= 0 ? b.y : b.y + b.h }
  const reach = Math.max(Math.abs(end.y - start.y) / 2, MIN_LINK_REACH)
  const d = squareCurve(start, end, false, dy >= 0 ? 1 : -1, reach)
  return { kind: 'link', id, side: dy >= 0 ? 'bottom' : 'top', start, end, d }
}

/** One entry per message that continues another card. */
export function canvasContinuations(cards: CanvasCard[]): CanvasContinuation[] {
  return cards.flatMap((card) => {
    if (card.kind === 'expansion') {
      // Apart from its host, an expansion's line runs to its term instead.
      const host = cardById(cards, card.hostId)
      const side = host && sharedSide(host.rect, card.rect)
      return host && side ? [seamBetween(card.id, host.rect, card.rect, side)] : []
    }
    if (card.kind !== 'message') return []
    const parent = cardById(cards, card.parentId)
    if (!parent) return []
    const side = sharedSide(parent.rect, card.rect)
    return [
      side
        ? seamBetween(card.id, parent.rect, card.rect, side)
        : linkBetween(card.id, parent.rect, card.rect)
    ]
  })
}

/**
 * The lines from cards asked about. The card a message continues already has its mark
 * from `canvasContinuations`, so it gets no second line.
 */
export function askedAboutRelations(cards: CanvasCard[]): Array<{ from: string; to: string }> {
  const ids = new Set(cards.map((card) => card.id))
  return cards.flatMap((card) => {
    if (card.kind !== 'message') return []
    const froms = new Set((card.sources ?? []).filter((id) => ids.has(id) && id !== card.parentId))
    return [...froms].map((from) => ({ from, to: card.id }))
  })
}

export interface ConnectorGeometry {
  d: string
  /** Where it leaves the first rectangle and reaches the second. */
  start: CanvasPoint
  end: CanvasPoint
  /** The curve's middle, where its label sits. */
  mid: CanvasPoint
}

/** A curve between the facing sides of two rectangles, leaving and arriving squarely. */
export function connectorGeometry(from: CanvasRect, to: CanvasRect): ConnectorGeometry {
  const a = rectCenter(from)
  const b = rectCenter(to)
  const dx = b.x - a.x
  const dy = b.y - a.y
  const horizontal = Math.abs(dx) / (from.w + to.w) >= Math.abs(dy) / (from.h + to.h)
  const start = horizontal
    ? { x: dx >= 0 ? from.x + from.w : from.x, y: a.y }
    : { x: a.x, y: dy >= 0 ? from.y + from.h : from.y }
  const end = horizontal
    ? { x: dx >= 0 ? to.x : to.x + to.w, y: b.y }
    : { x: b.x, y: dy >= 0 ? to.y : to.y + to.h }
  const reach = Math.max(Math.hypot(end.x - start.x, end.y - start.y) * 0.4, 24)
  const c1 = horizontal
    ? { x: start.x + Math.sign(dx || 1) * reach, y: start.y }
    : { x: start.x, y: start.y + Math.sign(dy || 1) * reach }
  const c2 = horizontal
    ? { x: end.x - Math.sign(dx || 1) * reach, y: end.y }
    : { x: end.x, y: end.y - Math.sign(dy || 1) * reach }
  return {
    d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    start,
    end,
    mid: {
      x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
      y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8
    }
  }
}

/* ---- Viewport ---- */

export function screenToWorld(viewport: CanvasViewport, point: CanvasPoint): CanvasPoint {
  return { x: (point.x - viewport.x) / viewport.zoom, y: (point.y - viewport.y) / viewport.zoom }
}

/** Zooms while keeping the world point under `anchor` where it is on screen. */
export function zoomAt(
  viewport: CanvasViewport,
  anchor: CanvasPoint,
  zoom: number
): CanvasViewport {
  const next = Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM)
  const world = screenToWorld(viewport, anchor)
  return { x: anchor.x - world.x * next, y: anchor.y - world.y * next, zoom: next }
}

/*
 * Chromium reports a pinch as Ctrl+wheel with deltaY = 100 * ln(scale), so this rate
 * follows the fingers. A mouse notch reports far more, so the clamp holds it to one step.
 */
const WHEEL_ZOOM_RATE = 0.01
const MAX_WHEEL_ZOOM_DELTA = 25

/** What one Ctrl+wheel event or pinch update multiplies the zoom by. */
export function wheelZoomFactor(deltaY: number): number {
  const delta = Math.min(Math.max(deltaY, -MAX_WHEEL_ZOOM_DELTA), MAX_WHEEL_ZOOM_DELTA)
  return Math.exp(-delta * WHEEL_ZOOM_RATE)
}

const VIEWPORT_CHASE_MS = 55
const SETTLED_PX = 0.25
const SETTLED_ZOOM = 0.0005

/**
 * One frame of easing towards `target`, returning `target` itself on arrival. All three
 * values take the same fraction, which keeps fixed whatever point both ends agree on, so
 * the world under the pointer stays under the pointer throughout a zoom.
 */
export function chaseViewport(
  current: CanvasViewport,
  target: CanvasViewport,
  elapsedMs: number
): CanvasViewport {
  const t = 1 - Math.exp(-elapsedMs / VIEWPORT_CHASE_MS)
  const next = {
    x: current.x + (target.x - current.x) * t,
    y: current.y + (target.y - current.y) * t,
    zoom: current.zoom + (target.zoom - current.zoom) * t
  }
  const settled =
    Math.abs(target.x - next.x) < SETTLED_PX &&
    Math.abs(target.y - next.y) < SETTLED_PX &&
    Math.abs(target.zoom - next.zoom) < SETTLED_ZOOM
  return settled ? target : next
}

/** The widest of a wrapped inline element's line boxes; the earliest wins a tie. */
export function longestLine<T extends { width: number; height: number }>(
  lines: readonly T[]
): T | undefined {
  const visible = lines.filter((line) => line.width > 0 && line.height > 0)
  return visible.reduce<T | undefined>(
    (best, line) => (best === undefined || line.width > best.width ? line : best),
    undefined
  )
}

const GRID_SPACING = 28
const MIN_GRID_SCREEN_SPACING = 16

/** Dot spacing on screen; it doubles rather than let the dots crowd when zoomed out. */
export function gridSpacing(zoom: number): number {
  let spacing = GRID_SPACING * zoom
  while (spacing < MIN_GRID_SCREEN_SPACING) spacing *= 2
  return spacing
}

/**
 * How far one press of a resize key changes a card, in world pixels: two spaces between the
 * dots as they show at this zoom, so a step looks the same on screen however far out.
 */
export function resizeKeyStep(zoom: number): number {
  return (2 * gridSpacing(zoom)) / zoom
}

const FIT_MARGIN = 64

/** The viewport showing every rectangle, never zoomed in past 100%. */
export function fitViewport(
  rects: CanvasRect[],
  size: { width: number; height: number }
): CanvasViewport {
  if (rects.length === 0) return DEFAULT_VIEWPORT
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.w))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h))
  const zoom = Math.max(
    Math.min(
      (size.width - FIT_MARGIN * 2) / Math.max(right - left, 1),
      (size.height - FIT_MARGIN * 2) / Math.max(bottom - top, 1),
      1
    ),
    MIN_ZOOM
  )
  return {
    x: (size.width - (right - left) * zoom) / 2 - left * zoom,
    y: (size.height - (bottom - top) * zoom) / 2 - top * zoom,
    zoom
  }
}

/** The smallest pan that brings a rectangle on screen; the same viewport when it already is. */
export function revealRect(
  viewport: CanvasViewport,
  rect: CanvasRect,
  size: { width: number; height: number }
): CanvasViewport {
  const axis = (offset: number, start: number, length: number, available: number): number => {
    const low = start * viewport.zoom + offset
    const high = low + length * viewport.zoom
    if (low >= FIT_MARGIN && high <= available - FIT_MARGIN) return offset
    if (high - low > available - FIT_MARGIN * 2 || low < FIT_MARGIN) {
      return offset + FIT_MARGIN - low
    }
    return offset + available - FIT_MARGIN - high
  }
  return {
    ...viewport,
    x: axis(viewport.x, rect.x, rect.w, size.width),
    y: axis(viewport.y, rect.y, rect.h, size.height)
  }
}

/** The part of the plane currently on screen. */
export function visibleWorldRect(
  viewport: CanvasViewport,
  size: { width: number; height: number }
): CanvasRect {
  const topLeft = screenToWorld(viewport, { x: 0, y: 0 })
  return { ...topLeft, w: size.width / viewport.zoom, h: size.height / viewport.zoom }
}

/** Whether a rectangle fits on screen at `zoom`, inside the margin `revealRect` keeps. */
export function fitsOnScreen(
  rect: CanvasRect,
  zoom: number,
  size: { width: number; height: number }
): boolean {
  return (
    rect.w * zoom <= size.width - FIT_MARGIN * 2 && rect.h * zoom <= size.height - FIT_MARGIN * 2
  )
}

/* ---- Load boundary ---- */

function isRect(value: unknown): value is CanvasRect {
  if (typeof value !== 'object' || value === null) return false
  const { x, y, w, h } = value as Record<string, unknown>
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    (w as number) > 0 &&
    (h as number) > 0
  )
}

function isColor(value: unknown): value is CanvasColor {
  return CANVAS_COLORS.includes(value as CanvasColor)
}

function isCardSound(value: unknown, turns: Turn[]): value is CanvasCard {
  if (typeof value !== 'object' || value === null) return false
  const card = value as Partial<CanvasMessageCard> &
    Partial<CanvasExpansionCard> &
    Partial<CanvasNoteCard> &
    Partial<CanvasPageCard>
  if (typeof card.id !== 'string' || !isRect(card.rect)) return false
  const hasTurn = (id: unknown): boolean => turns.some((turn) => turn.id === id)
  if (card.kind === 'note') return typeof card.text === 'string'
  if (card.kind === 'message') return hasTurn(card.userTurnId) && hasTurn(card.turnId)
  if (card.kind === 'page') {
    return hasTurn(card.turnId) && typeof card.title === 'string' && typeof card.url === 'string'
  }
  return (
    card.kind === 'expansion' &&
    typeof card.hostId === 'string' &&
    typeof card.expansionId === 'number' &&
    findExpansionInTurns(turns, card.expansionId)?.turn.id === card.turnId
  )
}

function dropOrphans(cards: CanvasCard[]): CanvasCard[] {
  const ids = new Set(cards.map((card) => card.id))
  const kept = cards.filter((card) => card.kind !== 'expansion' || ids.has(card.hostId))
  return kept.length === cards.length ? cards : dropOrphans(kept)
}

/** The same card with its optional fields made sound; the same object when they already are. */
function soundCard(card: CanvasCard, ids: ReadonlySet<string>, free: boolean): CanvasCard {
  let next = card
  if (card.color !== undefined && !isColor(card.color)) next = withoutField(next, 'color')
  if ((next.kind === 'note' || next.kind === 'message') && next.order !== undefined) {
    if (!Number.isFinite(next.order)) next = withoutField(next, 'order')
  }
  if (next.kind === 'note') {
    const parentId: unknown = next.parentId
    return parentId !== undefined && (typeof parentId !== 'string' || !ids.has(parentId))
      ? withoutField(next, 'parentId')
      : next
  }
  if ((next.kind === 'expansion' || next.kind === 'message') && next.side !== undefined) {
    if (next.side !== 'left' && next.side !== 'right') next = withoutField(next, 'side')
  }
  const collapsedFrom = next.collapsedFrom
  if (collapsedFrom !== undefined && !(Number.isFinite(collapsedFrom) && collapsedFrom > 0)) {
    next = withoutField(next, 'collapsedFrom')
  }
  if (next.kind !== 'page' && next.drawnHeight !== undefined) {
    const height: unknown = next.drawnHeight
    if (!(typeof height === 'number' && Number.isFinite(height) && height > 0)) {
      next = withoutField(next, 'drawnHeight')
    }
  }
  if (next.kind !== 'page' && next.unfixed !== undefined) {
    const raw: unknown = next.unfixed
    const axes: CanvasAxes =
      raw !== null && typeof raw === 'object'
        ? {
            ...((raw as CanvasAxes).w === true ? { w: true as const } : {}),
            ...((raw as CanvasAxes).h === true ? { h: true as const } : {})
          }
        : {}
    next = axes.w || axes.h ? { ...next, unfixed: axes } : withoutField(next, 'unfixed')
  }
  if (!free && next.kind !== 'page' && next.rect.w === DROPPED_CARD_WIDTH) {
    next = { ...next, rect: { ...next.rect, w: CARD_WIDTHS[CARD_WIDTHS.length - 1] } }
  }
  // Older canvases marked an expansion drawn inside its host; that no longer means anything.
  if (next.kind === 'expansion' && 'inset' in next) {
    next = withoutField(next as CanvasExpansionCard & { inset?: unknown }, 'inset')
  }
  if (next.kind !== 'message') return next
  if (next.spawned !== undefined && next.spawned !== true) next = withoutField(next, 'spawned')
  if (next.visual !== undefined && (next.visual !== true || !next.spawned)) {
    next = withoutField(next, 'visual')
  }
  // Centring only matters to a first fit still to come.
  if (next.centred !== undefined && (next.centred !== true || next.unfixed === undefined)) {
    next = withoutField(next, 'centred')
  }
  if (next.relation !== undefined) {
    const relation = typeof next.relation === 'string' ? next.relation.trim() : ''
    if (relation === '') next = withoutField(next, 'relation')
    else if (relation !== next.relation) next = { ...next, relation }
  }
  // Answers once offered follow-up buttons (`suggestions`); the feature is gone, so is the field.
  if ('suggestions' in next) {
    next = withoutField(next as CanvasMessageCard & { suggestions?: unknown }, 'suggestions')
  }
  // The session it continued is gone; it stands on its own now.
  if (next.parentId !== undefined && !ids.has(next.parentId)) {
    next = withoutField(next, 'parentId')
  }
  const sources = next.sources
  if (sources === undefined) return next
  const known = Array.isArray(sources) ? sources.filter((id) => ids.has(id)) : []
  if (known.length === 0) return withoutField(next, 'sources')
  return known.length === sources.length ? next : { ...next, sources: known }
}

function soundFrames(raw: unknown): CanvasFrame[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value): CanvasFrame[] => {
    const frame = value as Partial<CanvasFrame> | null
    if (typeof frame?.id !== 'string' || !isRect(frame.rect)) return []
    return [
      {
        id: frame.id,
        rect: frame.rect,
        title: typeof frame.title === 'string' ? frame.title : '',
        ...(isColor(frame.color) ? { color: frame.color } : {})
      }
    ]
  })
}

/** A quoted passage is a selection, not a document. */
export const QUOTE_TEXT_LIMIT = 4000

function soundLinks(raw: unknown, ids: ReadonlySet<string>): CanvasLink[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value): CanvasLink[] => {
    const link = value as Partial<CanvasLink> | null
    if (typeof link?.id !== 'string' || typeof link.from !== 'string') return []
    if (typeof link.to !== 'string' || link.from === link.to) return []
    if (!ids.has(link.from) || !ids.has(link.to)) return []
    return [
      {
        id: link.id,
        from: link.from,
        to: link.to,
        ...(typeof link.label === 'string' && link.label !== '' ? { label: link.label } : {}),
        ...(link.context === 'card' || link.context === 'branch' ? { context: link.context } : {}),
        ...(typeof link.quote === 'string' && link.quote.trim() !== ''
          ? { quote: link.quote.slice(0, QUOTE_TEXT_LIMIT) }
          : {})
      }
    ]
  })
}

function soundStack(raw: unknown, ids: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw)].filter((id): id is string => ids.has(id as string))
}

function soundPlaces(raw: unknown, ids: ReadonlySet<string>): CanvasPlace[] {
  if (!Array.isArray(raw)) return []
  return firstOfEachId(
    raw.filter(
      (place): place is CanvasPlace =>
        ids.has((place as Partial<CanvasPlace> | null)?.id as string) &&
        isRect((place as CanvasPlace).rect)
    )
  )
}

function soundWebChat(raw: unknown, ids: ReadonlySet<string>): CanvasWebChat | undefined {
  const value = raw as Partial<CanvasWebChat> | null | undefined
  if (typeof value?.site !== 'string' || typeof value.url !== 'string') return undefined
  const exchanges = Array.isArray(value.exchanges) ? value.exchanges : []
  return {
    site: value.site,
    url: value.url,
    exchanges: exchanges.map((id) => (typeof id === 'string' && ids.has(id) ? id : null))
  }
}

/** The first card holding each id; every lookup by id would find only that one. */
function firstOfEachId<T extends { id: string }>(cards: T[]): T[] {
  const seen = new Set<string>()
  return cards.filter((card) => {
    if (seen.has(card.id)) return false
    seen.add(card.id)
    return true
  })
}

/** A stored layout is never trusted: a card that lost its turn or host is left out. */
export function normalizeCanvasLayout(raw: unknown, turns: Turn[]): CanvasLayout {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<CanvasLayout>
  const cards = dropOrphans(
    firstOfEachId(
      (Array.isArray(value.cards) ? value.cards : []).filter((card) => isCardSound(card, turns))
    )
  )
  const ids = new Set(cards.map((card) => card.id))
  const viewport = value.viewport
  const viewportOk =
    Number.isFinite(viewport?.x) && Number.isFinite(viewport?.y) && Number.isFinite(viewport?.zoom)
  const webChat = soundWebChat(value.webChat, ids)
  const places = value.board === 'free' ? [] : soundPlaces(value.places, ids)
  return {
    ...(value.board === 'free' ? { board: 'free' as const } : {}),
    cards: cards.map((card) => soundCard(card, ids, value.board === 'free')),
    frames: soundFrames(value.frames),
    links: soundLinks(value.links, ids),
    stack: soundStack(value.stack, ids),
    viewport: viewportOk
      ? {
          x: viewport!.x,
          y: viewport!.y,
          zoom: Math.min(Math.max(viewport!.zoom, MIN_ZOOM), MAX_ZOOM)
        }
      : DEFAULT_VIEWPORT,
    ...(places.length > 0 ? { places } : {}),
    ...(webChat ? { webChat } : {})
  }
}
