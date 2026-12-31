/**
 * Guidance marks: after an answer, a second pass points the user at a few of its passages, a
 * gray area (where the answer stops short of what the source or the subject holds) or a conflict
 * (a way out of the topic, or against something the user believes), so they need less of their own
 * judgement to know what to explore. A mark is
 * a decoration on the answer, by offsets like a highlight, on a range an expansion could take:
 * Expand opens an expansion there, Silence hides it. Both outcomes stay on the answer for the
 * curator, and tell the next pass on the same canvas what was welcome (`guidanceHistory`). The same
 * pass also gives the answer a title of about ten words (T83). Pure: the model reply is distrusted here and the renderer decides
 * what can anchor.
 */
import type {
  ExpansionNode,
  GuidanceBelief,
  ExpansionRange,
  GuidanceKind,
  GuidanceMark,
  GuidanceSide,
  GuidanceSize,
  GuidanceStatus,
  RichTextTurn
} from './rich-text'
import { flattenMarkdown, validateInsertion } from './rich-text'
import { GUIDANCE_QUOTE_WORDS_ACCEPTED } from './prompts'
import { readerWordCount } from './words'
import { beliefIdOf, soundGuidanceBelief } from './beliefs'
import { soundNote } from './memory-notes'

export const GUIDANCE_KINDS: readonly GuidanceKind[] = ['gray-area', 'conflict']
const GUIDANCE_STATUSES: readonly GuidanceStatus[] = ['open', 'expanded', 'silenced']
export const GUIDANCE_SIDES: readonly GuidanceSide[] = ['left', 'right', 'below']
export const GUIDANCE_SIZES: readonly GuidanceSize[] = ['small', 'medium', 'large']
const QUESTION_LIMIT = 200
const QUOTE_LIMIT = 400
/** Room for the ~10 words asked for and a little over; longer is cut, not dropped. */
export const TITLE_LIMIT = 160

/** One passage as the model proposed it, before it is found in the answer. */
export interface GuidanceProposal {
  quote: string
  kind: GuidanceKind
  question: string
  side?: GuidanceSide
  size?: GuidanceSize
  /** The id of a belief the model was shown, for a conflict; main turns it into `belief`. */
  beliefId?: string
  /** The user's belief a conflict pushes against, copied from the note by main. */
  belief?: GuidanceBelief
}

/** What the guidance pass returns for one answer: its title and the passages it proposes. */
export interface GuidanceResult {
  /** The answer's title in about ten words, plain text; missing when the model gave none. */
  title?: string
  proposals: GuidanceProposal[]
}

/**
 * The reply as main reads it (T91): also the note it keeps about the user, and whether they asked
 * to have something remembered, corrected or forgotten, which starts the notes pass. Main keeps
 * both; the UI is given a `GuidanceResult`.
 */
export interface GuidanceReply extends GuidanceResult {
  note?: string
  remember?: true
}

const CUT = '[…]'
/** Passages taken from a text too long to give whole. */
const READING_WINDOWS = 4

/** `text` within `room` characters: whole, or passages spread evenly from its start to its end. */
function spreadExcerpt(text: string, room: number): string {
  if (text.length <= room) return text
  const size = Math.floor(room / READING_WINDOWS)
  const pieces: string[] = []
  for (let index = 0; index < READING_WINDOWS; index++) {
    const at = Math.round((index * (text.length - size)) / (READING_WINDOWS - 1))
    // From the start of a paragraph or a sentence where one is near, so a passage reads as one.
    const near = text.slice(at, at + Math.floor(size / 4))
    // Chinese and Japanese put no space after a sentence, but may close a quotation there.
    const end = /\n\n|[.!?]\s|[。！？][”’」』）]*/.exec(near)
    const start = index === 0 || !end ? 0 : end.index + end[0].length
    pieces.push(text.slice(at + start, at + size).trim())
  }
  return pieces.join(`\n\n${CUT}\n\n`)
}

/**
 * What an answer read, as the guidance pass is given it: `texts` in the order they were read,
 * each once, within `limit` characters together. Short texts stay whole and leave their room to
 * the longer ones, which are cut to passages from all along them, as a summary covers the
 * beginning best and what it left out may stand anywhere.
 */
