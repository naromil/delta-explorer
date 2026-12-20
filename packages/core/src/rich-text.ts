/**
 * Rich text model: a single markdown `content` string plus `ExpansionNode`
 * annotations anchored by absolute source offsets.
 *
 * This module is pure: no React, no DOM, no parser. It owns the tree
 * invariants (bounds, overlap, nesting), the streaming patch rules and the
 * legacy segment migration.
 */

import type { ImageAttachment } from './attachments'
import type { AnswerLength } from './prompts'
import { cleanNote } from './note-replies'

export type ExpansionStatus = 'loading' | 'done' | 'error'

export interface ExpansionNode {
  id: number
  /** Absolute offset into the enclosing source (`content` or the parent `answer`). */
  start: number
  end: number
  /** Markdown slice of the enclosing source covered by this expansion. */
  originalText: string
  /** Markdown answer streamed from the model. */
  answer: string
  prompt?: string
  /** Images asked about with `prompt`, like those on a user turn. */
  attachments?: ImageAttachment[]
  /** The length the user chose for `answer` (T86); none lets the model choose. */
  answerLength?: AnswerLength
  /**
   * Terminal status. A node is streaming while `status === 'loading'`; a
   * loading node with a non-empty `answer` is already showing text.
   */
  status: ExpansionStatus
  error?: string
  folded: boolean
  /** Offsets are relative to this node's `answer`. */
  children: ExpansionNode[]
  /** Passages of `answer` the user marked as important. */
  highlights?: TextHighlight[]
  /** Guidance on passages of `answer` (see `guidance.ts`). */
  marks?: GuidanceMark[]
  /** The answer's title in about ten words, from the guidance pass: its card's title bar (T83). */
  title?: string
  /** Passages of `answer` the user had rewritten (T90), for the curator. */
  transforms?: TransformNote[]
}

/** A gray area is where the material stops; a conflict is where it pushes against the reader. */
export type GuidanceKind = 'gray-area' | 'conflict'
/** Open marks are shown; an expanded or silenced one is kept only as a signal for the curator. */
export type GuidanceStatus = 'open' | 'expanded' | 'silenced'
/** Which side of the answer's card the mark's expansion card goes on the canvas. */
export type GuidanceSide = 'left' | 'right' | 'below'
/** How much room that card gets; on the canvas, the card's size sets the answer's length. */
export type GuidanceSize = 'small' | 'medium' | 'large'

/**
 * The user's own belief a Delta mark pushes against (proposal #129), copied from a belief note
 * by the app, never written by the model: `quote` is the user's words, verbatim.
 */
export interface GuidanceBelief {
  /** `beliefs/<file>.md#<id>`: the note and the belief in it that Expand or Silence updates. */
  ref: string
  quote: string
  /** `YYYY-MM-DD`, when the user said it. */
  date: string
  /** A belief they stated, or a prediction of theirs that turned out wrong. */
  kind: 'said' | 'predicted'
}

/**
 * A passage the model points the user at after an answer, by offsets into the same source an
 * expansion anchors to. Its range is always one an expansion could take.
 */
export interface GuidanceMark {
  start: number
  end: number
  kind: GuidanceKind
  /** What expanding the passage asks, in the user's voice. */
  question: string
  status: GuidanceStatus
  /** Where the guidance pass wants its card on the canvas; absent means right, medium. */
  side?: GuidanceSide
  size?: GuidanceSize
  /** A conflict that pushes against something the user said (belief notes switched on). */
  belief?: GuidanceBelief
}

/**
 * A passage of an answer the user had rewritten by Transform (T90), kept as evidence of how
 * they like things explained: what it said (an excerpt) and the instruction, blank for the
 * default simplify.
 */
export interface TransformNote {
  passage: string
  instruction: string
}

/**
 * A passage the user marked in an answer, by offsets into the same source an expansion
 * anchors to. Unlike an expansion it is a decoration: it may cross blocks and expansions.
 */
export interface TextHighlight {
  start: number
  end: number
  /**
   * The user's own note on the passage (T122): their understanding of it, which the daily dream
   * reads and replies to (`note-replies.ts`). Absent on a plain highlight.
   */
  note?: string
}

export interface ExpansionRange {
  start: number
  end: number
}

