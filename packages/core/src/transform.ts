/**
 * Transform (T90, *Convenient Interaction of Canvas*): the user rewrites a passage of an answer in
 * place by an instruction, and an empty one simplifies it. Pure: the splice, what goes with the
 * passage (expansions, marks and highlights inside it), the shift of what follows, and the record
 * that takes it back.
 */

import type { ProviderMessage } from './messages'
import { TRANSFORM_PASSAGE, TRANSFORM_REMOVED, TRANSFORM_UNCHANGED } from './prompts'
import { flattenMarkdown, soundHighlights } from './rich-text'
import type {
  ExpansionNode,
  ExpansionRange,
  GuidanceMark,
  RichTextTurn,
  TextHighlight,
  TransformNote
} from './rich-text'

/** What the host is asked: the request that ends with the answer, the passage and the instruction. */
export interface TransformRequest {
  messages: ProviderMessage[]
  passage: string
  /** Blank asks for the default, simplify. */
  instruction: string
  /** The answer's text just before and after the passage, so the rewrite joins it. */
  before?: string
  after?: string
  /**
   * Asked from a card on a board: the model may add cards beside it with the answer's canvas
   * tools (T121), `explore` unless the card was itself added by a model. A host without the
   * canvas tools ignores this.
   */
  canvas?: { explore: boolean }
}

/**
 * The passage's replacement: '' when it is removed, the passage itself when nothing changes.
 * `done` says what the model did with its tools meanwhile (T121), in words for a notice, such as
 * "took a note"; absent when it used none.
 */
export type TransformReply =
  { ok: true; text: string; done?: string[] } | { ok: false; error: string }

/** A passage in a turn's content, or in the answer of `parentExpansionId` inside it. */
export interface TransformTarget extends ExpansionRange {
  turnId: number
  parentExpansionId?: number
}

/** Everything needed to take a transform back, or to do it again. */
export interface TransformRecord extends TransformTarget {
  original: string
  replacement: string
  /** What stood inside the passage and went with it, at its old offsets. */
  removedNodes: ExpansionNode[]
  removedMarks: GuidanceMark[]
  removedHighlights: TextHighlight[]
  note: TransformNote
}

export interface TransformApplied<T> {
  turns: T[]
  record: TransformRecord
}

/** What a transform of a range would take with it, for the confirmation. */
export interface TransformLosses {
  expansions: number
  marks: number
  highlights: number
}

/** How much of the answer on either side of the passage goes with a request. */
export const TRANSFORM_CONTEXT_CHARS = 200

/** The request for the passage at `range` of `source`, the answer ending `messages`. */
export function transformRequest(
  messages: ProviderMessage[],
  source: string,
  range: ExpansionRange,
  instruction: string
): TransformRequest {
  return {
    messages,
    passage: source.slice(range.start, range.end),
    instruction,
    before: source.slice(Math.max(0, range.start - TRANSFORM_CONTEXT_CHARS), range.start),
    after: source.slice(range.end, range.end + TRANSFORM_CONTEXT_CHARS)
  }
}

/** The excerpt of the old passage kept on a note, and how many notes an answer keeps. */
export const TRANSFORM_NOTE_PASSAGE_LIMIT = 300
export const TRANSFORM_NOTE_LIMIT = 20
const INSTRUCTION_LIMIT = 2000

/** The text, decorations and notes of one answer: a turn's content or an expansion's answer. */
interface ScopeText {
  source: string
  nodes: ExpansionNode[]
  highlights?: TextHighlight[]
  marks?: GuidanceMark[]
  transforms?: TransformNote[]
}

/* ---- Reading and writing a scope ---- */

function scopeOfNode(node: ExpansionNode): ScopeText {
  return {
    source: node.answer,
    nodes: node.children,
    highlights: node.highlights,
    marks: node.marks,
    transforms: node.transforms
  }
}

function findNode(nodes: ExpansionNode[], id: number): ExpansionNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findNode(node.children, id)
    if (found) return found
  }
  return null
}

