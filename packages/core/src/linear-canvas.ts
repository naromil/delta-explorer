/**
 * The linear canvas (T89, *Convenient Interaction of Canvas*): "the way of using DEX is similar to
 * a vertical flow, except that it is truly on a canvas". Where a card stands is worked out here
 * from the tree of cards and what the user is reading, never stored: the main thread runs down one
 * centred column, a fork's other branches stand beside the branch switched on as title bars, and
 * the expansions of each card in the thread stand beside it as title bars at the height of their
 * term. Only the thread and its direct children are laid out ("We will only actively maintain the
 * main thread cards and their direct children's positions"); a title can be opened in place, and
 * its own children then stay out. Stored rectangles keep only the width and the fitted height.
 *
 * Every expansion step on the way to the main card starts a new layer (T94, *focus* and *data
 * structure*): the expansion lies over its host, and the host's layer keeps the whole flow it had
 * while it was read, so going a layer deeper moves nothing behind; `behind` says how many layers
 * down a card is, for the board to dim it and take it out of reach. Each layer keeps its own
 * columns, so titles of one never push titles of another.
 * Pure: cards in, rectangles out.
 */
import type { CanvasCard, CanvasExpansionSide, CanvasRect } from './canvas'
import { COLLAPSED_CARD_HEIGHT, openCardSize } from './canvas'
import type { CanvasChildren } from './main-thread'
import type { TreeShape } from './board-preferences'
import { canvasChildren, forkOf, isSideCard, mainThread, upstreamOf } from './main-thread'

/** The id the composer's draft takes in a layout. */
export const LINEAR_DRAFT_ID = '__draft__'

/** Between the branch on the thread and the titles of the others, which follow the same card. */
export const BRANCH_GAP = 14
/** Between a card and its expansions: further out than branches, so the two read apart (T97). */
export const EXPANSION_GAP = 28
/** A title bar standing beside the thread. */
export const TITLE_WIDTH = 280
/** How far a title gives way so that a full-width card keeps its titles on screen (T98). */
export const MIN_TITLE_WIDTH = 160
/** How far a visual shown whole beside the thread gives way to stay on screen, as titles do. */
export const MIN_VISUAL_WIDTH = 320
export const TITLE_HEIGHT = COLLAPSED_CARD_HEIGHT
/** Between titles in one column. */
const TITLE_GAP = 8
/** Below the expanded term, where an expansion that is the main card begins, and its question. */
export const OVER_GAP = 6
/** Where an expansion lies over its host while its term has not been measured. */
const OVER_FALLBACK = 56

/** How a card takes part: in a thread, or beside one. */
export type LinearRole = 'main' | 'thread' | 'expansion' | 'branch' | 'visual'

export interface LinearItem {
  rect: CanvasRect
  /** The whole card, or its title bar alone. */
  face: 'full' | 'title'
  role: LinearRole
  /** How many cards hang from it that are not shown ("should have special appearance"). */
  hidden: number
  /** How many layers down it is from the main card's; absent on the main card's own layer. */
  behind?: number
  /** It lies over the card it expands, from the line under its term down. */
  over?: true
  /** Its corners at a join are square where the card it joins is at least as wide (T97). */
  square?: SquareEdges
}

export interface SquareEdges {
  top?: true
  bottom?: true
}

/** The branches of one fork, tied to the join between the card they follow and the one read on. */
export interface LinearFork {
  parentId: string
  /** A line along the join and down each stack, with a stub into every title. */
  path: string
  behind?: number
}

export interface LinearInput {
  cards: readonly CanvasCard[]
  mainId: string | null
  /** Per fork, the successor switched on; the newest otherwise. */
  choices: Readonly<Record<string, string>>
  /** Cards beside the thread the user opened in place; their own children are not shown. */
  opened: ReadonlySet<string>
  /** Cards of the thread whose titles the user folded, and visuals they folded to a title. */
  closed: ReadonlySet<string>
  /** Expansion cards whose answer is a visual (`visualExpansionIds`), shown as visuals are. */
  visuals?: ReadonlySet<string>
  /** Where each expansion card's term lies in its host, from the host's top. */
  anchors: ReadonlyMap<string, { top: number; bottom: number }>
  /** The composer, which stands in the thread after the card it continues. */
  draft?: { parentId?: string; w: number; h: number } | null
  /** How wide the view is; titles and visuals narrow to fit beside the widest card in it. Unset, they do not. */
  room?: number
}

export interface LinearLayout {
  items: Map<string, LinearItem>
  /** The thread from its start, as laid out (the draft included, as `LINEAR_DRAFT_ID`). */
  thread: string[]
  draft: CanvasRect | null
  draftSquare?: SquareEdges
  forks: LinearFork[]
}