/** Insertion target: an offset range in a turn body or in one expansion answer. */
export interface ExpansionTarget extends ExpansionRange {
  parentExpansionId?: number
  /** The source text the target was resolved from, for the submit-time equality check. */
  selection?: string
  /**
   * The range is one whole code block or formula, as resolved by the markdown
   * parser. Such a block may contain blank lines, so the line-based block
   * boundary check does not apply.
   */
  atomic?: boolean
  /**
   * The range may strictly contain expansions already there (T120): the boards draw a term
   * inside the term that holds it. The chat's inline frames, which replace their words, refuse.
   */
  nest?: boolean
}

/** Fields a caller may change on an existing node. Structure is immutable. */
export interface ExpansionPatch {
  answer?: string
  status?: ExpansionStatus
  error?: string
  prompt?: string
  folded?: boolean
}

export interface RichTextTurn {
  id: number
  content: string
  expansions: ExpansionNode[]
  /** Passages of `content` the user marked as important. */
  highlights?: TextHighlight[]
  /** Guidance on passages of `content` (see `guidance.ts`). */
  marks?: GuidanceMark[]
  /** The answer's title in about ten words, from the guidance pass: its card's title bar (T83). */
  title?: string
  /** Passages of `answer` the user had rewritten (T90), for the curator. */
  transforms?: TransformNote[]
}

export interface ExpansionLocation {
  node: ExpansionNode
  parent: ExpansionNode | null
  /** The sibling array the node lives in (turn `expansions` or parent `children`). */
  siblings: ExpansionNode[]
}

export interface ExpansionTurnLocation extends ExpansionLocation {
  turn: RichTextTurn
}

export type InsertionRefusal =
  | 'out-of-bounds'
  | 'empty-range'
  | 'blank-selection'
  | 'cross-block'
  | 'overlaps-expansion'
  | 'inside-expansion'
  | 'selection-mismatch'

export type ExpandRefusal = InsertionRefusal | 'turn-not-found' | 'parent-not-found'

export type InsertExpansionResult =
  | { ok: true; expansions: ExpansionNode[]; node: ExpansionNode }
  | { ok: false; reason: InsertionRefusal }

export type InsertExpansionInTurnsResult<T extends RichTextTurn> =
  { ok: true; turns: T[] } | { ok: false; reason: ExpandRefusal }

export interface ExpansionMessageInput {
  answer: string
  selection: string
}

/** One `chat-expand-chunk` payload (`text` is cumulative). */
export interface ExpansionChunk {
  /** Streamed text since the previous chunk. */
  delta?: string
  /** The full answer; sent with `done`, or with `error` as the partial answer. */
  text?: string
  done?: boolean
  error?: string
}

export const EXPANSION_EMPTY_ERROR = 'No output returned.'
export const EXPANSION_INTERRUPTED_ERROR = 'Response interrupted.'

/* ---- Markdown flattening ---- */

export function flattenMarkdown(text: string): string {
  let flat = text.replace(/^#{1,6}\s+/gm, '')
  flat = flat.replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
  flat = flat.replace(/_{1,3}([^_]+)_{1,3}/g, '$1')
  flat = flat.replace(/`([^`]+)`/g, '$1')
  flat = flat.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  flat = flat.replace(/^[\s]*[-*+]\s+/gm, '\u00b7 ')
  flat = flat.replace(/^[\s]*\d+\.\s+/gm, '\u00b7 ')
  flat = flat.replace(/^>\s+/gm, '')
  flat = flat.replace(/^[-*_]{3,}\s*$/gm, '')
  return flat
}

/* ---- Block boundaries ---- */

const BLOCK_LINE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|\||```|~~~| {4}\S)/
const BLANK_LINE = /^[ \t]*$/

function isBlockBoundaryAt(source: string, offset: number): boolean {
  const previousEnd = offset - 1
  if (previousEnd > 0) {
    const previousStart = source.lastIndexOf('\n', previousEnd - 1) + 1
    if (BLANK_LINE.test(source.slice(previousStart, previousEnd))) return true
  }
  const lineEnd = source.indexOf('\n', offset)
  const line = source.slice(offset, lineEnd < 0 ? source.length : lineEnd)
  return BLOCK_LINE.test(line)
}

/**
 * True when the range covers a markdown block boundary (blank line, new list
 * item, heading, quote, table row, fence). Such a selection cannot be replaced
 * by a single inline annotation.
 */