function readScope(turn: RichTextTurn, parentExpansionId?: number): ScopeText | null {
  if (parentExpansionId === undefined) {
    return {
      source: turn.content,
      nodes: turn.expansions,
      highlights: turn.highlights,
      marks: turn.marks,
      transforms: turn.transforms
    }
  }
  const node = findNode(turn.expansions, parentExpansionId)
  return node ? scopeOfNode(node) : null
}

/** Copies `text` onto a holder, leaving out decorations that became empty. */
function withScope<H extends object>(holder: H, text: ScopeText): H {
  const next = { ...holder } as Record<string, unknown>
  for (const key of ['highlights', 'transforms'] as const) {
    const list = text[key]
    if (list && list.length > 0) next[key] = list
    else delete next[key]
  }
  // An empty marks list still says the answer was marked once, so it is kept.
  if (text.marks !== undefined) next.marks = text.marks
  else delete next.marks
  return next as H
}

function writeInNodes(nodes: ExpansionNode[], id: number, text: ScopeText): ExpansionNode[] | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    let next: ExpansionNode | null = null
    if (node.id === id) {
      next = withScope({ ...node, answer: text.source, children: text.nodes }, text)
    } else {
      const children = writeInNodes(node.children, id, text)
      if (children) next = { ...node, children }
    }
    if (next) return [...nodes.slice(0, index), next, ...nodes.slice(index + 1)]
  }
  return null
}

function writeScope<T extends RichTextTurn>(
  turns: T[],
  turnId: number,
  parentExpansionId: number | undefined,
  text: ScopeText
): T[] | null {
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return null
  const turn = turns[index]
  let next: T
  if (parentExpansionId === undefined) {
    next = withScope({ ...turn, content: text.source, expansions: text.nodes }, text)
  } else {
    const expansions = writeInNodes(turn.expansions, parentExpansionId, text)
    if (!expansions) return null
    next = { ...turn, expansions }
  }
  return [...turns.slice(0, index), next, ...turns.slice(index + 1)]
}

function scopeIn<T extends RichTextTurn>(turns: T[], target: TransformTarget): ScopeText | null {
  const turn = turns.find((item) => item.id === target.turnId)
  return turn ? readScope(turn, target.parentExpansionId) : null
}

/* ---- Ranges ---- */

const overlaps = (item: ExpansionRange, range: ExpansionRange): boolean =>
  item.start < range.end && item.end > range.start

/** Moves a range that lies after the passage by `delta`. */
function shifted<R extends ExpansionRange>(item: R, delta: number): R {
  return { ...item, start: item.start + delta, end: item.end + delta }
}

/** The parts of each highlight outside `range`, and the parts inside it. */
function cutHighlights(
  highlights: TextHighlight[],
  range: ExpansionRange
): { outside: TextHighlight[]; inside: TextHighlight[] } {
  const outside: TextHighlight[] = []
  const inside: TextHighlight[] = []
  for (const item of highlights) {
    if (!overlaps(item, range)) {
      outside.push(item)
      continue
    }
    // A note (T122) stays with the first part left of its highlight, or goes with the passage.
    const note = item.note ? { note: item.note } : {}
    const before = item.start < range.start
    if (before) outside.push({ start: item.start, end: range.start, ...note })
    if (item.end > range.end) {
      outside.push({ start: range.end, end: item.end, ...(before ? {} : note) })
    }
    inside.push({
      start: Math.max(item.start, range.start),
      end: Math.min(item.end, range.end),
      ...(before || item.end > range.end ? {} : note)
    })
  }
  return { outside, inside }
}

/** Expansions, marks and highlights that `range` of a scope would take with it. */
export function transformLosses<T extends RichTextTurn>(
  turns: T[],
  target: TransformTarget
): TransformLosses {
  const scope = scopeIn(turns, target)
  if (!scope) return { expansions: 0, marks: 0, highlights: 0 }
  return {
    expansions: scope.nodes.filter((node) => overlaps(node, target)).length,
    marks: (scope.marks ?? []).filter((mark) => mark.status === 'open' && overlaps(mark, target))
      .length,
    highlights: (scope.highlights ?? []).filter((item) => overlaps(item, target)).length
  }
}