/** The side of its host an expansion stands on: as chosen, else as it stood on the free canvas. */
export function expansionSide(card: CanvasCard, host: CanvasCard | undefined): CanvasExpansionSide {
  if ((card.kind === 'expansion' || card.kind === 'message') && card.side) return card.side
  if (!host) return 'right'
  const centre = card.rect.x + card.rect.w / 2
  return centre < host.rect.x + host.rect.w / 2 ? 'left' : 'right'
}

/** The thread to lay out, cut after the card the draft continues, with the draft after it. */
function threadWithDraft(
  cards: readonly CanvasCard[],
  children: CanvasChildren,
  input: LinearInput
): string[] {
  const { draft, choices } = input
  const main = input.mainId === null ? [] : mainThread(cards, input.mainId, choices, children)
  if (!draft) return main
  if (draft.parentId === undefined) return [LINEAR_DRAFT_ID]
  const through = main.includes(draft.parentId)
    ? main
    : mainThread(cards, draft.parentId, choices, children)
  const at = through.indexOf(draft.parentId)
  return at < 0 ? [LINEAR_DRAFT_ID] : [...through.slice(0, at + 1), LINEAR_DRAFT_ID]
}

/** One flow of cards: the main thread between two expansion steps, with what continued it. */
interface Layer {
  ids: string[]
  /** The card read on it: the main card, or the one the next layer's expansion came from. */
  read: string | null
}

/**
 * The thread cut at each expansion step, outermost first. A layer behind goes on past the card
 * the next one was expanded from, down the branch switched on there, as it did while it was read.
 */
function layersOf(
  thread: readonly string[],
  byId: ReadonlyMap<string, CanvasCard>,
  children: CanvasChildren,
  input: LinearInput
): Layer[] {
  const layers: Layer[] = []
  for (const [i, id] of thread.entries()) {
    const card = byId.get(id)
    const deeper = card && i > 0 && isSideCard(card) && upstreamOf(card) === thread[i - 1]
    const last = layers.at(-1)
    if (!last || deeper) layers.push({ ids: [id], read: input.mainId })
    else last.ids.push(id)
  }
  const taken = new Set(thread)
  for (const layer of layers.slice(0, -1)) {
    const host = layer.ids[layer.ids.length - 1]
    layer.read = host
    const through = mainThread(input.cards, host, input.choices, children)
    for (const id of through.slice(through.indexOf(host) + 1)) {
      if (taken.has(id)) break
      taken.add(id)
      layer.ids.push(id)
    }
  }
  return layers
}

/** Which corners are square where `upper` stands right on `lower`, both centred on the column. */
function joinEdges(upper: CanvasRect, lower: CanvasRect): { upper: boolean; lower: boolean } {
  return { upper: lower.w >= upper.w, lower: upper.w >= lower.w }
}

/** Something to stand beside the flow: where it would like to be, and how tall it is. */
interface Beside {
  id: string
  face: 'full' | 'title'
  w: number
  h: number
  y: number
  role: LinearRole
}

/**
 * One card's expansions on one side, each at its term's height or the first free one after it.
 * Branches (`blocks`, top to bottom) keep their place by the card they stand beside, so expansions
 * that would reach the next ones move up instead, and only those with no room go after them.
 */
function settle(
  wanted: Beside[],
  from: number,
  hostTop: number,
  blocks: ReadonlyArray<{ top: number; bottom: number }>
): number {
  let cursor = from
  for (const item of wanted) {
    item.y = Math.max(item.y, cursor)
    cursor = item.y + item.h + TITLE_GAP
  }
  const first = wanted.at(0)
  if (!first) return from
  const hit = blocks.find((block) => block.top < cursor && block.bottom > first.y)
  if (!hit) return cursor
  const total = wanted.reduce((sum, item) => sum + item.h + TITLE_GAP, 0)
  if (hit.top - total >= Math.max(from, hostTop)) {
    let limit = hit.top
    for (const item of [...wanted].reverse()) {
      item.y = Math.min(item.y, limit - TITLE_GAP - item.h)
      limit = item.y
    }
    return hit.top
  }
  cursor = from
  for (const item of wanted) {
    item.y = Math.max(item.y, cursor)
    for (const block of blocks) {
      if (block.top < item.y + item.h + TITLE_GAP && block.bottom > item.y) item.y = block.bottom
    }
    cursor = item.y + item.h + TITLE_GAP
  }
  return cursor
}

/** How wide what stands beside the thread may be. */
interface BesideWidths {
  title: Record<CanvasExpansionSide, number>
  visual: number
}

