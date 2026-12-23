/**
 * What the dream reads (T91): each conversation as the curator's material, with a key per item, so
 * the next dream reads only what came after. Both apps curate with it. Pure: the app brings the
 * hash, and the extension what it knows of the pages a conversation is about.
 */

import { normalizeCanvasLayout } from './canvas'
import type { CanvasRecord, ConversationRecord, Turn } from './conversation'
import { guidanceOutcomes, offeredByMark } from './guidance'
import { correctionsMaterial, localDate, type MemoryCorrection } from './memory-notes'
import { noteId } from './note-replies'
import {
  highlightPassage,
  soundHighlights,
  type ExpansionNode,
  type TransformNote
} from './rich-text'
import { transformNotesIn } from './transform'

const ANSWER_LIMIT = 300

/**
 * One item's key: one per exchange, expanded term, highlight, answered mark and transform, from
 * its content, so an item the user changed counts as new again and the stored keys never depend
 * on ids or order.
 */
type KeyOf = (...parts: Array<string | undefined>) => string

/** One question and its answer. `parentId` is the exchange whose history it continues. */
interface Exchange {
  id: string
  parentId?: string
  question?: Turn
  answer?: Turn
  /** The model added this card and wrote its question; the user did not ask it. */
  added?: true
}

/** A run of exchanges with no fork inside it; a fork always starts new threads at its end. */
interface Thread {
  number: number
  continues?: number
  exchanges: Exchange[]
}

const NOTE_READ_LIMIT = 1200

function clipNote(text: string): string {
  const note = text.trim().replace(/\s*\n\s*/g, ' / ')
  return note.length > NOTE_READ_LIMIT ? note.slice(0, NOTE_READ_LIMIT) + '...' : note
}

function clipAnswer(text: string): string {
  const answer = text.trim()
  return answer.length > ANSWER_LIMIT ? answer.slice(0, ANSWER_LIMIT) + '...' : answer
}

interface ExpansionSummary {
  term: string
  prompt?: string
  /** `prompt` is the question a guidance mark offered, not one the user typed. */
  offered?: true
  context: string
  answer: string
}

function collectExpansionContexts(
  source: string,
  marks: Turn['marks'],
  nodes: ExpansionNode[],
  result: ExpansionSummary[]
): void {
  for (const node of nodes) {
    const before = source.slice(Math.max(0, node.start - 80), node.start)
    const after = source.slice(node.end, node.end + 80)
    result.push({
      term: node.originalText,
      prompt: node.prompt,
      ...(offeredByMark(marks, node.prompt) ? { offered: true as const } : {}),
      context: (before + node.originalText + after).trim(),
      answer: clipAnswer(node.answer)
    })
    collectExpansionContexts(node.answer, node.marks, node.children, result)
  }
}

/** A highlighted passage and the question whose answer holds it. */
interface HighlightSummary {
  passage: string
  question?: string
  /** The user's own note on it (T122); `passage` and `note` here are as written, not clipped. */
  note?: string
  /** The whole passage, for the note's id. */
  whole: string
}

const HIGHLIGHT_LIMIT = 600

function collectHighlights(
  question: string | undefined,
  source: string,
  highlights: Turn['highlights'],
  nodes: ExpansionNode[],
  result: HighlightSummary[]
): void {
  for (const item of soundHighlights(highlights, source.length)) {
    const passage = highlightPassage(source, item)
    if (passage === '') continue
    const clipped =
      passage.length > HIGHLIGHT_LIMIT ? passage.slice(0, HIGHLIGHT_LIMIT) + '...' : passage
    result.push({
      passage: clipped,
      whole: passage,
      ...(question ? { question } : {}),
      ...(item.note ? { note: item.note } : {})
    })
  }
  for (const node of nodes) {
    const asked = node.prompt?.trim() || `About "${node.originalText.trim()}"`
    collectHighlights(asked, node.answer, node.highlights, node.children, result)
  }
}

/** A guidance mark the user answered: expanded (the guess was right) or silenced. */
interface GuidanceSummary {
  passage: string
  kind: 'gray-area' | 'conflict'
  status: 'expanded' | 'silenced'
  /** What the mark offered to ask. */
  question: string
  /** The belief note a Delta mark pushed against (#129). */
  belief?: string
}

