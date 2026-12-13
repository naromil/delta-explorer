/**
 * The linear canvas (T89, *Convenient Interaction of Canvas*): "the way of using DEX is similar to
 * a vertical flow, except that it is truly on a canvas". Where a card stands is worked out here
 * from the tree of cards and what the user is reading, never stored: the main thread runs down one
 * centred column, a fork's other branches stand beside the branch switched on as title bars, and
 * the expansions of each card in the thread stand beside it as title bars at the height of their
 * term. Only the thread and its direct children are laid out ("We will only actively maintain the
 * main thread cards and their direct children's positions"); a card's next level shows when the
 * user unfolds it. Stored rectangles keep only the width and the fitted height.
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
/** Between the titles stacked above the card an expansion came from. */
const STACK_GAP = 4
/** How far a shown next level steps out from the title it hangs from. */
const UNFOLD_INDENT = 20
/** Below the expanded term, where an expansion that is the main card begins. */
const OVER_GAP = 6
/** Where an expansion lies over its host while its term has not been measured. */
const OVER_FALLBACK = 56
/** How deep shown levels may go. */
const UNFOLD_DEPTH = 8

/** How a card takes part: the thread, a title beside it, or a level the user unfolded. */
export type LinearRole = 'main' | 'thread' | 'expansion' | 'branch' | 'visual' | 'child'

export interface LinearItem {
  rect: CanvasRect
  /** The whole card, or its title bar alone. */
  face: 'full' | 'title'
  role: LinearRole
  /** How many cards hang from it that are not shown ("should have special appearance"). */
  hidden: number
  /**
   * An expansion lies over it from this far below its top, and the rest of it is dimmed there
   * (#167 A: "with the rest of the parent dimmed under it").
   */
  under?: number
  /** It lies over the card it expands, from the line under its term down. */
  over?: true
  /** Stacked as a title above the card the main expansion came from. */
  stacked?: true
}

