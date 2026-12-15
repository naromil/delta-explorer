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
import { canvasChildren, isSideCard, mainThread, upstreamOf } from './main-thread'

/** The id the composer's draft takes in a layout. */
export const LINEAR_DRAFT_ID = '__draft__'

/** Between one card of the thread and the next. */
export const THREAD_GAP = 36
/** Between a card and the titles standing beside it ("keep a distance … just like comments"). */
export const SIDE_GAP = 44
/** A title bar standing beside the thread. */
export const TITLE_WIDTH = 280
export const TITLE_HEIGHT = COLLAPSED_CARD_HEIGHT
/** Between titles in one column. */
const TITLE_GAP = 8
/** Below the expanded term, where an expansion that is the main card begins. */
const OVER_GAP = 6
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
  /** Where each expansion card's term lies in its host, from the host's top. */
  anchors: ReadonlyMap<string, { top: number; bottom: number }>
  /** The composer, which stands in the thread after the card it continues. */
  draft?: { parentId?: string; w: number; h: number } | null
}

export interface LinearLayout {
  items: Map<string, LinearItem>
  /** The thread from its start, as laid out (the draft included, as `LINEAR_DRAFT_ID`). */
  thread: string[]
  draft: CanvasRect | null
}

/** The side of its host an expansion stands on: as chosen, else as it stood on the free canvas. */
export function expansionSide(card: CanvasCard, host: CanvasCard | undefined): CanvasExpansionSide {
  if (card.kind === 'expansion' && card.side) return card.side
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

interface Column {
  side: CanvasExpansionSide
  /** The first free height in this column. */
  cursor: number
}

export function linearLayout(input: LinearInput): LinearLayout {
  const { cards, anchors, opened, closed } = input
  const byId = new Map(cards.map((card) => [card.id, card]))
  const children = canvasChildren(cards)
  const thread = threadWithDraft(cards, children, input)
  const items = new Map<string, LinearItem>()
  let draftRect: CanvasRect | null = null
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
      y += h + THREAD_GAP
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
    flows.push(rows)
  }

  /* Beside each card of a flow: its fork's other branches and its own expansions. */
  const placeBeside = (
    rows: ReadonlyArray<{ id: string; rect: CanvasRect }>,
    read: string | null,
    behind: number
  ): void => {
    const columns: Record<CanvasExpansionSide, Column> = {
      left: { side: 'left', cursor: -Infinity },
      right: { side: 'right', cursor: -Infinity }
    }
    const place = (
      id: string,
      column: Column,
      row: CanvasRect,
      desiredY: number,
      role: LinearRole,
      whole = false
    ): void => {
      const face = whole || opened.has(id) ? 'full' : 'title'
      const size = face === 'full' ? sizeOf(id) : { w: TITLE_WIDTH, h: TITLE_HEIGHT }
      const x = column.side === 'right' ? row.x + row.w + SIDE_GAP : row.x - SIDE_GAP - size.w
      const y = Math.max(desiredY, column.cursor)
      column.cursor = y + size.h + TITLE_GAP
      // The expansion the next layer reads left its place here, which stays free, so the titles
      // around it stand where they stood.
      if (items.has(id)) return
      items.set(id, {
        rect: { x, y, ...size },
        face,
        role,
        hidden: 0,
        ...(behind > 0 ? { behind } : {})
      })
    }
    for (const [index, row] of rows.entries()) {
      const nextId = rows[index + 1]?.id
      const card = byId.get(row.id)
      const parentId = row.id === LINEAR_DRAFT_ID ? input.draft?.parentId : card && upstreamOf(card)
      const forked =
        parentId === undefined || (card !== undefined && isSideCard(card))
          ? []
          : (children.successors.get(parentId) ?? [])
      const at = row.id === LINEAR_DRAFT_ID ? forked.length : forked.indexOf(row.id)
      if (at >= 0) {
        // "The older branches can be in titles and stacked on the left of the current branch and
        // the newer on the right."
        for (const id of forked.slice(0, at)) {
          place(id, columns.left, row.rect, row.rect.y, 'branch')
        }
        for (const id of forked.slice(at + 1)) {
          place(id, columns.right, row.rect, row.rect.y, 'branch')
        }
      }
      if (row.id === LINEAR_DRAFT_ID) continue
      // Nothing continues the thread from here (only explorations the model added, which wait to
      // be switched on): its successors stand beside it as branches.
      if (nextId === undefined) {
        for (const id of children.successors.get(row.id) ?? []) {
          place(id, columns.right, row.rect, row.rect.y, 'branch')
        }
      }
      if (closed.has(row.id)) continue
      const sides = (children.sides.get(row.id) ?? [])
        .map((id, order) => ({ id, order, top: anchors.get(id)?.top }))
        .sort((a, b) =>
          a.top === undefined || b.top === undefined
            ? (a.top === undefined ? 1 : 0) - (b.top === undefined ? 1 : 0) || a.order - b.order
            : a.top - b.top || a.order - b.order
        )
      for (const { id, top } of sides) {
        const side = byId.get(id)
        if (!side) continue
        const visual = side.kind === 'message'
        // "Visual cards … can be displayed in full and closer to the main card instead of in
        // titles."
        const whole = visual && row.id === read && !closed.has(id)
        const column = columns[expansionSide(side, card)]
        place(id, column, row.rect, row.rect.y + (top ?? 0), visual ? 'visual' : 'expansion', whole)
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
  return { items, thread, draft: draftRect }
}

/* ---- The tree view ---- */

/** Between neighbouring nodes of the tree view, centre to centre. */
export const TREE_SLOT = 200
/** Between one level of the tree and the next. */
export const TREE_LEVEL = 96

export interface CanvasTreeNode {
  id: string
  x: number
  y: number
  depth: number
  /** The node it continues; none for the start of a session. */
  parentId?: string
  /** Its expansions and visuals, drawn as small points beside it. */
  satellites: string[]
}

/**
 * The tree view ("which displays all node titles on a tree-like structure"): every session's
 * cards as a tree of what continues what, sessions side by side; branches are children, and
 * expansions are points beside the card they expand ("we place branches like normal children
 * nodes and expansions as smaller surrounding points at the same level"). An expansion's own
 * continuations are not drawn; they are reached through it.
 */
export function canvasTree(cards: readonly CanvasCard[]): CanvasTreeNode[] {
  const children = canvasChildren(cards)
  const byId = new Map(cards.map((card) => [card.id, card]))
  const roots = cards.filter((card) => {
    const up = upstreamOf(card)
    return up === undefined || !byId.has(up)
  })
  const nodes: CanvasTreeNode[] = []
  let slot = 0
  const visit = (id: string, depth: number, parentId: string | undefined): number => {
    const next = children.successors.get(id) ?? []
    const node: CanvasTreeNode = {
      id,
      x: 0,
      y: depth * TREE_LEVEL,
      depth,
      ...(parentId !== undefined ? { parentId } : {}),
      satellites: [...(children.sides.get(id) ?? [])]
    }
    nodes.push(node)
    if (next.length === 0 || depth > 200) {
      node.x = slot * TREE_SLOT
      slot += 1
      return node.x
    }
    const xs = next.map((child) => visit(child, depth + 1, id))
    node.x = (xs[0] + xs[xs.length - 1]) / 2
    return node.x
  }
  for (const root of roots) {
    visit(root.id, 0, undefined)
    slot += 0.5
  }
  return nodes
}