export function crossesBlockBoundary(source: string, start: number, end: number): boolean {
  let offset = source.indexOf('\n', start) + 1
  while (offset > 0 && offset < end) {
    if (isBlockBoundaryAt(source, offset)) return true
    const next = source.indexOf('\n', offset)
    if (next < 0) break
    offset = next + 1
  }
  return false
}

/* ---- Insertion ---- */

export function isSameRange(a: ExpansionRange, b: ExpansionRange): boolean {
  return a.start === b.start && a.end === b.end
}

/** Whether `inner` lies inside `outer` and is not the same range (T120). */
export function isStrictlyInside(inner: ExpansionRange, outer: ExpansionRange): boolean {
  return outer.start <= inner.start && inner.end <= outer.end && !isSameRange(inner, outer)
}

/** The one expansion a range shows: the open one, else the newest. */
export function activeExpansion(group: ExpansionNode[]): ExpansionNode | undefined {
  return group.findLast((node) => !node.folded) ?? group[group.length - 1]
}

/** Returns the refusal reason, or `null` when the target is expandable. */
export function validateInsertion(
  source: string,
  expansions: ExpansionNode[],
  range: ExpansionRange & { atomic?: boolean; nest?: boolean }
): InsertionRefusal | null {
  const { start, end } = range
  const inBounds =
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end <= source.length &&
    start <= end
  if (!inBounds) return 'out-of-bounds'
  if (start === end) return 'empty-range'
  if (source.slice(start, end).trim() === '') return 'blank-selection'

  for (const node of expansions) {
    if (end <= node.start || start >= node.end) continue
    // The same range again is another question about that passage, not a conflict.
    if (start === node.start && end === node.end) continue
    if (start >= node.start && end <= node.end) return 'inside-expansion'
    if (range.nest && isStrictlyInside(node, range)) continue
    return 'overlaps-expansion'
  }

  if (!range.atomic && crossesBlockBoundary(source, start, end)) return 'cross-block'
  return null
}

/**
 * Full target validation, including the equality check against the text the
 * user selected. Offsets are re-resolved at submit time, but the source may
 * have changed underneath a stale snapshot; the covered slice must match.
 *
 * The comparison is exact and untrimmed by design. Inside one mdast text node
 * the rendered text *is* the source slice, so the renderer passes
 * `Selection.toString()` and any drift is caught. A range covering markdown
 * markers has no such rendered equivalent, so the renderer passes the slice it
 * resolved against, which still catches a source that changed before submit.
 */
export function validateExpansionTarget(
  source: string,
  expansions: ExpansionNode[],
  target: ExpansionTarget
): InsertionRefusal | null {
  if (
    target.selection !== undefined &&
    source.slice(target.start, target.end) !== target.selection
  ) {
    return 'selection-mismatch'
  }
  return validateInsertion(source, expansions, target)
}

export function insertExpansion(
  source: string,
  expansions: ExpansionNode[],
  target: ExpansionTarget,
  id: number,
  prompt?: string,
  attachments?: ImageAttachment[],
  answerLength?: AnswerLength
): InsertExpansionResult {
  const refusal = validateExpansionTarget(source, expansions, target)
  if (refusal) return { ok: false, reason: refusal }

  const node: ExpansionNode = {
    id,
    start: target.start,
    end: target.end,
    originalText: source.slice(target.start, target.end),
    answer: '',
    ...(prompt !== undefined ? { prompt } : {}),
    ...(attachments?.length ? { attachments } : {}),
    ...(answerLength ? { answerLength } : {}),
    status: 'loading',
    folded: false,
    children: []
  }

  // One range shows one frame at a time, and the newest question is the one asked for.
  const others = expansions.map((other) =>
    isSameRange(other, node) && !other.folded ? { ...other, folded: true } : other
  )
  const next = [...others, node].sort((a, b) => a.start - b.start)
  return { ok: true, expansions: next, node }
}

/* ---- Lookup ---- */

export function findExpansionInNodes(nodes: ExpansionNode[], id: number): ExpansionLocation | null {
  for (const node of nodes) {
    if (node.id === id) return { node, parent: null, siblings: nodes }
    const found = findExpansionInNodes(node.children, id)
    if (found) {
      return { node: found.node, parent: found.parent ?? node, siblings: found.siblings }
    }
  }
  return null
}

/** First match only: ids are unique, a duplicate must never fan out an update. */
export function findExpansionInTurns<T extends RichTextTurn>(
  turns: T[],
  id: number
): (ExpansionTurnLocation & { turn: T }) | null {
  for (const turn of turns) {
    const found = findExpansionInNodes(turn.expansions, id)
    if (found) return { ...found, turn }
  }
  return null
}