export function readingExcerpt(texts: readonly string[], limit: number): string {
  const read = [...new Set(texts.map((text) => text.trim()).filter((text) => text !== ''))]
  const rooms = new Map<string, number>()
  let left = limit
  const bySize = [...read].sort((a, b) => a.length - b.length)
  bySize.forEach((text, index) => {
    const room = Math.min(text.length, Math.floor(left / (bySize.length - index)))
    rooms.set(text, room)
    left -= room
  })
  return read.map((text) => spreadExcerpt(text, rooms.get(text) ?? 0)).join('\n\n-----\n\n')
}

/** Where the marks live: a turn's content, or the answer of one expansion inside it. */
export interface GuidanceScope {
  turnId: number
  expansionId?: number
}

function isKind(value: unknown): value is GuidanceKind {
  return GUIDANCE_KINDS.includes(value as GuidanceKind)
}

function isStatus(value: unknown): value is GuidanceStatus {
  return GUIDANCE_STATUSES.includes(value as GuidanceStatus)
}

/** The side and size a mark's card asks for, when they are known values; others are dropped. */
function placementOf(value: {
  side?: unknown
  size?: unknown
}): Pick<GuidanceMark, 'side' | 'size'> {
  const side = GUIDANCE_SIDES.find((item) => item === value.side)
  const size = GUIDANCE_SIZES.find((item) => item === value.size)
  return { ...(side ? { side } : {}), ...(size ? { size } : {}) }
}

/** The belief a conflict pushes against, when it is sound; a gray area never has one. */
function beliefOf(value: { kind?: unknown; belief?: unknown }): Pick<GuidanceMark, 'belief'> {
  if (value.kind !== 'conflict') return {}
  const belief = soundGuidanceBelief(value.belief)
  return belief ? { belief } : {}
}

function clip(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : ''
}

/** The JSON between the first `open` and the last `close` in `reply`, or undefined. */
function jsonBetween(reply: string, open: string, close: string): unknown {
  const start = reply.indexOf(open)
  const end = reply.lastIndexOf(close)
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(reply.slice(start, end + 1))
  } catch {
    return undefined
  }
}

/** A stored or proposed title as plain one-line text, or '' when it is not text. */
export function soundTitle(value: unknown): string {
  return clip(value, TITLE_LIMIT)
}

/**
 * The reply of the title-only call (`buildTitleInstruction`): plain text, though a model
 * may still fence it, quote it or answer `{"title": ...}`. Empty when nothing usable came.
 */
export function parseTitleReply(reply: string): string {
  let text = reply.trim()
  const fenced = /^```[a-z]*\s*([\s\S]*?)\s*```$/i.exec(text)
  if (fenced) text = fenced[1].trim()
  if (text.startsWith('{')) {
    const raw = jsonBetween(text, '{', '}')
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? soundTitle((raw as Record<string, unknown>).title)
      : ''
  }
  const quoted = /^"([\s\S]*)"$/.exec(text)
  return soundTitle(quoted ? quoted[1] : text)
}

/**
 * The model reply, fenced or not: `{"title": "...", "marks": [...]}`, or a bare array of
 * marks as the pass replied before titles (T80's `summary` is no longer read, T83). Anything
 * unreadable is nothing.
 */
export function parseGuidanceReply(reply: string): GuidanceReply {
  const array = reply.indexOf('[')
  const object = reply.indexOf('{')
  if (object >= 0 && (array < 0 || object < array)) {
    const raw = jsonBetween(reply, '{', '}')
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const value = raw as Record<string, unknown>
      const title = soundTitle(value.title)
      const note = soundNote(value.note)
      return {
        ...(title ? { title } : {}),
        proposals: parseProposals(value.marks),
        ...(note ? { note } : {}),
        ...(value.remember === true ? { remember: true } : {})
      }
    }
  }
  return { proposals: parseProposals(jsonBetween(reply, '[', ']')) }
}

