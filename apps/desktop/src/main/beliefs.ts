import type { ConversationRecord } from '@delta/core/conversation'
import { localDate } from '@delta/core/memory-notes'
import type { ExpansionNode, GuidanceMark } from '@delta/core/rich-text'
import { normalizeCanvasLayout } from '@delta/core/canvas'
import { offeredByMark } from '@delta/core/guidance'
import type { ProviderMessage } from '@delta/core/messages'
import type { BeliefNote, BeliefOutcome } from '@delta/core/beliefs'
import {
  appendBeliefFeedback,
  beliefExcerpts,
  beliefFeedbackLine,
  isBeliefPath,
  matchBeliefs,
  parseBeliefNote,
  quoteIsTheirs,
  splitBeliefRef
} from '@delta/core/beliefs'
import { loadAppSettings } from './config'
import { loadConversation } from './conversations'
import { broadcastMemoryUpdated } from './memory/tools'
import {
  MAX_MEMORY_FILE_CHARS,
  memoriesDir,
  memoryFiles,
  readMemory,
  writeMemory
} from './memory/store'

/* ---- Belief notes (#129, behind Settings → General → Belief notes) ----
 * The curator writes them in `beliefs/`; here the guidance pass reads the ones on an answer's
 * subjects, and Expand or Silence on a Delta mark that named one adds a dated line to it.
 * Nothing here leaves the machine except, while the switch is on, the excerpts in the guidance
 * request to the user's own Assistant model, like the auto-loaded notes already are.
 */

/** Belief files read per guidance pass, at most. */
const MAX_BELIEF_FILES = 60
/** Beliefs whose quotes are checked against their conversations, per pass. */
const MAX_CHECKED = 12
const PASSAGE_LIMIT = 300

export function beliefNotesOn(): boolean {
  return loadAppSettings().beliefNotes
}

/** Every belief in `beliefs/`, index files left out; an unreadable file is skipped. */
export function readBeliefNotes(root: string): BeliefNote[] {
  const paths = memoryFiles(root)
    .map((file) => file.path)
    .filter((path) => isBeliefPath(path) && !/(^|\/)index\.md$/i.test(path))
    .slice(0, MAX_BELIEF_FILES)
  return paths.flatMap((path) => {
    try {
      return parseBeliefNote(path, readMemory(root, path))
    } catch {
      return []
    }
  })
}

function collectPrompts(
  nodes: ExpansionNode[],
  marks: GuidanceMark[] | undefined,
  texts: string[]
): void {
  for (const node of nodes) {
    if (node.prompt?.trim() && !offeredByMark(marks, node.prompt)) texts.push(node.prompt)
    collectPrompts(node.children, node.marks, texts)
  }
}

/** The questions the model wrote for cards it added itself, by turn. */
function addedQuestions(record: ConversationRecord): Set<number> {
  if (record.source !== 'canvas') return new Set()
  const { cards } = normalizeCanvasLayout(record.canvas, record.state.turns)
  return new Set(
    cards.flatMap((card) => (card.kind === 'message' && card.spawned ? [card.userTurnId] : []))
  )
}

/**
 * What the user wrote in a conversation: their messages and the questions they typed on terms,
 * never a question a mark offered or one on a card the model added.
 */
export function userTextsOf(record: ConversationRecord): string[] {
  const texts: string[] = []
  const added = addedQuestions(record)
  for (const turn of record.state.turns) {
    if (turn.role === 'user' && turn.content.trim() && !added.has(turn.id)) texts.push(turn.content)
    collectPrompts(turn.expansions, turn.marks, texts)
  }
  return texts
}

/**
 * The beliefs with only the quotes that are word for word in what the user wrote in the
 * conversation each cites. A belief left with none is dropped: a curator that paraphrased, or
 * a conversation since deleted, is never shown as the user's words.
 */
export async function verifiedBeliefs(notes: BeliefNote[]): Promise<BeliefNote[]> {
  const texts = new Map<string, Promise<string[]>>()
  const textsOf = (id: string): Promise<string[]> => {
    let found = texts.get(id)
    if (!found) {
      found = loadConversation(id).then(
        (record) => (record ? userTextsOf(record) : []),
        () => []
      )
      texts.set(id, found)
    }
    return found
  }
  const verified: BeliefNote[] = []
  for (const note of notes) {
    const evidence: BeliefNote['evidence'] = []
    for (const item of note.evidence) {
      if (quoteIsTheirs(item.quote, await textsOf(item.conversationId))) evidence.push(item)
    }
    if (evidence.length > 0) verified.push({ ...note, evidence })
  }
  return verified
}

/** The text an answer is about, for matching: the question and the answer that ends `messages`. */
function subjectText(messages: ProviderMessage[]): string {
  const answer = messages.at(-1)?.content ?? ''
  const question = [...messages].reverse().find((message) => message.role === 'user')?.content ?? ''
  return `${question}\n${answer}`
}

/**
 * The beliefs the guidance pass may push against, on the subjects of the answer ending
 * `messages`, within the token budget. Never throws: with none, the pass is as before.
 */
export async function beliefsForGuidance(
  messages: ProviderMessage[]
): Promise<{ text: string; offered: BeliefNote[] }> {
  try {
    const matched = matchBeliefs(readBeliefNotes(memoriesDir()), subjectText(messages))
    if (matched.length === 0) return { text: '', offered: [] }
    return beliefExcerpts(await verifiedBeliefs(matched.slice(0, MAX_CHECKED)))
  } catch (err) {
    console.warn('Belief notes are unavailable for guidance:', err)
    return { text: '', offered: [] }
  }
}

/**
 * Expand or Silence on a Delta mark that named a belief: a dated line under the belief's
 * `Feedback:`, so the curator can tell a push that landed from a misattribution. `false` when
 * the switch is off, the payload is not sound or the belief is gone. Never throws.
 */
export function recordBeliefFeedback(raw: unknown, now = new Date()): boolean {
  try {
    if (!beliefNotesOn()) return false
    if (typeof raw !== 'object' || raw === null) return false
    const { ref, outcome, passage } = raw as Record<string, unknown>
    if (typeof ref !== 'string' || typeof passage !== 'string') return false
    if (outcome !== 'expanded' && outcome !== 'silenced') return false
    const target = splitBeliefRef(ref)
    if (!target) return false
    const root = memoriesDir()
    const line = beliefFeedbackLine(
      localDate(now),
      outcome satisfies BeliefOutcome,
      passage.slice(0, PASSAGE_LIMIT)
    )
    const content = readMemory(root, target.path)
    // A file over the limit reads cut; writing it back would lose its end.
    if (content.length > MAX_MEMORY_FILE_CHARS) return false
    const updated = appendBeliefFeedback(content, target.id, line)
    if (updated === null) return false
    writeMemory(root, target.path, updated)
    broadcastMemoryUpdated()
    return true
  } catch (err) {
    console.warn('Could not record feedback on a belief:', err)
    return false
  }
}