/** Ancestors of `id`, outermost first, ending with the expansion itself. */
export function expansionPath(nodes: ExpansionNode[], id: number): ExpansionNode[] | null {
  for (const node of nodes) {
    if (node.id === id) return [node]
    const below = expansionPath(node.children, id)
    if (below) return [node, ...below]
  }
  return null
}

/** The expansion and everything nested under it. */
export function expansionSubtreeIds(node: ExpansionNode): number[] {
  return [node.id, ...node.children.flatMap(expansionSubtreeIds)]
}

/** Highest expansion id across turns and nesting levels. */
export function maxExpansionId(turns: RichTextTurn[]): number {
  let max = 0
  const visit = (nodes: ExpansionNode[]): void => {
    for (const node of nodes) {
      if (node.id > max) max = node.id
      visit(node.children)
    }
  }
  for (const turn of turns) visit(turn.expansions)
  return max
}

/* ---- Updates ---- */

function patchMatches(node: ExpansionNode, patch: Partial<ExpansionNode>): boolean {
  return (Object.keys(patch) as Array<keyof ExpansionNode>).every((key) => node[key] === patch[key])
}

function updateInNodes(
  nodes: ExpansionNode[],
  id: number,
  patch: Partial<ExpansionNode>,
  state: { matched: boolean }
): ExpansionNode[] {
  let changed = false
  const next = nodes.map((node) => {
    if (state.matched) return node
    if (node.id === id) {
      state.matched = true
      if (patchMatches(node, patch)) return node
      changed = true
      return { ...node, ...patch }
    }
    const children = updateInNodes(node.children, id, patch, state)
    if (children === node.children) return node
    changed = true
    return { ...node, children }
  })
  return changed ? next : nodes
}

function patchExpansion<T extends RichTextTurn>(
  turns: T[],
  id: number,
  patch: Partial<ExpansionNode>
): T[] {
  const state = { matched: false }
  let changed = false
  const next = turns.map((turn) => {
    if (state.matched) return turn
    const expansions = updateInNodes(turn.expansions, id, patch, state)
    if (expansions === turn.expansions) return turn
    changed = true
    return { ...turn, expansions }
  })
  return changed ? next : turns
}

/** Apply a non-structural patch to one expansion, at any depth. */
export function updateExpansion<T extends RichTextTurn>(
  turns: T[],
  id: number,
  patch: ExpansionPatch
): T[] {
  return patchExpansion(turns, id, patch)
}

/**
 * Puts an expansion back to waiting for a fresh answer. Nested expansions go
 * with the old answer: their offsets point into text that is about to change.
 */
export function restartExpansion<T extends RichTextTurn>(turns: T[], id: number): T[] {
  return patchExpansion(turns, id, {
    answer: '',
    status: 'loading',
    error: undefined,
    folded: false,
    children: [],
    // Their offsets point into the old answer too.
    highlights: undefined,
    marks: undefined,
    // It names the old answer.
    title: undefined,
    transforms: undefined
  })
}

/** Unfolding one expansion folds the others on its range: a range shows one frame at a time. */
export function setExpansionFolded<T extends RichTextTurn>(
  turns: T[],
  id: number,
  folded: boolean
): T[] {
  if (folded) return updateExpansion(turns, id, { folded })
  const location = findExpansionInTurns(turns, id)
  if (!location) return turns
  let next = turns
  for (const sibling of location.siblings) {
    if (sibling.id !== id && !sibling.folded && isSameRange(sibling, location.node)) {
      next = updateExpansion(next, sibling.id, { folded: true })
    }
  }
  return updateExpansion(next, id, { folded })
}

function removeInNodes(
  nodes: ExpansionNode[],
  id: number,
  state: { removed: boolean }
): ExpansionNode[] {
  let changed = false
  const next: ExpansionNode[] = []
  for (const node of nodes) {
    if (!state.removed && node.id === id) {
      state.removed = true
      changed = true
      continue
    }
    const children = removeInNodes(node.children, id, state)
    if (children === node.children) {
      next.push(node)
      continue
    }
    changed = true
    next.push({ ...node, children })
  }
  return changed ? next : nodes
}