/* ---- Notes ---- */

function noteOf(original: string, instruction: string): TransformNote {
  const flat = flattenMarkdown(original).replace(/\s+/g, ' ').trim()
  return {
    passage:
      flat.length > TRANSFORM_NOTE_PASSAGE_LIMIT
        ? flat.slice(0, TRANSFORM_NOTE_PASSAGE_LIMIT) + '…'
        : flat,
    instruction: instruction.trim().slice(0, INSTRUCTION_LIMIT)
  }
}

function isNote(value: unknown): value is TransformNote {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as TransformNote).passage === 'string' &&
    typeof (value as TransformNote).instruction === 'string'
  )
}

function soundNotes(raw: unknown): TransformNote[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(isNote)
    .map(({ passage, instruction }) => ({ passage, instruction }))
    .slice(-TRANSFORM_NOTE_LIMIT)
}

function soundNodeTransforms(nodes: ExpansionNode[]): ExpansionNode[] {
  return nodes.map((node) => {
    const transforms = soundNotes(node.transforms)
    const rest: ExpansionNode = { ...node, children: soundNodeTransforms(node.children) }
    delete rest.transforms
    return transforms.length > 0 ? { ...rest, transforms } : rest
  })
}

/** Drops stored transform notes that are not well formed, and empty lists (load boundary). */
export function soundTurnTransforms<T extends RichTextTurn>(turns: T[]): T[] {
  return turns.map((turn) => {
    const transforms = soundNotes(turn.transforms)
    const rest: T = { ...turn, expansions: soundNodeTransforms(turn.expansions) }
    delete rest.transforms
    return transforms.length > 0 ? { ...rest, transforms } : rest
  })
}

/* ---- Applying and taking back ---- */

/** Emphasis or code marks that would be left around nothing, longest first. */
const WRAPPERS = ['***', '___', '**', '__', '~~', '``', '*', '_', '`']
/** What a line holds before its text: quote, list and heading markers, and a task's box. */
const LINE_MARKERS =
  /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d+[.)]|#{1,6})[ \t]+(?:\[[ xX]\][ \t]+)?)?$/

const indentOf = (line: string): number => /^[ \t]*/.exec(line)?.[0].length ?? 0

/**
 * What a removal takes, so that nothing is left of the passage (T110): the marks around it when
 * it was all they held, and its whole line when only a list, quote or heading marker would stay.
 * Without that a removed item leaves its bullet, and a removed table row a gap that ends the
 * table. A marker with deeper lines under it stays, since they hang from it.
 */
export function removalRange(source: string, range: ExpansionRange): ExpansionRange {
  let { start, end } = range
  const around = (): string | undefined =>
    WRAPPERS.find((mark) => source.endsWith(mark, start) && source.startsWith(mark, end))
  for (let mark = around(); mark !== undefined; mark = around()) {
    start -= mark.length
    end += mark.length
  }
  // It ends with its line already: a removal done again.
  if (source[end - 1] === '\n') return { start, end }
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const newline = source.indexOf('\n', end)
  const lineEnd = newline < 0 ? source.length : newline
  const before = source.slice(lineStart, start)
  if (!LINE_MARKERS.test(before) || source.slice(end, lineEnd).trim() !== '') return { start, end }
  if (before.trim() !== '') {
    const below = source
      .slice(lineEnd)
      .split('\n')
      .find((line) => line.trim() !== '')
    if (below !== undefined && indentOf(below) > indentOf(before)) return { start, end }
  }
  return { start: lineStart, end: newline < 0 ? lineEnd : newline + 1 }
}

/**
 * Replaces the passage at `target` with `replacement` ('' removes it, with what `removalRange`
 * adds). Expansions and marks that
 * overlap the passage go with it (their nested answers too), highlights are cut at its edges,
 * and everything after it shifts. `passage` is the text the request was made with: `null` when
 * the answer no longer holds it there, or the turn or expansion is gone.
 */