const titleWithin = (width: number): number =>
  Math.min(TITLE_WIDTH, Math.max(MIN_TITLE_WIDTH, width))

/** The side the visuals shown whole beside the main card stand on; null when none or both do. */
function visualSide(items: ReadonlyMap<string, LinearItem>): CanvasExpansionSide | null {
  const sides = new Set(
    [...items.values()]
      .filter((item) => item.role === 'visual' && item.face === 'full' && !item.behind)
      .map((item): CanvasExpansionSide => (item.rect.x < 0 ? 'left' : 'right'))
  )
  return sides.size === 1 ? [...sides][0] : null
}

export function linearLayout(input: LinearInput): LinearLayout {
  const layout = layOut(input)
  if (input.room === undefined) return layout
  /* A visual on one side takes the room it needs there, and what stands on the other would be off
     screen; where both can be on it, they share the room, the visual first. */
  const side = visualSide(layout.items)
  if (side === null) return layout
  const standing = [...layout.items.values()]
  const other = standing.some(
    (item) => item.face === 'title' && !item.behind && item.rect.x < 0 !== (side === 'left')
  )
  const inColumn = standing.filter((item) => item.role === 'main' || item.role === 'thread')
  const widest = Math.max(layout.draft?.w ?? 0, ...inColumn.map((item) => item.rect.w))
  const spare = Math.floor(input.room - widest) - 2 * EXPANSION_GAP
  if (!other || spare < MIN_VISUAL_WIDTH + MIN_TITLE_WIDTH) return layout
  const visuals = standing.filter((item) => item.role === 'visual' && item.face === 'full')
  const visual = Math.min(spare - MIN_TITLE_WIDTH, Math.max(...visuals.map((item) => item.rect.w)))
  const [near, far] = [titleWithin(visual), titleWithin(spare - visual)]
  return layOut(input, {
    visual,
    title: side === 'left' ? { left: near, right: far } : { left: far, right: near }
  })
}

