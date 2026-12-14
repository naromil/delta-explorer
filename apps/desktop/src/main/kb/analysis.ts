import { createHash } from 'crypto'
import { buildKbMemorySystemPrompt } from '@delta/core/prompts'
import { normalizeCanvasLayout } from '@delta/core/canvas'
import type { CanvasRecord, ConversationRecord, Turn } from '@delta/core/conversation'
import type { ExpansionNode } from '@delta/core/rich-text'
import { highlightedPassages } from '@delta/core/rich-text'
import { guidanceOutcomes } from '@delta/core/guidance'
import type { TransformNote } from '@delta/core/rich-text'
import { transformNotesIn } from '@delta/core/transform'
import type { ProviderMessage } from '../provider'

const ANSWER_LIMIT = 300

/**
 * What the dream has read of a conversation (T91): one key per exchange, expanded term,
 * highlight, answered mark and transform, from its content, so an item the user changed counts
 * as new again and the stored keys never depend on ids or order.
 */
function keyOf(...parts: Array<string | undefined>): string {
  return createHash('sha1')
    .update(parts.map((part) => part ?? '').join('\u0000'))
    .digest('hex')
    .slice(0, 16)
}

/** One question and its answer. `parentId` is the exchange whose history it continues. */
interface Exchange {
  id: string
  parentId?: string
  question?: Turn
  answer?: Turn
}

/** A run of exchanges with no fork inside it; a fork always starts new threads at its end. */
interface Thread {
  number: number
  continues?: number
  exchanges: Exchange[]
}

function clipAnswer(text: string): string {
  const answer = text.trim()
  return answer.length > ANSWER_LIMIT ? answer.slice(0, ANSWER_LIMIT) + '...' : answer
}

function collectExpansionContexts(
  source: string,
  nodes: ExpansionNode[],
  result: Array<{ term: string; prompt?: string; context: string; answer: string }>
): void {
  for (const node of nodes) {
    const before = source.slice(Math.max(0, node.start - 80), node.start)
    const after = source.slice(node.end, node.end + 80)
    result.push({
      term: node.originalText,
      prompt: node.prompt,
      context: (before + node.originalText + after).trim(),
      answer: clipAnswer(node.answer)
    })
    collectExpansionContexts(node.answer, node.children, result)
  }
}

/** A highlighted passage and the question whose answer holds it. */
interface HighlightSummary {
  passage: string
  question?: string
}

const HIGHLIGHT_LIMIT = 600