export function transformInTurns<T extends RichTextTurn>(
  turns: T[],
  asked: TransformTarget,
  passage: string,
  replacement: string,
  instruction: string
): TransformApplied<T> | null {
  const scope = scopeIn(turns, asked)
  if (!scope || asked.start >= asked.end) return null
  if (scope.source.slice(asked.start, asked.end) !== passage) return null
  const target: TransformTarget =
    replacement === '' ? { ...asked, ...removalRange(scope.source, asked) } : asked
  const original = scope.source.slice(target.start, target.end)
  const delta = replacement.length - original.length
  const removedNodes = scope.nodes.filter((node) => overlaps(node, target))
  const removedMarks = (scope.marks ?? []).filter((mark) => overlaps(mark, target))
  const { outside, inside } = cutHighlights(scope.highlights ?? [], target)
  const after = (item: ExpansionRange): boolean => item.start >= target.end
  const source = scope.source.slice(0, target.start) + replacement + scope.source.slice(target.end)
  const note = noteOf(passage, instruction)
  const nodes = scope.nodes
    .filter((node) => !overlaps(node, target))
    .map((node) => (after(node) ? shifted(node, delta) : node))
  const marks = scope.marks
    ?.filter((mark) => !overlaps(mark, target))
    .map((mark) => (after(mark) ? shifted(mark, delta) : mark))
  const highlights = soundHighlights(
    outside.map((item) => (after(item) ? shifted(item, delta) : item)),
    source.length
  )
  const transforms = [...(scope.transforms ?? []), note].slice(-TRANSFORM_NOTE_LIMIT)
  const next = writeScope(turns, target.turnId, target.parentExpansionId, {
    source,
    nodes,
    highlights,
    marks,
    transforms
  })
  if (!next) return null
  const { turnId, parentExpansionId, start, end } = target
  return {
    turns: next,
    record: {
      turnId,
      ...(parentExpansionId !== undefined ? { parentExpansionId } : {}),
      start,
      end,
      original,
      replacement,
      removedNodes,
      removedMarks,
      removedHighlights: inside,
      note
    }
  }
}

/**
 * Takes a transform back: the old passage returns, with what went with it. `null` when the
 * answer moved on (the replacement is no longer there, or something was expanded or marked on
 * it since), so the step can never apply.
 */
export function undoTransformInTurns<T extends RichTextTurn>(
  turns: T[],
  record: TransformRecord
): T[] | null {
  const scope = scopeIn(turns, record)
  if (!scope) return null
  const placed = { start: record.start, end: record.start + record.replacement.length }
  if (scope.source.slice(placed.start, placed.end) !== record.replacement) return null
  const inPlaced = (item: ExpansionRange): boolean =>
    placed.start < placed.end
      ? overlaps(item, placed)
      : item.start < placed.start && item.end > placed.start
  if (scope.nodes.some(inPlaced) || (scope.marks ?? []).some(inPlaced)) return null
  const delta = record.original.length - record.replacement.length
  const after = (item: ExpansionRange): boolean => item.start >= placed.end
  const source =
    scope.source.slice(0, placed.start) + record.original + scope.source.slice(placed.end)
  const { outside } = cutHighlights(scope.highlights ?? [], placed)
  const byStart = (a: ExpansionRange, b: ExpansionRange): number => a.start - b.start
  const nodes = [
    ...scope.nodes.map((node) => (after(node) ? shifted(node, delta) : node)),
    ...record.removedNodes
  ].sort(byStart)
  const marks =
    scope.marks === undefined && record.removedMarks.length === 0
      ? undefined
      : [
          ...(scope.marks ?? []).map((mark) => (after(mark) ? shifted(mark, delta) : mark)),
          ...record.removedMarks
        ].sort(byStart)
  const highlights = soundHighlights(
    [
      ...outside.map((item) => (after(item) ? shifted(item, delta) : item)),
      ...record.removedHighlights
    ],
    source.length
  )
  const notes = [...(scope.transforms ?? [])]
  const index = notes.findLastIndex(
    (note) => note.passage === record.note.passage && note.instruction === record.note.instruction
  )
  if (index >= 0) notes.splice(index, 1)
  return writeScope(turns, record.turnId, record.parentExpansionId, {
    source,
    nodes,
    highlights,
    marks,
    transforms: notes
  })
}