function layOut(input: LinearInput, widths?: BesideWidths): LinearLayout {
  const { cards, anchors, opened, closed } = input
  const byId = new Map(cards.map((card) => [card.id, card]))
  const children = canvasChildren(cards)
  const thread = threadWithDraft(cards, children, input)
  const items = new Map<string, LinearItem>()
  const forks: LinearFork[] = []
  let draftRect: CanvasRect | null = null
  let draftSquare: SquareEdges | undefined
  const sizeOf = (id: string): { w: number; h: number } => {
    if (id === LINEAR_DRAFT_ID) return { w: input.draft?.w ?? 0, h: input.draft?.h ?? 0 }
    const card = byId.get(id)
    return card ? openCardSize(card) : { w: 0, h: 0 }
  }
  const layers = layersOf(thread, byId, children, input)

  /* Each layer's flow, down one centred column; a deeper one starts under its term. */
  const flows: Array<Array<{ id: string; rect: CanvasRect }>> = []
  for (const [depth, layer] of layers.entries()) {
    const behind = layers.length - 1 - depth
    const host = depth === 0 ? undefined : items.get(layers[depth - 1].read ?? '')
    const anchor = anchors.get(layer.ids[0])
    let y = host ? host.rect.y + (anchor ? anchor.bottom + OVER_GAP : OVER_FALLBACK) : 0
    const rows: Array<{ id: string; rect: CanvasRect }> = []
    for (const [i, id] of layer.ids.entries()) {
      const { w, h } = sizeOf(id)
      const rect = { x: -w / 2, y, w, h }
      // "Do not leave gap between successive cards" (T97): each stands right on the next.
      y += h
      rows.push({ id, rect })
      if (id === LINEAR_DRAFT_ID) {
        draftRect = rect
        continue
      }
      items.set(id, {
        rect,
        face: 'full',
        role: id === input.mainId && !input.draft ? 'main' : 'thread',
        hidden: 0,
        ...(behind > 0 ? { behind } : {}),
        ...(host && i === 0 ? { over: true as const } : {})
      })
    }
    for (const [i, { id, rect }] of rows.entries()) {
      const above = rows[i - 1]
      const below = rows[i + 1]
      const square: SquareEdges = {
        ...(above && joinEdges(above.rect, rect).lower ? { top: true as const } : {}),
        ...(below && joinEdges(rect, below.rect).upper ? { bottom: true as const } : {})
      }
      if (!square.top && !square.bottom) continue
      const item = items.get(id)
      if (item) item.square = square
      else if (id === LINEAR_DRAFT_ID) draftSquare = square
    }
    flows.push(rows)
  }

  const widest = Math.max(0, ...flows.flat().map(({ rect }) => rect.w))
  const beside = Math.floor(((input.room ?? Infinity) - widest) / 2) - EXPANSION_GAP
  const titleWidth = widths?.title ?? { left: titleWithin(beside), right: titleWithin(beside) }
  /* The column moves aside for a visual, which has all the room there is unless both sides hold one. */
  const besideOne = Math.floor((input.room ?? Infinity) - widest) - EXPANSION_GAP

  /* Beside each card of a flow: its fork's other branches and its own expansions. */
  const placeBeside = (
    rows: ReadonlyArray<{ id: string; rect: CanvasRect }>,
    read: string | null,
    behind: number
  ): void => {
    const sized = (
      id: string,
      side: CanvasExpansionSide,
      y: number,
      role: LinearRole,
      whole = false
    ): Beside => {
      const face = whole || opened.has(id) ? 'full' : 'title'
      const size = face === 'full' ? sizeOf(id) : { w: titleWidth[side], h: TITLE_HEIGHT }
      return { id, face, ...size, y, role }
    }
    /** Visuals shown whole, narrowed to the room their side has. */
    const fitVisuals = (wanted: Record<CanvasExpansionSide, Beside[]>): void => {
      const isWhole = (item: Beside): boolean => item.role === 'visual' && item.face === 'full'
      const both = wanted.left.some(isWhole) && wanted.right.some(isWhole)
      const most = widths?.visual ?? Math.max(MIN_VISUAL_WIDTH, both ? beside : besideOne)
      for (const item of [...wanted.left, ...wanted.right]) {
        if (isWhole(item)) item.w = Math.min(item.w, most)
      }
    }
    /** Clear of every card of the flow it stands beside, however wide the ones it passes are. */
    const put = (
      item: Beside,
      side: CanvasExpansionSide,
      gap: number,
      half: number
    ): CanvasRect => {
      const { id, face, w, h, y, role } = item
      const edge = Math.max(
        half,
        ...rows
          .filter(({ rect }) => rect.y < y + h && rect.y + rect.h > y)
          .map(({ rect }) => rect.w / 2)
      )
      const rect = { x: side === 'right' ? edge + gap : -edge - gap - w, y, w, h }
      // The expansion the next layer reads left its place here, which stays free, so the titles
      // around it stand where they stood.
      if (!items.has(id)) {
        items.set(id, { rect, face, role, hidden: 0, ...(behind > 0 ? { behind } : {}) })
      }
      return rect
    }

    /* Branches first: they stand level with the title bar of the one switched on (T97). */
    const blocks: Record<CanvasExpansionSide, Array<{ top: number; bottom: number }>> = {
      left: [],
      right: []
    }
    const stack = (
      ids: readonly string[],
      side: CanvasExpansionSide,
      top: number,
      half: number
    ): { rects: CanvasRect[]; spine: string } => {
      let y = Math.max(top, blocks[side].at(-1)?.bottom ?? -Infinity)
      const from = y
      const rects = ids.map((id) => {
        const item = sized(id, side, y, 'branch')
        y += item.h + TITLE_GAP
        return put(item, side, BRANCH_GAP, half)
      })
      if (rects.length === 0) return { rects, spine: '' }
      blocks[side].push({ top: from, bottom: y })
      const near = (rect: CanvasRect): number => (side === 'left' ? rect.x + rect.w : rect.x)
      const out = side === 'left' ? 1 : -1
      const x = near(rects[0]) + (out * BRANCH_GAP) / 2
      const middle = (rect: CanvasRect): number => rect.y + TITLE_HEIGHT / 2
      const stubs = rects.map((rect) => `M ${x} ${middle(rect)} H ${near(rect)}`)
      return { rects, spine: `H ${x} V ${middle(rects[rects.length - 1])} ${stubs.join(' ')}` }
    }
    const fork = (
      parentId: string,
      older: readonly string[],
      newer: readonly string[],
      top: number,
      half: number
    ): void => {
      const left = stack(older, 'left', top, half)
      const right = stack(newer, 'right', top, half)
      if (!left.spine && !right.spine) return
      forks.push({
        parentId,
        path: [
          left.spine ? `M ${half} ${top} ${left.spine}` : '',
          right.spine ? `M ${-half} ${top} ${right.spine}` : ''
        ]
          .filter(Boolean)
          .join(' '),
        ...(behind > 0 ? { behind } : {})
      })
    }
    for (const [index, row] of rows.entries()) {
      const half = row.rect.w / 2
      const card = byId.get(row.id)
      const isDraft = row.id === LINEAR_DRAFT_ID
      const parentId = isDraft ? input.draft?.parentId : card && upstreamOf(card)
      if (parentId !== undefined && !(card && isSideCard(card))) {
        const forked = children.successors.get(parentId) ?? []
        const at = isDraft ? forked.length : forked.indexOf(row.id)
        // "The older branches can be in titles and stacked on the left of the current branch and
        // the newer on the right."
        if (at >= 0) fork(parentId, forked.slice(0, at), forked.slice(at + 1), row.rect.y, half)
      }
      // Nothing continues the thread from here (only explorations the model added, which wait to
      // be switched on): they stand where the next card would, beside its place.
      if (rows[index + 1] === undefined && !isDraft) {
        fork(row.id, [], children.successors.get(row.id) ?? [], row.rect.y + row.rect.h, half)
      }
    }

    const cursors: Record<CanvasExpansionSide, number> = { left: -Infinity, right: -Infinity }
    for (const row of rows) {
      const card = byId.get(row.id)
      if (!card || closed.has(row.id)) continue
      const sides = (children.sides.get(row.id) ?? [])
        .map((id, order) => ({ id, order, top: anchors.get(id)?.top }))
        .sort((a, b) =>
          a.top === undefined || b.top === undefined
            ? (a.top === undefined ? 1 : 0) - (b.top === undefined ? 1 : 0) || a.order - b.order
            : a.top - b.top || a.order - b.order
        )
      const wanted: Record<CanvasExpansionSide, Beside[]> = { left: [], right: [] }
      for (const { id, top } of sides) {
        const beside = byId.get(id)
        if (!beside) continue
        const visual = beside.kind === 'message' || (input.visuals?.has(id) ?? false)
        // "Visual cards … can be displayed in full and closer to the main card instead of in
        // titles."
        const whole = visual && row.id === read && !closed.has(id)
        const side = expansionSide(beside, card)
        wanted[side].push(
          sized(id, side, row.rect.y + (top ?? 0), visual ? 'visual' : 'expansion', whole)
        )
      }
      fitVisuals(wanted)
      for (const side of ['left', 'right'] as const) {
        cursors[side] = settle(wanted[side], cursors[side], row.rect.y, blocks[side])
        for (const item of wanted[side]) put(item, side, EXPANSION_GAP, 0)
      }
    }
  }
  for (const [depth, rows] of flows.entries()) {
    placeBeside(rows, layers[depth].read, flows.length - 1 - depth)
  }

  /* What hangs from each laid-out card but is not shown. */
  for (const [id, item] of items) {
    const all = [...(children.successors.get(id) ?? []), ...(children.sides.get(id) ?? [])]
    const hidden = all.filter((child) => !items.has(child)).length
    if (hidden > 0) items.set(id, { ...item, hidden })
  }
  return { items, thread, draft: draftRect, ...(draftSquare ? { draftSquare } : {}), forks }
}