/** Removes one expansion (and its subtree). First match only. */
export function removeExpansionInTurns<T extends RichTextTurn>(turns: T[], id: number): T[] {
  const state = { removed: false }
  let changed = false
  const next = turns.map((turn) => {
    if (state.removed) return turn
    const expansions = removeInNodes(turn.expansions, id, state)
    if (expansions === turn.expansions) return turn
    changed = true
    return { ...turn, expansions }
  })
  return changed ? next : turns
}

/** An expansion as it was removed, and where it lived, so an undo can put it back. */
export interface RemovedExpansion {
  turnId: number
  /** The expansion whose answer held it; absent for one on the turn's own text. */
  parentId?: number
  /** The subtree with nothing left streaming: its requests were dropped with it. */
  node: ExpansionNode
}

/** Takes one expansion (and its subtree) out, and says where it was. First match only. */
export function takeExpansionFromTurns<T extends RichTextTurn>(
  turns: T[],
  id: number
): { turns: T[]; removed: RemovedExpansion } | null {
  const location = findExpansionInTurns(turns, id)
  if (!location) return null
  const [node] = finalizeExpansions([location.node])
  return {
    turns: removeExpansionInTurns(turns, id),
    removed: {
      turnId: location.turn.id,
      ...(location.parent ? { parentId: location.parent.id } : {}),
      node
    }
  }
}

/**
 * Puts a removed expansion back where it was, unfolded, folding a sibling on the same range as an
 * ask does. Returns `null` when it no longer fits: the turn or parent is gone, its text changed
 * (an edit or regenerate), or a newer expansion now covers part of its range.
 */
export function restoreExpansionInTurns<T extends RichTextTurn>(
  turns: T[],
  removed: RemovedExpansion
): T[] | null {
  const index = turns.findIndex((turn) => turn.id === removed.turnId)
  if (index < 0) return null
  const turn = turns[index]
  if (findExpansionInTurns(turns, removed.node.id)) return null
  const parent =
    removed.parentId === undefined ? null : findExpansionInNodes(turn.expansions, removed.parentId)
  if (removed.parentId !== undefined && !parent) return null

  const source = parent ? parent.node.answer : turn.content
  const siblings = parent ? parent.node.children : turn.expansions
  const node = { ...removed.node, folded: false }
  if (source.slice(node.start, node.end) !== node.originalText) return null
  if (validateInsertion(source, siblings, { ...node, atomic: true })) return null

  const others = siblings.map((other) =>
    isSameRange(other, node) && !other.folded ? { ...other, folded: true } : other
  )
  const restored = [...others, node].sort((a, b) => a.start - b.start)
  const expansions = parent ? replaceChildren(turn.expansions, parent.node.id, restored) : restored
  return turns.map((item, i) => (i === index ? { ...item, expansions } : item))
}

/* ---- Streaming ---- */

/**
 * Applies one streaming chunk to one expansion. Text chunks only ever touch
 * that node's `answer`: children and offsets are structurally untouchable.
 * `status` stays `'loading'` until `done`, so a frame never claims completion
 * on its first token. A `done` with no output becomes an explicit error.
 */
export function applyExpansionChunk<T extends RichTextTurn>(
  turns: T[],
  id: number,
  chunk: ExpansionChunk
): T[] {
  const location = findExpansionInTurns(turns, id)
  if (!location) return turns

  if (chunk.error !== undefined) {
    // A failed stream may hand back the partial answer it had; keep it for Retry to show.
    return updateExpansion(turns, id, {
      status: 'error',
      error: chunk.error,
      ...(chunk.text ? { answer: chunk.text } : {})
    })
  }

  let next = turns
  if (chunk.text !== undefined && chunk.text !== '') {
    next = updateExpansion(next, id, { answer: chunk.text })
  } else if (chunk.delta) {
    next = updateExpansion(next, id, { answer: location.node.answer + chunk.delta })
  }
  if (chunk.done) {
    const text = chunk.text ?? location.node.answer
    next =
      text.trim() === ''
        ? updateExpansion(next, id, { status: 'error', error: EXPANSION_EMPTY_ERROR })
        : updateExpansion(next, id, { status: 'done' })
  }
  return next
}

/**
 * Converts any transient `loading` node into a recoverable error state. Used
 * on every save and on every load/transfer, so a persisted conversation can
 * never contain a frame that waits forever.
 */