/** Does a taken-back transform again; `null` when the old passage is no longer there. */
export function redoTransformInTurns<T extends RichTextTurn>(
  turns: T[],
  record: TransformRecord
): TransformApplied<T> | null {
  return transformInTurns(
    turns,
    record,
    record.original,
    record.replacement,
    record.note.instruction
  )
}

/* ---- The model's reply ---- */

/** Shown when the model left the passage as it was: no edit, no undo step and no note is made. */
export const TRANSFORM_NOTHING_CHANGED = 'Nothing to change here: the passage stays as it is.'

/**
 * What a transform that left the passage as it was says (T121): what its tools did, when they
 * did anything ("Took a note; the passage stays as it is."), else `TRANSFORM_NOTHING_CHANGED`.
 */
export function transformUnchangedNotice(done: readonly string[] = []): string {
  const said = saidDone(done)
  return said ? `${said}; the passage stays as it is.` : TRANSFORM_NOTHING_CHANGED
}

/** What a transform that rewrote the passage says of its tools (T121): "Took a note.", or null. */
export function transformDoneNotice(done: readonly string[] = []): string | null {
  const said = saidDone(done)
  return said ? `${said}.` : null
}

function saidDone(done: readonly string[]): string {
  if (done.length === 0) return ''
  const said = done.length === 1 ? done[0] : `${done.slice(0, -1).join(', ')} and ${done.at(-1)}`
  return `${said[0].toUpperCase()}${said.slice(1)}`
}

/** The tools a transform may use (T121), and what each call is reported as afterwards. */
const TRANSFORM_TOOL_DONE: Record<string, string> = {
  memory_write: 'took a note',
  memory_edit: 'took a note',
  memory_mkdir: 'took a note',
  memory_mv: 'took a note',
  memory_rm: 'took a note',
  canvas_add_visual: 'added a card',
  canvas_add_explore: 'added a card'
}

/**
 * What the tool calls named in `calls` did, in order and once each (T121): reading tools say
 * nothing, writing a note says "took a note", a card "added a card", two cards "added 2 cards".
 */
export function transformToolsDone(calls: readonly string[]): string[] {
  const counts = new Map<string, number>()
  for (const name of calls) {
    const done = TRANSFORM_TOOL_DONE[name]
    if (done) counts.set(done, (counts.get(done) ?? 0) + 1)
  }
  return [...counts].map(([done, count]) =>
    done === 'added a card' && count > 1 ? `added ${count} cards` : done
  )
}

const WRAPPING_FENCE = /^```(markdown|md)?\n([\s\S]*)\n```$/i
const FENCE_LINE = /^[ \t]*```/gm

/**
 * The reply without a fence that only wraps it: one marked as markdown, or a bare one. A fence
 * in any other language is the rewrite itself (a code block, a drawing), and so is a bare one that
 * closes before the reply ends, since the last line then closes another block.
 */
function unwrapped(text: string): string {
  const fenced = WRAPPING_FENCE.exec(text)
  if (!fenced) return text
  const [, language, inside] = fenced
  const next = /^[ \t]*```(.*)$/m.exec(inside)
  if (language === undefined && next?.[1].trim() === '') return text
  return inside.trim()
}

/**
 * The replacement for `passage` from the model's reply: a fence that only wraps the reply is taken
 * off (unless the passage was one), and the passage's own leading and trailing whitespace is
 * kept, so the text around it joins as before. `null` for an empty reply, which is a failure,
 * never a removal: removal is `TRANSFORM_REMOVED`, giving ''. `TRANSFORM_UNCHANGED` gives the
 * passage back, and `TRANSFORM_PASSAGE` stands for it wherever it is written (T129), so that
 * `[[passage]]` and new text adds the text after it.
 */