export interface LinearInput {
  cards: readonly CanvasCard[]
  mainId: string | null
  /** Per fork, the successor switched on; the newest otherwise. */
  choices: Readonly<Record<string, string>>
  /** Cards whose next level the user showed, though it is folded by default. */
  opened: ReadonlySet<string>
  /** Cards of the thread whose titles beside them the user folded. */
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

/**
 * Where the expansion steps end: the card the last expansion at or above `mainIndex` came from.
 * Everything above it is stacked as titles ("the thread behind can be reduced to titles and be
 * stacked, except the card where the expansion is from"); -1 when the main card is on no
 * expansion's thread.
 */
function expansionSource(
  thread: readonly string[],
  byId: ReadonlyMap<string, CanvasCard>,
  mainIndex: number
): number {
  for (let i = Math.min(mainIndex, thread.length - 1); i > 0; i--) {
    const card = byId.get(thread[i])
    if (card && isSideCard(card) && upstreamOf(card) === thread[i - 1]) return i - 1
  }
  return -1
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
  const mainIndex =
    input.draft || input.mainId === null ? thread.length - 1 : thread.indexOf(input.mainId)
  const source = expansionSource(thread, byId, mainIndex)

  /* The thread: titles stacked above the source, then one centred column. */
  let y = 0
  for (let i = 0; i < source; i++) {
    const { w } = sizeOf(thread[i])
    items.set(thread[i], {
      rect: { x: -w / 2, y, w, h: TITLE_HEIGHT },
      face: 'title',
      role: 'thread',
      hidden: 0,
      stacked: true
    })
    y += TITLE_HEIGHT + STACK_GAP
  }
  if (source > 0) y += THREAD_GAP - STACK_GAP
  const rows: Array<{ id: string; rect: CanvasRect; bounds: CanvasRect }> = []
  for (let i = Math.max(source, 0); i < thread.length; i++) {
    const id = thread[i]
    const { w, h } = sizeOf(id)
    const card = byId.get(id)
    const previous = rows.at(-1)
    const over =
      previous !== undefined && card !== undefined && isSideCard(card) && i > 0
        ? upstreamOf(card) === thread[i - 1]
        : false
    let rect: CanvasRect
    if (over && previous) {
      const anchor = anchors.get(id)
      const top = previous.rect.y + (anchor ? anchor.bottom + OVER_GAP : OVER_FALLBACK)
      rect = { x: previous.rect.x + (previous.rect.w - w) / 2, y: top, w, h }
      const host = items.get(previous.id)
      if (host) items.set(previous.id, { ...host, under: top - previous.rect.y })
    } else {
      rect = { x: -w / 2, y, w, h }
    }
    y = Math.max(y, rect.y + h + THREAD_GAP)
    const bounds =
      over && previous
        ? {
            x: Math.min(rect.x, previous.rect.x),
            y: rect.y,
            w:
              Math.max(rect.x + rect.w, previous.rect.x + previous.rect.w) -
              Math.min(rect.x, previous.rect.x),
            h
          }
        : rect
    rows.push({ id, rect, bounds })
    if (id === LINEAR_DRAFT_ID) {
      draftRect = rect
      continue
    }
    items.set(id, {
      rect,
      face: 'full',
      role: id === input.mainId && !input.draft ? 'main' : 'thread',
      hidden: 0,
      ...(over ? { over: true as const } : {})
    })
  }

  /* Beside each card of the thread: its fork's other branches and its own expansions. */
  const columns: Record<CanvasExpansionSide, Column> = {
    left: { side: 'left', cursor: -Infinity },
    right: { side: 'right', cursor: -Infinity }
  }
  const place = (
    id: string,
    column: Column,
    edge: number,
    desiredY: number,
    face: 'full' | 'title',
    role: LinearRole,
    depth: number
  ): void => {
    if (items.has(id) || id === LINEAR_DRAFT_ID) return
    const size = face === 'full' ? sizeOf(id) : { w: TITLE_WIDTH, h: TITLE_HEIGHT }
    const indent = depth * UNFOLD_INDENT
    const x = column.side === 'right' ? edge + SIDE_GAP + indent : edge - SIDE_GAP - indent - size.w
    const top = Math.max(desiredY, column.cursor)
    items.set(id, { rect: { x, y: top, ...size }, face, role, hidden: 0 })
    column.cursor = top + size.h + TITLE_GAP
    if (!opened.has(id) || depth >= UNFOLD_DEPTH) return
    const next = [...(children.successors.get(id) ?? []), ...(children.sides.get(id) ?? [])]
    for (const child of next) place(child, column, edge, column.cursor, 'title', 'child', depth + 1)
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
    const left = row.bounds.x
    const right = row.bounds.x + row.bounds.w
    if (at >= 0) {
      // "The older branches can be in titles and stacked on the left of the current branch and
      // the newer on the right."
      for (const id of forked.slice(0, at)) {
        place(id, columns.left, left, row.rect.y, 'title', 'branch', 0)
      }
      for (const id of forked.slice(at + 1)) {
        place(id, columns.right, right, row.rect.y, 'title', 'branch', 0)
      }
    }
    if (row.id === LINEAR_DRAFT_ID) continue
    // Nothing continues the thread from here (only explorations the model added, which wait to
    // be switched on): its successors stand beside it as branches.
    const nextCard = nextId === undefined ? undefined : byId.get(nextId)
    const continued =
      nextId === LINEAR_DRAFT_ID ||
      (nextCard !== undefined && !isSideCard(nextCard) && upstreamOf(nextCard) === row.id)
    if (!continued) {
      for (const id of children.successors.get(row.id) ?? []) {
        place(id, columns.right, right, row.rect.y, 'title', 'branch', 0)
      }
    }
    if (closed.has(row.id)) continue
    const sides = (children.sides.get(row.id) ?? [])
      .filter((id) => id !== nextId)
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
      // "Visual cards … can be displayed in full and closer to the main card instead of in titles."
      const whole = visual && row.id === input.mainId
      const column = columns[expansionSide(side, card)]
      const edge = column.side === 'right' ? right : left
      place(
        id,
        column,
        edge,
        row.rect.y + (top ?? 0),
        whole ? 'full' : 'title',
        visual ? 'visual' : 'expansion',
        0
      )
    }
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