/**
 * A card's expansions and visuals in the order its number keys open them in: from top to bottom as
 * they stand beside it, the left one first where two stand at the same height (the user on T112,
 * 2026-12-17: "still going from top to down for the numbering, but prioritize the left one when at
 * same height"). Where they stand is `placed` (the layout), else their term's place in the text;
 * along one line of text, the order of the terms. Those with neither come last, as they were made.
 */
export function numberedSides(
  cards: readonly CanvasCard[],
  id: string,
  anchors: ReadonlyMap<string, { top: number; x?: number }>,
  placed?: ReadonlyMap<string, { rect: CanvasRect }>
): string[] {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const host = byId.get(id)
  const ids = [...(canvasChildren(cards).sides.get(id) ?? [])]
  const place = new Map(
    ids.map((side, order) => {
      const anchor = anchors.get(side)
      const card = byId.get(side)
      const top = placed?.get(side)?.rect.y ?? anchor?.top ?? Infinity
      const rank = card && expansionSide(card, host) === 'right' ? 1 : 0
      return [side, { top, rank, x: anchor?.x ?? 0, order }]
    })
  )
  return ids.sort((a, b) => {
    const [one, other] = [place.get(a), place.get(b)] as Array<{
      top: number
      rank: number
      x: number
      order: number
    }>
    // Within a pixel is the same height: two titles level with one line of text.
    if (!(Math.abs(one.top - other.top) < 1) && one.top !== other.top) return one.top - other.top
    return one.rank - other.rank || one.x - other.x || one.order - other.order
  })
}

/**
 * The side a new expansion of `hostId` opens on (T119, "decided by the term's position and the
 * current layout ('traffic') instead of a fixed side"). Each side is tried with a title level with
 * its term: the one where it has to move down less, past the titles and branches already standing
 * there, wins; when both are about as clear, the term's half of the card decides, so a word on the
 * left of its line opens on the left. In a view with no `room` for a title across from a visual shown
 * whole, it stands on the visual's side, where it is on screen. A view that has no room for a title on
 * either side decides nothing: the side is kept, and the window may be maximized next.
 */