export function parseTransformReply(reply: string, passage: string): string | null {
  let text = reply.trim()
  if (!passage.trim().startsWith('```')) text = unwrapped(text)
  if (text === TRANSFORM_REMOVED) return ''
  if (text === TRANSFORM_UNCHANGED) return passage
  if (text === '') return null
  const lead = /^\s*/.exec(passage)?.[0] ?? ''
  const trail = /\s*$/.exec(passage)?.[0] ?? ''
  const kept = passage.slice(lead.length, passage.length - trail.length)
  return lead + text.split(TRANSFORM_PASSAGE).join(kept) + trail
}

/**
 * A rewrite that starts or ends with a fenced block, given lines of its own where the passage
 * stood inside a line: a fence in the middle of a line is no block.
 */
export function onOwnLines(text: string, before: string, after: string): string {
  const opens = text.startsWith('```') && before !== '' && !before.endsWith('\n')
  const closes = /(?:^|\n)[ \t]*```$/.test(text) && after !== '' && !after.startsWith('\n')
  return (opens ? '\n\n' : '') + text + (closes ? '\n\n' : '')
}

/* ---- A rewrite while it is written ---- */

/** A transform still being answered: `text` is the rewrite so far, null before its first words. */
export interface PendingTransform {
  id: string
  target: TransformTarget
  passage: string
  instruction: string
  text: string | null
}

/**
 * The rewrite to show for a reply still being written, or `null` while there is nothing fit to
 * show: no words yet, the start of a reply that is no rewrite, or a fence around the whole reply, which
 * only its end tells from a code block.
 */
export function partialTransformText(reply: string, passage: string): string | null {
  const text = reply.trim()
  if (text === '') return null
  const keywords = [TRANSFORM_REMOVED, TRANSFORM_UNCHANGED, TRANSFORM_PASSAGE]
  if (keywords.some((reply) => reply.startsWith(text))) return null
  if (text.startsWith('`') && !passage.trim().startsWith('`')) {
    if (text.startsWith('```') || '```'.startsWith(text)) return null
  }
  // A keyword still being written at the end is not shown as text.
  const cut = text.lastIndexOf('[[')
  const unfinished = cut >= 0 && TRANSFORM_PASSAGE.startsWith(text.slice(cut))
  return parseTransformReply(withFenceClosed(unfinished ? text.slice(0, cut) : text), passage)
}

/** A block still being written is closed, or it would take in the answer's text after it. */
function withFenceClosed(text: string): string {
  if ((text.match(FENCE_LINE)?.length ?? 0) % 2 === 0) return text
  return `${text.replace(/\n[ \t]*`{1,2}$/, '')}\n\`\`\``
}

/**
 * `turns` as they read with the rewrites written so far in place, for display only. The same list
 * comes back when none has words yet, or its answer changed since it was asked. The last passage
 * goes in first, so the ones before it are still where they were asked.
 */
export function previewTransforms<T extends RichTextTurn>(
  turns: T[],
  pending: readonly PendingTransform[]
): T[] {
  const lastFirst = [...pending].sort((a, b) => b.target.start - a.target.start)
  return lastFirst.reduce((shown, { target, passage, text, instruction }) => {
    if (text === null) return shown
    return transformInTurns(shown, target, passage, text, instruction)?.turns ?? shown
  }, turns)
}

/**
 * Where a passage still being rewritten stands once another transform went in: moved with the
 * text when it lies after it in the same answer. One that overlaps it stays put, and is refused
 * by `transformInTurns` as the text there is no longer its passage.
 */
export function targetAfter(target: TransformTarget, applied: TransformRecord): TransformTarget {
  const sameAnswer =
    target.turnId === applied.turnId && target.parentExpansionId === applied.parentExpansionId
  if (!sameAnswer || target.start < applied.end) return target
  return shifted(target, applied.replacement.length - applied.original.length)
}

/* ---- For the curator ---- */

/** The transforms on one answer and its expansions' answers, in order. */
export function transformNotesIn(holder: {
  transforms?: TransformNote[]
  expansions?: ExpansionNode[]
  children?: ExpansionNode[]
}): TransformNote[] {
  const nodes = holder.expansions ?? holder.children ?? []
  return [...(holder.transforms ?? []), ...nodes.flatMap((node) => transformNotesIn(node))]
}