function collectHighlights(
  question: string | undefined,
  source: string,
  highlights: Turn['highlights'],
  nodes: ExpansionNode[],
  result: HighlightSummary[]
): void {
  for (const passage of highlightedPassages(source, highlights)) {
    const clipped =
      passage.length > HIGHLIGHT_LIMIT ? passage.slice(0, HIGHLIGHT_LIMIT) + '...' : passage
    result.push({ passage: clipped, ...(question ? { question } : {}) })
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

/** A canvas keeps its turns in creation order, so only its cards say what follows what. */
function canvasExchanges(record: CanvasRecord): Exchange[] {
  const { turns } = record.state
  const { cards } = normalizeCanvasLayout(record.canvas, turns)
  const placed = new Set<number>()
  const exchanges: Exchange[] = []
  for (const card of cards) {
    if (card.kind !== 'message') continue
    placed.add(card.userTurnId).add(card.turnId)
    exchanges.push({
      id: card.id,
      parentId: card.parentId,
      question: turns.find((turn) => turn.id === card.userTurnId),
      answer: turns.find((turn) => turn.id === card.turnId)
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

function exchangeKey({ question, answer }: Exchange): string {
  return keyOf('exchange', question?.content, answer && !answer.error ? answer.content : '')
}

function exchangeLines({ question, answer }: Exchange): string[] {
  const asked = question?.content.trim()
  // A failed turn stores error text for the UI; it is not something the assistant said.
  const answered = answer && !answer.error ? clipAnswer(answer.content) : ''
  const lines: string[] = []
  if (asked) lines.push('- User: ' + asked)
  if (answered) lines.push((asked ? '  ' : '- ') + 'Assistant: ' + answered)
  return lines
}

function threadHeader(thread: Thread): string {
  const continues = thread.continues === undefined ? '' : ` (continues Thread ${thread.continues})`
  return `Thread ${thread.number}${continues}:`
}

/** One conversation as the curator reads it, and the keys of everything in it (T91). */
export interface ConversationMaterial {
  text: string
  /** Every item's key, read now or before: what to store once the pass has read it. */
  keys: string[]
  /** Whether anything in it was not reviewed before; without, there is nothing to read. */
  fresh: boolean
}

export interface MaterialOptions {
  beliefs?: boolean
  /** Keys reviewed by an earlier dream: those items are left out. Absent means read it all. */
  reviewed?: ReadonlySet<string>
}

/**
 * Builds the curator's material for one conversation. With `reviewed`, only what is new since
 * the last dream goes in (T91: each conversation is read once, only what is new since its last
 * pass); a thread's earlier, reviewed exchanges are counted rather than repeated.
 */
export function buildConversationMaterial(
  record: ConversationRecord,
  options: MaterialOptions = {}
): ConversationMaterial {
  const keys: string[] = []
  let fresh = false
  /** Records the item's key; true when it is to be listed. */
  const take = (key: string): boolean => {
    keys.push(key)
    if (options.reviewed?.has(key)) return false
    fresh = true
    return true
  }
  const partial = (options.reviewed?.size ?? 0) > 0
  const parts: string[] = [
    `Title: ${record.title}`,
    `Date: ${record.updatedAt}`,
    `Source: ${record.source}`,
    // Belief notes cite the conversation each quote comes from.
    ...(options.beliefs ? [`Conversation id: ${record.id}`] : []),
    ...(partial ? ['Reviewed before: only what is new since then is listed.'] : []),
    '---'
  ]

  const threads = splitIntoThreads(conversationExchanges(record))
  const questionLines: string[] = []
  const expansionSummaries: Array<{
    term: string
    prompt?: string
    context: string
    answer: string
  }> = []
  const highlights: HighlightSummary[] = []
  const guidance: GuidanceSummary[] = []
  const transforms: TransformNote[] = []

  for (const thread of threads) {
    const lines: string[] = []
    let skipped = 0
    for (const exchange of thread.exchanges) {
      if (take(exchangeKey(exchange))) {
        if (skipped > 0) {
          lines.push(`- (${skipped} earlier exchange${skipped === 1 ? '' : 's'} reviewed before)`)
          skipped = 0
        }
        lines.push(...exchangeLines(exchange))
      } else {
        skipped++
      }
      for (const turn of [exchange.question, exchange.answer]) {
        if (turn) collectExpansionContexts(turn.content, turn.expansions, expansionSummaries)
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

  const newHighlights = highlights.filter((item) =>
    take(keyOf('highlight', item.passage, item.question))
  )
  const newTransforms = transforms.filter((item) =>
    take(keyOf('transform', item.passage, item.instruction))
  )
  const newGuidance = guidance.filter((item) =>
    take(keyOf('mark', item.status, item.kind, item.passage, item.belief))
  )
  const newExpansions = expansionSummaries.filter((item) =>
    take(keyOf('expansion', item.term, item.prompt, item.context, item.answer))
  )

  if (questionLines.length > 0) {
    parts.push('Questions:', ...questionLines, '')
  }

  if (newHighlights.length > 0) {
    parts.push('Highlighted by the user (what they marked as important or useful):')
    for (const item of newHighlights) {
      parts.push('- "' + item.passage + '"')
      if (item.question) parts.push('  In the answer to: ' + clipAnswer(item.question))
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
        `- ${item.status === 'expanded' ? 'Expanded' : 'Silenced'} (${kind}${belief}): "${item.passage}"`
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
        parts.push('  User asked: "' + es.prompt + '"')
      }
    }
    parts.push('')
  }

  return { text: parts.join('\n'), keys, fresh }
}

/** All of one conversation, as a manual re-analysis reads it. */
export function buildSingleMaterial(
  record: ConversationRecord,
  options: { beliefs?: boolean } = {}
): string {
  return buildConversationMaterial(record, options).text
}

/** Conversations in one curator pass are set apart by this line. */
export const MATERIAL_SEPARATOR = '\n\n=====\n\n'

export function buildKbMemoryMessages(materialsText: string, beliefs = false): ProviderMessage[] {
  return [
    { role: 'system', content: buildKbMemorySystemPrompt(beliefs) },
    {
      role: 'user',
      content: `Update the document base from these conversations, each set apart by a line of =====:\n\n${materialsText}`
    }
  ]
}