export function openingSide(
  items: ReadonlyMap<string, LinearItem>,
  hostId: string,
  term: { x: number; y: number },
  room = Infinity
): CanvasExpansionSide {
  const host = items.get(hostId)
  if (!host) return 'right'
  const oneSide = host.rect.w + EXPANSION_GAP + MIN_TITLE_WIDTH
  const bothSides = oneSide + EXPANSION_GAP + MIN_VISUAL_WIDTH
  const shown = oneSide <= room && room < bothSides ? visualSide(items) : null
  if (shown !== null) return shown
  const middle = host.rect.x + host.rect.w / 2
  const byPosition: CanvasExpansionSide = term.x < middle ? 'left' : 'right'
  const beside = [...items]
    .filter(
      ([id, item]) =>
        id !== hostId &&
        (item.behind ?? 0) === (host.behind ?? 0) &&
        item.role !== 'thread' &&
        item.role !== 'main'
    )
    .map(([, item]) => item.rect)
  const drop = (side: CanvasExpansionSide): number => {
    const standing = beside
      .filter((rect) =>
        side === 'left' ? rect.x + rect.w <= host.rect.x : rect.x >= host.rect.x + host.rect.w
      )
      .sort((a, b) => a.y - b.y)
    let y = term.y
    for (const rect of standing) {
      if (rect.y < y + TITLE_HEIGHT + TITLE_GAP && rect.y + rect.h + TITLE_GAP > y) {
        y = rect.y + rect.h + TITLE_GAP
      }
    }
    return y - term.y
  }
  const [left, right] = [drop('left'), drop('right')]
  if (Math.abs(left - right) < TITLE_HEIGHT / 2) return byPosition
  return left < right ? 'left' : 'right'
}

/* ---- Moving what stands beside the thread (T97) ---- */

/**
 * Where a card can be moved by hand: "we can't drag expansions into specific position however,
 * they are either left or right", and branches have only an order.
 */
export type BesideMove = { side: CanvasExpansionSide } | { index: number }

/** The cards with one of them moved; the same array when that changes nothing. */
export function movedBeside(
  cards: readonly CanvasCard[],
  id: string,
  to: BesideMove
): readonly CanvasCard[] {
  const card = cards.find((item) => item.id === id)
  if (!card) return cards
  if ('side' in to) {
    if (!isSideCard(card)) return cards
    const host = cards.find((item) => item.id === upstreamOf(card))
    if (expansionSide(card, host) === to.side) return cards
    return cards.map((item) => (item === card ? ({ ...card, side: to.side } as CanvasCard) : item))
  }
  const fork = forkOf(canvasChildren(cards), cards, id)
  const others = fork.filter((other) => other !== id)
  const index = Math.min(Math.max(to.index, 0), others.length)
  if (fork.length < 2 || fork.indexOf(id) === index) return cards
  const order = new Map(
    [...others.slice(0, index), id, ...others.slice(index)].map((x, i) => [x, i])
  )
  return cards.map((item) => {
    const place = order.get(item.id)
    return place === undefined ? item : ({ ...item, order: place } as CanvasCard)
  })
}

/** Shift+←/→: an expansion to that side of its card, a branch one place older or newer. */
export function besideStep(
  cards: readonly CanvasCard[],
  id: string,
  direction: -1 | 1
): BesideMove | null {
  const card = cards.find((item) => item.id === id)
  if (!card) return null
  if (isSideCard(card)) return { side: direction < 0 ? 'left' : 'right' }
  const fork = forkOf(canvasChildren(cards), cards, id)
  return fork.length < 2 ? null : { index: fork.indexOf(id) + direction }
}

/** What dropping a title at a point of the plane asks for; the column's middle is x = 0. */
export function besideMoveAt(
  cards: readonly CanvasCard[],
  layout: Pick<LinearLayout, 'items'>,
  id: string,
  point: { x: number; y: number }
): BesideMove | null {
  const card = cards.find((item) => item.id === id)
  if (!card) return null
  if (isSideCard(card)) return { side: point.x < 0 ? 'left' : 'right' }
  const others = forkOf(canvasChildren(cards), cards, id).filter((other) => other !== id)
  if (others.length === 0) return null
  const above = (ids: string[]): number =>
    ids.filter((other) => {
      const rect = layout.items.get(other)?.rect
      return rect !== undefined && rect.y + rect.h / 2 < point.y
    }).length
  const on = others.findIndex((other) => {
    const role = layout.items.get(other)?.role
    return role === 'main' || role === 'thread'
  })
  if (on < 0) return { index: above(others) }
  return point.x < 0
    ? { index: above(others.slice(0, on)) }
    : { index: on + 1 + above(others.slice(on + 1)) }
}