function parseProposals(raw: unknown): GuidanceProposal[] {
  if (!Array.isArray(raw)) return []
  const proposals: GuidanceProposal[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const value = item as Record<string, unknown>
    const quote = clip(value.quote, QUOTE_LIMIT)
    const question = clip(value.question, QUESTION_LIMIT)
    if (!quote || !question || !isKind(value.kind)) continue
    // A long passage is a box round whole sentences, not a pointer (T52): dropped, not cut,
    // since a cut-off phrase may no longer say what the question is about.
    if (quoteWordCount(quote) > GUIDANCE_QUOTE_WORDS_ACCEPTED) continue
    const beliefId =
      value.kind === 'conflict' && typeof value.belief === 'string' ? beliefIdOf(value.belief) : ''
    proposals.push({
      quote,
      kind: value.kind,
      question,
      ...placementOf(value),
      ...(beliefId ? { beliefId } : {})
    })
  }
  return proposals
}

/** Words in a quoted passage as the reader sees it, markup left out (CJK: see `words.ts`). */
export function quoteWordCount(quote: string): number {
  return readerWordCount(quote.replace(/[*_`~#>]/g, ' '))
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Where a quoted passage sits in markdown `source`: exactly, or else word for word with
 * whitespace and emphasis markers allowed between the words, since the model quotes what it
 * reads rather than the markup.
 */
export function locateQuote(source: string, quote: string): ExpansionRange | null {
  const exact = source.indexOf(quote)
  if (exact >= 0) return { start: exact, end: exact + quote.length }
  const words = quote
    .replace(/[*_`~]/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '')
  if (words.length === 0) return null
  const match = new RegExp(words.map(escapeRegExp).join('[\\s*_`~]+')).exec(source)
  return match ? { start: match.index, end: match.index + match[0].length } : null
}

function overlaps(a: ExpansionRange, b: ExpansionRange): boolean {
  return a.start < b.end && b.start < a.end
}

/**
 * The proposals that can be marks on `source`, at most `limit`: found in the text, on a range
 * an expansion could take (`anchor` may adjust it, or refuse with null), clear of every
 * expansion and of each other.
 */
export function placeGuidanceMarks(
  source: string,
  expansions: ExpansionNode[],
  proposals: GuidanceProposal[],
  limit: number,
  anchor: (range: ExpansionRange) => ExpansionRange | null = (range) => range
): GuidanceMark[] {
  const marks: GuidanceMark[] = []
  for (const proposal of proposals) {
    if (marks.length >= limit) break
    const found = locateQuote(source, proposal.quote)
    const range = found ? anchor(found) : null
    if (!range || validateInsertion(source, [], range) !== null) continue
    if (expansions.some((node) => overlaps(node, range))) continue
    if (marks.some((mark) => overlaps(mark, range))) continue
    marks.push({
      ...range,
      kind: proposal.kind,
      question: proposal.question,
      status: 'open',
      ...placementOf(proposal),
      ...beliefOf(proposal)
    })
  }
  return marks.sort((a, b) => a.start - b.start)
}

/** Stored marks that still fit `length`, sorted, without overlaps or broken fields. */
export function soundGuidanceMarks(raw: unknown, length: number): GuidanceMark[] {
  if (!Array.isArray(raw)) return []
  const marks: GuidanceMark[] = []
  const candidates = raw
    .filter((item): item is GuidanceMark => {
      if (typeof item !== 'object' || item === null) return false
      const value = item as GuidanceMark
      return (
        Number.isInteger(value.start) &&
        Number.isInteger(value.end) &&
        value.start >= 0 &&
        value.start < value.end &&
        value.end <= length &&
        isKind(value.kind) &&
        isStatus(value.status) &&
        clip(value.question, QUESTION_LIMIT) !== ''
      )
    })
    .sort((a, b) => a.start - b.start)
  for (const value of candidates) {
    if (marks.some((mark) => overlaps(mark, value))) continue
    const { start, end, kind, status } = value
    marks.push({
      start,
      end,
      kind,
      status,
      question: clip(value.question, QUESTION_LIMIT),
      ...placementOf(value),
      ...beliefOf(value)
    })
  }
  return marks
}

function withMarks<T extends { marks?: GuidanceMark[] }>(item: T, marks: GuidanceMark[]): T {
  const rest = { ...item }
  delete rest.marks
  return marks.length > 0 ? { ...rest, marks } : rest
}

/**
 * Sets `title`, and drops the 40–80-word `summary` the guidance pass gave before titles (T80):
 * *Convenient Interaction of Canvas* discards it, so a stored one goes with the next save (T83).
 */
function withTitle<T extends { title?: string }>(item: T, title: string): T {
  const rest: T & { summary?: unknown } = { ...item }
  delete rest.title
  delete rest.summary
  return title ? { ...rest, title } : rest
}

function soundNodeMarks(nodes: ExpansionNode[]): ExpansionNode[] {
  return nodes.map((node) => {
    const children = soundNodeMarks(node.children)
    return withTitle(
      withMarks({ ...node, children }, soundGuidanceMarks(node.marks, node.answer.length)),
      node.answer.trim() ? soundTitle(node.title) : ''
    )
  })
}

/**
 * Drops stored marks that no longer fit their text, and empty lists; a title is kept as
 * plain text, and only on an answer that has text.
 */
export function soundTurnMarks<T extends RichTextTurn>(turns: T[]): T[] {
  return turns.map((turn) =>
    withTitle(
      withMarks(
        { ...turn, expansions: soundNodeMarks(turn.expansions) },
        soundGuidanceMarks(turn.marks, turn.content.length)
      ),
      turn.content.trim() ? soundTitle(turn.title) : ''
    )
  )
}

/** The answer `scope` names, as the guidance on it: its marks and its title. */
type GuidanceHolder = Pick<RichTextTurn, 'marks' | 'title'>

function updateGuidanceInNodes(
  nodes: ExpansionNode[],
  id: number,
  update: <H extends GuidanceHolder>(holder: H) => H
): ExpansionNode[] | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    let next: ExpansionNode | null = null
    if (node.id === id) next = update(node)
    else {
      const children = updateGuidanceInNodes(node.children, id, update)
      if (children) next = { ...node, children }
    }
    if (next) return [...nodes.slice(0, index), next, ...nodes.slice(index + 1)]
  }
  return null
}