function collectGuidance(
  source: string,
  marks: Turn['marks'],
  nodes: ExpansionNode[],
  result: GuidanceSummary[]
): void {
  for (const outcome of guidanceOutcomes(source, marks)) {
    const passage =
      outcome.passage.length > HIGHLIGHT_LIMIT
        ? outcome.passage.slice(0, HIGHLIGHT_LIMIT) + '...'
        : outcome.passage
    result.push({ ...outcome, passage })
  }
  for (const node of nodes) collectGuidance(node.answer, node.marks, node.children, result)
}

/** Turns in order, as one line of conversation. */
function linearExchanges(turns: Turn[]): Exchange[] {
  const exchanges: Exchange[] = []
  for (const turn of turns) {
    const last = exchanges.at(-1)
    if (turn.role === 'assistant' && last && !last.answer) {
      last.answer = turn
      continue
    }
    exchanges.push({
      id: `turn:${turn.id}`,
      parentId: last?.id,
      ...(turn.role === 'user' ? { question: turn } : { answer: turn })
    })
  }
  return exchanges
}

/** The turns holding a page's text (the extension's page cards), which nobody said. */
function pageTurnsOf(record: ConversationRecord): Set<number> {
  if (record.source !== 'canvas') return new Set()
  const { cards } = normalizeCanvasLayout(record.canvas, record.state.turns)
  return new Set(cards.flatMap((card) => (card.kind === 'page' ? [card.turnId] : [])))
}

/** A canvas keeps its turns in creation order, so only its cards say what follows what. */
function canvasExchanges(record: CanvasRecord): Exchange[] {
  const { turns } = record.state
  const { cards } = normalizeCanvasLayout(record.canvas, turns)
  const placed = pageTurnsOf(record)
  const exchanges: Exchange[] = []
  for (const card of cards) {
    if (card.kind !== 'message') continue
    placed.add(card.userTurnId).add(card.turnId)
    exchanges.push({
      id: card.id,
      parentId: card.parentId,
      question: turns.find((turn) => turn.id === card.userTurnId),
      answer: turns.find((turn) => turn.id === card.turnId),
      ...(card.spawned ? { added: true as const } : {})
    })
  }
  return [...exchanges, ...linearExchanges(turns.filter((turn) => !placed.has(turn.id)))]
}

/** A record that gains branches only needs to report its exchanges here. */
function conversationExchanges(record: ConversationRecord): Exchange[] {
  return record.source === 'canvas' ? canvasExchanges(record) : linearExchanges(record.state.turns)
}

function splitIntoThreads(exchanges: Exchange[]): Thread[] {
  const ids = new Set(exchanges.map((exchange) => exchange.id))
  const children = new Map<string, Exchange[]>()
  for (const exchange of exchanges) {
    if (exchange.parentId === undefined) continue
    children.set(exchange.parentId, [...(children.get(exchange.parentId) ?? []), exchange])
  }

  const threads: Thread[] = []
  const visited = new Set<string>()
  const walk = (start: Exchange, continues?: number): void => {
    if (visited.has(start.id)) return
    const thread: Thread = { number: threads.length + 1, continues, exchanges: [] }
    threads.push(thread)
    let current = start
    for (;;) {
      visited.add(current.id)
      thread.exchanges.push(current)
      const next = (children.get(current.id) ?? []).filter((child) => !visited.has(child.id))
      if (next.length !== 1) {
        for (const child of next) walk(child, thread.number)
        return
      }
      current = next[0]
    }
  }

  for (const exchange of exchanges) {
    if (exchange.parentId === undefined || !ids.has(exchange.parentId)) walk(exchange)
  }
  // Stored parent links are not trusted: anything only reachable through a cycle still counts.
  for (const exchange of exchanges) walk(exchange)
  return threads
}

/**
 * The key says who wrote the question where it was not the user, so what an older version read as
 * theirs is read once more, named for what it is.
 */
function exchangeKey(keyOf: KeyOf, { question, answer, added }: Exchange): string {
  const parts = ['exchange', question?.content, answer && !answer.error ? answer.content : '']
  return keyOf(...parts, ...(added ? ['added'] : []))
}

function exchangeLines({ question, answer, added }: Exchange): string[] {
  const asked = question?.content.trim()
  // A failed turn stores error text for the UI; it is not something the assistant said.
  const answered = answer && !answer.error ? clipAnswer(answer.content) : ''
  const lines: string[] = []
  if (asked) lines.push((added ? '- Card the assistant added: ' : '- User: ') + asked)
  if (answered) lines.push((asked ? '  ' : '- ') + 'Assistant: ' + answered)
  return lines
}

function threadHeader(thread: Thread): string {
  const continues = thread.continues === undefined ? '' : ` (continues Thread ${thread.continues})`
  return `Thread ${thread.number}${continues}:`
}