/* ---- The tree view ---- */

/** A node of the tree view: a card that continues the one above it, or starts a session. */
export const TREE_NODE_WIDTH = 192
/** An expansion's node: smaller, since it stands beside the card it expands. */
export const TREE_SIDE_WIDTH = 152
/** The tree stands on rows: an expansion takes one, a level of the tree at least three. */
export const TREE_ROW = 36
const TREE_LEVEL_ROWS = 3
/** Between nodes standing next to each other. */
const TREE_GAP = 32

export interface CanvasTreeNode {
  id: string
  /** Its middle. */
  x: number
  y: number
  width: number
  /** The node it continues or expands; none for the start of a session. */
  parentId?: string
  /** Set on an expansion or a visual: the side of the card above that it stands on. */
  side?: CanvasExpansionSide
}

/** A part of the tree around its own root at 0, 0, with how far it reaches on each row. */
interface TreePart {
  nodes: CanvasTreeNode[]
  reach: Map<number, { left: number; right: number }>
}

function reachOver(part: TreePart, row: number, left: number, right: number): void {
  const at = part.reach.get(row)
  part.reach.set(row, {
    left: Math.min(at?.left ?? left, left),
    right: Math.max(at?.right ?? right, right)
  })
}

function addPart(into: TreePart, part: TreePart, x: number, row: number): void {
  for (const node of part.nodes) {
    into.nodes.push({ ...node, x: node.x + x, y: node.y + row * TREE_ROW })
  }
  for (const [at, { left, right }] of part.reach) reachOver(into, at + row, left + x, right + x)
}

/** How far out on `side` a part must stand, its root on `row`, to be clear of what is there. */
function clearOf(placed: TreePart, part: TreePart, row: number, side: CanvasExpansionSide): number {
  let x = side === 'right' ? -Infinity : Infinity
  for (const [at, { left, right }] of part.reach) {
    const there = placed.reach.get(at + row)
    if (!there) continue
    x =
      side === 'right'
        ? Math.max(x, there.right + TREE_GAP - left)
        : Math.min(x, there.left - TREE_GAP - right)
  }
  return Number.isFinite(x) ? x : 0
}

/**
 * The tree view (*Convenient Interaction of Canvas*, "tree view"): every session's cards as a
 * tree of what continues what, sessions side by side. Branches are children on the next level.
 * An expansion stands at its card's level, to the left or right as on the board, and what
 * continues the expansion is a tree of its own under it ("only the direct expansions themselves
 * display in such way"). Expansions nothing hangs from stand nearest their card, one a row;
 * those with a tree stand below them and as far out as that tree needs, so no line between two
 * cards runs through a third.
 *
 * `shape` (T125) can put expansions on the level below instead, laid out like branches: those
 * on the left side left of the branches, those on the right right of them, the first of each
 * nearest. `branches` keeps the card over its branches, so the thread runs straight; `balanced`
 * centres it over all of them.
 */