export function finalizeExpansions(nodes: ExpansionNode[]): ExpansionNode[] {
  let changed = false
  const next = nodes.map((node) => {
    let result = node
    if (node.status === 'loading') {
      changed = true
      result = {
        ...node,
        status: 'error',
        error: node.answer.trim() === '' ? EXPANSION_EMPTY_ERROR : EXPANSION_INTERRUPTED_ERROR
      }
    }
    const children = finalizeExpansions(node.children)
    if (children !== result.children) {
      changed = true
      result = { ...result, children }
    }
    return result
  })
  return changed ? next : nodes
}

export function finalizeTurns<T extends RichTextTurn>(turns: T[]): T[] {
  let changed = false
  const next = turns.map((turn) => {
    const expansions = finalizeExpansions(turn.expansions)
    if (expansions === turn.expansions) return turn
    changed = true
    return { ...turn, expansions }
  })
  return changed ? next : turns
}

/* ---- Highlights ---- */

/**
 * Highlights that fit `length`, sorted, with overlapping or touching ones merged. Merged notes
 * are kept, one after the other.
 */
export function soundHighlights(raw: unknown, length: number): TextHighlight[] {
  if (!Array.isArray(raw)) return []
  const ranges = raw
    .filter(
      (item): item is TextHighlight =>
        typeof item === 'object' &&
        item !== null &&
        Number.isInteger((item as TextHighlight).start) &&
        Number.isInteger((item as TextHighlight).end)
    )
    .map(({ start, end, note }) => {
      const text = typeof note === 'string' ? cleanNote(note) : undefined
      return {
        start: Math.max(0, start),
        end: Math.min(length, end),
        ...(text ? { note: text } : {})
      }
    })
    .filter(({ start, end }) => start < end)
    .sort((a, b) => a.start - b.start)
  const merged: TextHighlight[] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end)
      const notes = [last.note, range.note].filter((note): note is string => note !== undefined)
      const note = cleanNote([...new Set(notes)].join('\n\n'))
      if (note) last.note = note
    } else merged.push({ ...range })
  }
  return merged
}

/** The highlight that holds `offset`, if any. */
export function highlightAt(
  highlights: TextHighlight[] | undefined,
  offset: number
): TextHighlight | undefined {
  return (highlights ?? []).find((item) => item.start <= offset && offset < item.end)
}

/** Whether `range` lies wholly inside one highlight, so the action on it is to remove it. */
export function isHighlighted(
  highlights: TextHighlight[] | undefined,
  range: ExpansionRange
): boolean {
  return (highlights ?? []).some((item) => item.start <= range.start && range.end <= item.end)
}

/**
 * Highlights `range`, or, when it lies inside a highlight already, removes every highlight it
 * touches. Overlapping highlights merge into one.
 */
export function toggleHighlight(
  highlights: TextHighlight[] | undefined,
  range: ExpansionRange,
  length: number
): TextHighlight[] {
  const current = highlights ?? []
  if (isHighlighted(current, range)) {
    return current.filter((item) => item.end <= range.start || item.start >= range.end)
  }
  return soundHighlights([...current, range], length)
}

function toggleInNodes(
  nodes: ExpansionNode[],
  id: number,
  range: ExpansionRange
): ExpansionNode[] | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    let next: ExpansionNode | null = null
    if (node.id === id) {
      const highlights = toggleHighlight(node.highlights, range, node.answer.length)
      next = { ...node, highlights }
    } else {
      const children = toggleInNodes(node.children, id, range)
      if (children) next = { ...node, children }
    }
    if (next) return [...nodes.slice(0, index), next, ...nodes.slice(index + 1)]
  }
  return null
}

/**
 * Toggles a highlight in a turn's content, or in the answer of `parentExpansionId` inside it.
 * Returns `turns` unchanged when the turn or expansion is gone.
 */
export function toggleHighlightInTurns<T extends RichTextTurn>(
  turns: T[],
  turnId: number,
  range: ExpansionRange,
  parentExpansionId?: number
): T[] {
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return turns
  const turn = turns[index]
  let next: T
  if (parentExpansionId === undefined) {
    next = { ...turn, highlights: toggleHighlight(turn.highlights, range, turn.content.length) }
  } else {
    const expansions = toggleInNodes(turn.expansions, parentExpansionId, range)
    if (!expansions) return turns
    next = { ...turn, expansions }
  }
  return [...turns.slice(0, index), next, ...turns.slice(index + 1)]
}