/** The day of a conversation on the user's clock, which the notes are dated by. */
export function materialDate(updatedAt: string | number): string {
  const date = new Date(updatedAt)
  return Number.isNaN(date.getTime()) ? String(updatedAt) : localDate(date)
}

/** One conversation as the curator reads it, and the keys of everything in it (T91). */
export interface ConversationMaterial {
  text: string
  /** Every item's key, read now or before: what to store once the pass has read it. */
  keys: string[]
  /** Whether anything in it was not reviewed before; without, there is nothing to read. */
  fresh: boolean
  /** The new notes on highlights listed in `text`, by the id the reply is stored under (T122). */
  notes: MaterialNote[]
  /** The keys among `keys` of questions the model wrote: on a mark, or on a card it added. */
  offered: string[]
}

/** A note on a highlight the dream may reply to (T122, `note-replies.ts`). */
export interface MaterialNote {
  id: string
  passage: string
  note: string
  question?: string
}

export interface MaterialOptions {
  /** A short digest of an item's content; what the dream read is remembered by it. */
  hash: (text: string) => string
  beliefs?: boolean
  /** Lines on what the conversation is about, such as the page it was asked on; never a reason to read it. */
  about?: string[]
  /** Notes the user wrote on the canvas. */
  notes?: string[]
  /** Keys reviewed by an earlier dream: those items are left out. Absent means read it all. */
  reviewed?: ReadonlySet<string>
  /** Whether the curator can reply to notes (it has `reply_to_note`): each note shows its id. */
  replies?: boolean
}

/**
 * Builds the curator's material for one conversation. With `reviewed`, only what is new since
 * the last dream goes in (T91: each conversation is read once, only what is new since its last
 * pass); a thread's earlier, reviewed exchanges are counted rather than repeated.
 */