export function canvasTree(
  cards: readonly CanvasCard[],
  shape: TreeShape = 'beside'
): CanvasTreeNode[] {
  const children = canvasChildren(cards)
  const byId = new Map(cards.map((card) => [card.id, card]))

  const partOf = (card: CanvasCard, on?: CanvasExpansionSide): TreePart => {
    const width = on ? TREE_SIDE_WIDTH : TREE_NODE_WIDTH
    const part: TreePart = {
      nodes: [{ id: card.id, x: 0, y: 0, width, ...(on ? { side: on } : {}) }],
      reach: new Map([[0, { left: -width / 2, right: width / 2 }]])
    }
    const childPart = (id: string, side?: CanvasExpansionSide): TreePart => {
      const child = partOf(byId.get(id) as CanvasCard, side)
      child.nodes[0].parentId = card.id
      return child
    }

    const sides = { left: [] as TreePart[], right: [] as TreePart[] }
    for (const id of children.sides.get(card.id) ?? []) {
      const side = expansionSide(byId.get(id) as CanvasCard, card)
      sides[side].push(childPart(id, side))
    }
    const next = (children.successors.get(card.id) ?? []).map((id) => childPart(id))

    if (shape !== 'beside') {
      // Every child on the level below: left expansions, the branches, right expansions.
      const level = [...sides.left.slice().reverse(), ...next, ...sides.right]
      if (level.length === 0) return part
      const row: TreePart = { nodes: [], reach: new Map() }
      const xs = level.map((child) => {
        const x = row.nodes.length === 0 ? 0 : clearOf(row, child, 0, 'right')
        addPart(row, child, x, 0)
        return x
      })
      const over = (from: number, to: number): number => (xs[from] + xs[to]) / 2
      const first = sides.left.length
      const middle =
        shape === 'balanced' || next.length === 0
          ? over(0, xs.length - 1)
          : over(first, first + next.length - 1)
      for (let at = 0; at < TREE_LEVEL_ROWS; at++) reachOver(part, at, 0, 0)
      reachOver(part, TREE_LEVEL_ROWS - 1, xs[0] - middle, xs[xs.length - 1] - middle)
      addPart(part, row, -middle, TREE_LEVEL_ROWS)
      return part
    }
    // The row under the last expansion on either side: where what follows the card may begin.
    let below = 0
    const trees: { tree: TreePart; row: number; side: CanvasExpansionSide }[] = []
    for (const side of ['left', 'right'] as const) {
      // The line from its own card reaches an expansion on its inner side, so that row is taken.
      let row = on && side !== on ? 1 : 0
      const out = (width + TREE_SIDE_WIDTH) / 2 + TREE_GAP
      for (const leaf of sides[side].filter((item) => item.nodes.length === 1)) {
        addPart(part, leaf, side === 'right' ? out : -out, row++)
      }
      for (const tree of sides[side].filter((item) => item.nodes.length > 1)) {
        trees.push({ tree, row: row++, side })
      }
      below = Math.max(below, row)
    }

    if (next.length > 0) {
      const row: TreePart = { nodes: [], reach: new Map() }
      const xs = next.map((child) => {
        const x = row.nodes.length === 0 ? 0 : clearOf(row, child, 0, 'right')
        addPart(row, child, x, 0)
        return x
      })
      // Lines to a fork spread over the last row above it, so that one is kept free.
      const start = Math.max(TREE_LEVEL_ROWS, below + (next.length > 1 ? 2 : 1))
      const middle = (xs[0] + xs[xs.length - 1]) / 2
      for (let at = 0; at < start; at++) reachOver(part, at, 0, 0)
      reachOver(part, start - 1, xs[0] - middle, xs[xs.length - 1] - middle)
      addPart(part, row, -middle, start)
    }

    // The last one stands nearest, so the line to one above it passes over its tree.
    for (const { tree, row, side } of trees.reverse()) {
      const out = (width + TREE_SIDE_WIDTH) / 2 + TREE_GAP
      const x = clearOf(part, tree, row, side)
      addPart(part, tree, side === 'right' ? Math.max(x, out) : Math.min(x, -out), row)
      // The line to it runs along its row.
      reachOver(part, row, 0, 0)
    }
    return part
  }

  const all: CanvasTreeNode[] = []
  let edge = 0
  for (const card of cards) {
    const up = upstreamOf(card)
    if (up !== undefined && byId.has(up)) continue
    const part = partOf(card)
    const reaches = [...part.reach.values()]
    const x = edge - Math.min(...reaches.map(({ left }) => left))
    all.push(...part.nodes.map((node) => ({ ...node, x: node.x + x })))
    edge = x + Math.max(...reaches.map(({ right }) => right)) + TREE_GAP * 2
  }
  return all
}

export type TreeDirection = 'up' | 'down' | 'left' | 'right'

/**
 * The node an arrow key goes to: ↑ the card a node continues, ↓ one that continues it, and else
 * the nearest that way, one straight ahead before one aside.
 */
export function treeStep(
  nodes: readonly CanvasTreeNode[],
  from: CanvasTreeNode,
  direction: TreeDirection,
  shape: TreeShape = 'beside'
): CanvasTreeNode | undefined {
  // Expansions hang below their card like branches in the other shapes, so ↑/↓ take them too.
  const below = (node: CanvasTreeNode): boolean => shape !== 'beside' || !node.side
  if (direction === 'up' && below(from) && from.parentId !== undefined) {
    return nodes.find((node) => node.id === from.parentId)
  }
  const next =
    direction === 'down' ? nodes.filter((node) => node.parentId === from.id && below(node)) : []
  const upright = direction === 'up' || direction === 'down'
  const sign = direction === 'down' || direction === 'right' ? 1 : -1
  let best: CanvasTreeNode | undefined
  let least = Infinity
  for (const node of next.length > 0 ? next : nodes) {
    const along = sign * (upright ? node.y - from.y : node.x - from.x)
    if (along <= 0) continue
    const aside = Math.abs(upright ? node.x - from.x : node.y - from.y)
    const cost = along + aside * 2
    if (cost < least) {
      best = node
      least = cost
    }
  }
  return best
}