function noteInNodes(
  nodes: ExpansionNode[],
  id: number,
  offset: number,
  note: string | undefined
): ExpansionNode[] | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    let next: ExpansionNode | null = null
    if (node.id === id) {
      const highlights = withHighlightNote(node.highlights, offset, note)
      if (!highlights) return null
      next = { ...node, highlights }
    } else {
      const children = noteInNodes(node.children, id, offset, note)
      if (children) next = { ...node, children }
    }
    if (next) return [...nodes.slice(0, index), next, ...nodes.slice(index + 1)]
  }
  return null
}

/** `highlights` with the note of the one holding `offset` set; null when none holds it. */
function withHighlightNote(
  highlights: TextHighlight[] | undefined,
  offset: number,
  note: string | undefined
): TextHighlight[] | null {
  const target = highlightAt(highlights, offset)
  if (!target) return null
  const text = cleanNote(note)
  if (text === target.note) return null
  return (highlights ?? []).map((item) => {
    if (item !== target) return item
    const rest: TextHighlight = { start: item.start, end: item.end }
    return text ? { ...rest, note: text } : rest
  })
}

/**
 * Sets (or, with an empty note, clears) the note of the highlight holding `offset`, in a turn's
 * content or in the answer of `parentExpansionId` inside it (T122). Returns `turns` unchanged
 * when there is no such highlight or the note is the same.
 */
export function setHighlightNoteInTurns<T extends RichTextTurn>(
  turns: T[],
  turnId: number,
  offset: number,
  note: string | undefined,
  parentExpansionId?: number
): T[] {
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return turns
  const turn = turns[index]
  let next: T
  if (parentExpansionId === undefined) {
    const highlights = withHighlightNote(turn.highlights, offset, note)
    if (!highlights) return turns
    next = { ...turn, highlights }
  } else {
    const expansions = noteInNodes(turn.expansions, parentExpansionId, offset, note)
    if (!expansions) return turns
    next = { ...turn, expansions }
  }
  return [...turns.slice(0, index), next, ...turns.slice(index + 1)]
}

/** The passage a highlight marks, as plain text: what a note's id and the curator read. */
export function highlightPassage(source: string, highlight: ExpansionRange): string {
  return flattenMarkdown(source.slice(highlight.start, highlight.end)).replace(/\s+/g, ' ').trim()
}

/** The marked passages of `source`, as plain text, in order. */
export function highlightedPassages(
  source: string,
  highlights: TextHighlight[] | undefined
): string[] {
  return soundHighlights(highlights, source.length)
    .map((item) => highlightPassage(source, item))
    .filter((text) => text !== '')
}

function soundNodeHighlights(nodes: ExpansionNode[]): ExpansionNode[] {
  return nodes.map((node) => {
    const children = soundNodeHighlights(node.children)
    const highlights = soundHighlights(node.highlights, node.answer.length)
    const rest: ExpansionNode = { ...node, children }
    delete rest.highlights
    return highlights.length > 0 ? { ...rest, highlights } : rest
  })
}

/** Drops stored highlights that no longer fit their text, and empty lists. */
export function soundTurnHighlights<T extends RichTextTurn>(turns: T[]): T[] {
  return turns.map((turn) => {
    const highlights = soundHighlights(turn.highlights, turn.content.length)
    const rest: T = { ...turn, expansions: soundNodeHighlights(turn.expansions) }
    delete rest.highlights
    return highlights.length > 0 ? { ...rest, highlights } : rest
  })
}

/* ---- Turn-scoped operations ---- */

export function insertExpansionInTurns<T extends RichTextTurn>(
  turns: T[],
  turnId: number,
  target: ExpansionTarget,
  newExpansionId: number,
  prompt?: string,
  attachments?: ImageAttachment[],
  answerLength?: AnswerLength
): InsertExpansionInTurnsResult<T> {
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return { ok: false, reason: 'turn-not-found' }
  const turn = turns[index]

  const parentId = target.parentExpansionId
  const source = parentId === undefined ? turn.content : undefined
  const parent = parentId === undefined ? null : findExpansionInNodes(turn.expansions, parentId)
  if (parentId !== undefined && !parent) return { ok: false, reason: 'parent-not-found' }

  const result = insertExpansion(
    parent ? parent.node.answer : (source as string),
    parent ? parent.node.children : turn.expansions,
    target,
    newExpansionId,
    prompt,
    attachments,
    answerLength
  )
  if (!result.ok) return { ok: false, reason: result.reason }

  const expansions = parent
    ? replaceChildren(turn.expansions, parentId as number, result.expansions)
    : result.expansions

  return {
    ok: true,
    turns: turns.map((item, i) => (i === index ? { ...item, expansions } : item))
  }
}