function updateGuidanceInTurns<T extends RichTextTurn>(
  turns: T[],
  scope: GuidanceScope,
  update: <H extends GuidanceHolder>(holder: H) => H
): T[] {
  const index = turns.findIndex((turn) => turn.id === scope.turnId)
  if (index < 0) return turns
  const turn = turns[index]
  let next: T
  if (scope.expansionId === undefined) next = update(turn)
  else {
    const expansions = updateGuidanceInNodes(turn.expansions, scope.expansionId, update)
    if (!expansions) return turns
    next = { ...turn, expansions }
  }
  return [...turns.slice(0, index), next, ...turns.slice(index + 1)]
}

function updateMarksInTurns<T extends RichTextTurn>(
  turns: T[],
  scope: GuidanceScope,
  update: (marks: GuidanceMark[] | undefined) => GuidanceMark[]
): T[] {
  return updateGuidanceInTurns(turns, scope, (holder) => withMarks(holder, update(holder.marks)))
}

/**
 * Sets what one guidance pass found on the answer in `scope`: its marks and its title, each
 * only where that answer has none yet. An answer that is gone is left alone.
 */
export function setGuidanceInTurns<T extends RichTextTurn>(
  turns: T[],
  scope: GuidanceScope,
  marks: GuidanceMark[],
  title: string | undefined
): T[] {
  return updateGuidanceInTurns(turns, scope, (holder) =>
    withTitle(withMarks(holder, holder.marks ?? marks), holder.title ?? title ?? '')
  )
}

/** Sets the status of the mark starting at `start` in `scope` (Expand or Silence). */
export function setGuidanceStatusInTurns<T extends RichTextTurn>(
  turns: T[],
  scope: GuidanceScope,
  start: number,
  status: GuidanceStatus
): T[] {
  return updateMarksInTurns(turns, scope, (current) =>
    (current ?? []).map((mark) => (mark.start === start ? { ...mark, status } : mark))
  )
}

/** The marks still to show. */
export function openGuidanceMarks(marks: GuidanceMark[] | undefined): GuidanceMark[] {
  return (marks ?? []).filter((mark) => mark.status === 'open')
}

/**
 * Whether `question`, asked on an answer with `marks`, is the one a mark offered there: the
 * assistant's words, which the user followed but did not write. Nothing may take such a question
 * for a sign of how they ask or what they know, or the notes about them drift toward the
 * assistant's own way of asking.
 */
export function offeredByMark(marks: GuidanceMark[] | undefined, question?: string): boolean {
  const asked = clip(question, QUESTION_LIMIT)
  return (
    asked !== '' &&
    (marks ?? []).some(
      (mark) => mark.status === 'expanded' && clip(mark.question, QUESTION_LIMIT) === asked
    )
  )
}