export function buildConversationMaterial(
  record: ConversationRecord,
  options: MaterialOptions
): ConversationMaterial {
  const keyOf: KeyOf = (...items) => options.hash(items.map((item) => item ?? '').join('\u0000'))
  const keys: string[] = []
  const offered: string[] = []
  let fresh = false
  /** Records the item's key; true when it is to be listed. */
  const take = (key: string, byModel = false): boolean => {
    keys.push(key)
    if (byModel) offered.push(key)
    if (options.reviewed?.has(key)) return false
    fresh = true
    return true
  }
  const partial = (options.reviewed?.size ?? 0) > 0
  const parts: string[] = [
    `Title: ${record.title}`,
    `Date: ${materialDate(record.updatedAt)}`,
    `Source: ${record.source}`,
    // Belief notes cite the conversation each quote comes from.
    ...(options.beliefs ? [`Conversation id: ${record.id}`] : []),
    ...(options.about ?? []),
    ...(partial ? ['Reviewed before: only what is new since then is listed.'] : []),
    '---'
  ]

  const threads = splitIntoThreads(conversationExchanges(record))
  const questionLines: string[] = []
  const expansionSummaries: ExpansionSummary[] = []
  const highlights: HighlightSummary[] = []
  const guidance: GuidanceSummary[] = []
  const transforms: TransformNote[] = []

  for (const thread of threads) {
    const lines: string[] = []
    let skipped = 0
    for (const exchange of thread.exchanges) {
      if (take(exchangeKey(keyOf, exchange), exchange.added)) {
        if (skipped > 0) {
          lines.push(`- (${skipped} earlier exchange${skipped === 1 ? '' : 's'} reviewed before)`)
          skipped = 0
        }
        lines.push(...exchangeLines(exchange))
      } else {
        skipped++
      }
      for (const turn of [exchange.question, exchange.answer]) {
        if (turn)
          collectExpansionContexts(turn.content, turn.marks, turn.expansions, expansionSummaries)
      }
      const asked = exchange.question?.content.trim() || undefined
      for (const turn of [exchange.question, exchange.answer]) {
        if (turn)
          collectHighlights(asked, turn.content, turn.highlights, turn.expansions, highlights)
        if (turn) collectGuidance(turn.content, turn.marks, turn.expansions, guidance)
        if (turn) transforms.push(...transformNotesIn(turn))
      }
    }
    if (lines.length === 0) continue
    if (threads.length > 1) questionLines.push(threadHeader(thread))
    questionLines.push(...lines)
  }

  // What the user expanded or highlighted in a page's own text is theirs, though the text is not.
  const pageTurns = pageTurnsOf(record)
  for (const turn of record.state.turns) {
    if (!pageTurns.has(turn.id)) continue
    collectExpansionContexts(turn.content, turn.marks, turn.expansions, expansionSummaries)
    collectHighlights(undefined, turn.content, turn.highlights, turn.expansions, highlights)
  }

  const newNotes = (options.notes ?? []).filter((note) => take(keyOf('note', note)))
  // A note joins the key only when there is one, so plain highlights keep the keys they had.
  const newHighlights = highlights.filter((item) =>
    take(
      item.note
        ? keyOf('highlight', item.passage, item.question, item.note)
        : keyOf('highlight', item.passage, item.question)
    )
  )
  const notes: MaterialNote[] = newHighlights.flatMap((item) =>
    item.note
      ? [
          {
            id: noteId(record.id, item.whole, item.note),
            passage: item.whole,
            note: item.note,
            ...(item.question ? { question: item.question } : {})
          }
        ]
      : []
  )
  const noteIds = new Map(notes.map((note) => [note.passage + '\u0000' + note.note, note.id]))
  const newTransforms = transforms.filter((item) =>
    take(keyOf('transform', item.passage, item.instruction))
  )
  const newGuidance = guidance.filter((item) =>
    take(keyOf('mark', item.status, item.kind, item.passage, item.belief))
  )
  const newExpansions = expansionSummaries.filter((item) => {
    const parts = ['expansion', item.term, item.prompt, item.context, item.answer]
    return take(keyOf(...parts, ...(item.offered ? ['offered'] : [])), item.offered)
  })

  if (questionLines.length > 0) {
    parts.push('Questions:', ...questionLines, '')
  }

  if (newNotes.length > 0) {
    parts.push('Notes the user wrote on the canvas:')
    for (const note of newNotes) parts.push('- ' + clipAnswer(note))
    parts.push('')
  }

  if (newHighlights.length > 0) {
    parts.push('Highlighted by the user (what they marked as important or useful):')
    for (const item of newHighlights) {
      parts.push('- "' + item.passage + '"')
      if (item.question) parts.push('  In the answer to: ' + clipAnswer(item.question))
      if (item.note) {
        const id = options.replies ? noteIds.get(item.whole + '\u0000' + item.note) : undefined
        parts.push(
          '  Their note on it' + (id ? ` (note id ${id})` : '') + ': "' + clipNote(item.note) + '"'
        )
      }
    }
    parts.push('')
  }

  if (newTransforms.length > 0) {
    // T90: what the user had rewritten, and how, says how they like things explained.
    parts.push('Passages the user had rewritten with Transform (how they like things explained):')
    for (const item of newTransforms) {
      const how = item.instruction ? `"${item.instruction}"` : 'simplify (the default)'
      parts.push(`- "${item.passage}" → ${how}`)
    }
    parts.push('')
  }

  if (newGuidance.length > 0) {
    parts.push('Guidance marks the user answered:')
    for (const item of newGuidance) {
      const kind = item.kind === 'gray-area' ? 'gray area' : 'conflict'
      const belief = item.belief ? `, pushing against belief ${item.belief}` : ''
      parts.push(
        `- ${item.status === 'expanded' ? 'Expanded' : 'Silenced'} (${kind}${belief}): "${item.passage}", offering "${item.question}"`
      )
    }
    parts.push('')
  }

  if (newExpansions.length > 0) {
    parts.push('Expanded terms:')
    for (const es of newExpansions) {
      parts.push('- Context: ' + es.context)
      parts.push('  Term: "' + es.term + '"')
      if (es.answer) {
        parts.push('  Answer: ' + es.answer)
      }
      if (es.prompt) {
        const by = es.offered ? 'Offered by the assistant, and followed' : 'User asked'
        parts.push(`  ${by}: "${es.prompt}"`)
      }
    }
    parts.push('')
  }

  return { text: parts.join('\n'), keys, fresh, notes: options.replies ? notes : [], offered }
}

/** Conversations in one curator pass are set apart by this line. */
export const MATERIAL_SEPARATOR = '\n\n=====\n\n'

/** The curator's request, after its system prompt; what the user corrected by hand comes first. */
export function buildKbMemoryRequest(
  materialsText: string,
  corrections: readonly MemoryCorrection[] = []
): string {
  const corrected = correctionsMaterial(corrections)
  return [
    `Today is ${localDate(new Date())}.`,
    ...(corrected ? [corrected] : []),
    `Update the document base from these conversations, each set apart by a line of =====:\n\n${materialsText}`
  ].join('\n\n')
}