function replaceChildren(
  nodes: ExpansionNode[],
  id: number,
  children: ExpansionNode[]
): ExpansionNode[] {
  let matched = false
  const next = nodes.map((node) => {
    if (matched) return node
    if (node.id === id) {
      matched = true
      return { ...node, children }
    }
    const nested = replaceChildren(node.children, id, children)
    if (nested === node.children) return node
    // Found further down: without this the deeper match was dropped on the way back up.
    matched = true
    return { ...node, children: nested }
  })
  return matched ? next : nodes
}

/**
 * Input for `buildExpandMessages`: the markdown the model should see as its own
 * previous answer plus the selected excerpt. `parentId` selects a nested scope.
 */
export function expansionMessageInput(
  turn: RichTextTurn,
  parentId: number | undefined,
  range: ExpansionRange
): ExpansionMessageInput | null {
  const source =
    parentId === undefined
      ? turn.content
      : findExpansionInNodes(turn.expansions, parentId)?.node.answer
  if (source === undefined) return null
  if (range.start < 0 || range.end > source.length || range.start >= range.end) return null
  return { answer: source, selection: source.slice(range.start, range.end) }
}

/* ---- Legacy migration ---- */

export interface LegacyTextSegment {
  kind: 'text'
  text: string
}

export interface LegacyExpansionSegment {
  kind: 'expansion'
  expansionId: number
  originalText: string
  cachedText: string
  prompt?: string
  error?: string
  loading?: boolean
  folded: boolean
  segments: LegacySegment[]
}

export type LegacySegment = LegacyTextSegment | LegacyExpansionSegment

export interface LegacyTurn {
  id: number
  role: 'user' | 'assistant'
  content: string
  expansions?: ExpansionNode[]
  segments?: LegacySegment[]
  error?: boolean
}

function legacyStatus(segment: LegacyExpansionSegment, hasAnswer: boolean): ExpansionStatus {
  if (segment.error) return 'error'
  if (hasAnswer) return 'done'
  return segment.loading ? 'loading' : 'done'
}

/**
 * Rebuilds `{ content, expansions }` from the pre-offset segment tree. Legacy
 * segments were already markdown-flattened, so the reconstructed content is
 * flat: old conversations keep the text they were rendered with.
 */
export function migrateLegacySegments(segments: LegacySegment[]): {
  content: string
  expansions: ExpansionNode[]
} {
  let content = ''
  const expansions: ExpansionNode[] = []

  for (const segment of segments) {
    if (segment.kind === 'text') {
      content += segment.text
      continue
    }

    const start = content.length
    content += segment.originalText
    const nested = segment.segments.length > 0 ? migrateLegacySegments(segment.segments) : null
    const answer = nested ? nested.content : segment.cachedText

    expansions.push({
      id: segment.expansionId,
      start,
      end: content.length,
      originalText: segment.originalText,
      answer,
      ...(segment.prompt !== undefined ? { prompt: segment.prompt } : {}),
      status: legacyStatus(segment, answer !== ''),
      ...(segment.error !== undefined ? { error: segment.error } : {}),
      folded: segment.folded,
      children: nested ? nested.expansions : []
    })
  }

  return { content, expansions }
}

/**
 * Normalizes one persisted turn. Turns without expansions keep their markdown
 * `content` untouched; turns built from segments are flattened into a
 * `content` string with offset-anchored expansions.
 */
export function migrateLegacyTurn<T extends LegacyTurn>(
  turn: T
): Omit<T, 'segments'> & { expansions: ExpansionNode[] } {
  const { segments, ...rest } = turn
  if (turn.expansions !== undefined) return { ...rest, expansions: turn.expansions }

  const hasExpansion = segments?.some((segment) => segment.kind === 'expansion') ?? false
  if (!segments || !hasExpansion) return { ...rest, expansions: [] }

  const { content, expansions } = migrateLegacySegments(segments)
  return { ...rest, content, expansions }
}

export function migrateLegacyTurns<T extends LegacyTurn>(
  turns: T[]
): Array<Omit<T, 'segments'> & { expansions: ExpansionNode[] }> {
  return turns.map((turn) => migrateLegacyTurn(turn))
}