/** What the user did with the guidance on `source`, as plain passages for the curator. */
export function guidanceOutcomes(
  source: string,
  marks: GuidanceMark[] | undefined
): Array<{
  passage: string
  kind: GuidanceKind
  status: Exclude<GuidanceStatus, 'open'>
  /** What the mark offered to ask: without it a silenced passage does not say what was turned down. */
  question: string
  /** The belief note a Delta mark pushed against, when it named one. */
  belief?: string
}> {
  return soundGuidanceMarks(marks, source.length).flatMap((mark) => {
    if (mark.status === 'open') return []
    const passage = flattenMarkdown(source.slice(mark.start, mark.end)).replace(/\s+/g, ' ').trim()
    const belief = mark.belief ? { belief: mark.belief.ref } : {}
    const { kind, status, question } = mark
    return passage ? [{ passage, kind, status, question, ...belief }] : []
  })
}

/** Marks the user answered in a conversation, newest last, each named as it was offered. */
export interface GuidanceHistory {
  expanded: string[]
  silenced: string[]
}

/** How many of each the next pass is told about: the newest, as interests move. */
const GUIDANCE_HISTORY_LIMIT = 6
const HISTORY_PASSAGE_LIMIT = 80

function answeredMarks(expansions: ExpansionNode[]): Array<[string, GuidanceMark[] | undefined]> {
  return expansions.flatMap((node) => [
    [node.answer, node.marks] as [string, GuidanceMark[] | undefined],
    ...answeredMarks(node.children)
  ])
}

/**
 * Which marks of this conversation the user expanded and which they silenced, for the next pass
 * to choose by. Marks still open say nothing: the user may simply not have come to them yet.
 */
export function guidanceHistory(turns: RichTextTurn[]): GuidanceHistory {
  const history: GuidanceHistory = { expanded: [], silenced: [] }
  for (const turn of turns) {
    const sources: Array<[string, GuidanceMark[] | undefined]> = [
      [turn.content, turn.marks],
      ...answeredMarks(turn.expansions)
    ]
    for (const [source, marks] of sources) {
      for (const mark of soundGuidanceMarks(marks, source.length)) {
        if (mark.status === 'open') continue
        const text = flattenMarkdown(source.slice(mark.start, mark.end)).replace(/\s+/g, ' ').trim()
        if (text)
          history[mark.status].push(`"${text.slice(0, HISTORY_PASSAGE_LIMIT)}" (${mark.question})`)
      }
    }
  }
  return {
    expanded: history.expanded.slice(-GUIDANCE_HISTORY_LIMIT),
    silenced: history.silenced.slice(-GUIDANCE_HISTORY_LIMIT)
  }
}

/** What Expand or Silence on a Delta mark tells the belief note it named (#129). */
export interface BeliefFeedback {
  ref: string
  outcome: Exclude<GuidanceStatus, 'open'>
  /** The marked passage as the reader saw it. */
  passage: string
}

/**
 * The feedback for answering the mark starting at `start` in `scope`, if it is still open and
 * names a belief; `null` otherwise, so a mark answered twice writes once.
 */
export function beliefFeedbackFor(
  turns: RichTextTurn[],
  scope: GuidanceScope,
  start: number,
  outcome: Exclude<GuidanceStatus, 'open'>
): BeliefFeedback | null {
  const turn = turns.find((item) => item.id === scope.turnId)
  if (!turn) return null
  let source = turn.content
  let marks = turn.marks
  if (scope.expansionId !== undefined) {
    const node = findNode(turn.expansions, scope.expansionId)
    if (!node) return null
    source = node.answer
    marks = node.marks
  }
  const mark = (marks ?? []).find((item) => item.start === start)
  if (!mark || mark.status !== 'open' || mark.kind !== 'conflict' || !mark.belief) return null
  const passage = flattenMarkdown(source.slice(mark.start, mark.end)).replace(/\s+/g, ' ').trim()
  return { ref: mark.belief.ref, outcome, passage }
}

function findNode(nodes: ExpansionNode[], id: number): ExpansionNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findNode(node.children, id)
    if (found) return found
  }
  return undefined
}
