/**
 * Belief notes (proposal #129, an experiment behind a Settings switch): what the user said they
 * expect or believe, and predictions of theirs that turned out wrong, so a Delta mark can push
 * against this user's own position instead of a typical reader's.
 *
 * The curator writes them in `beliefs/` of the document base, in the format `BELIEF_NOTE_FORMAT`
 * teaches (`prompts.ts`). Everything here is pure: the notes are model-written, so they are
 * parsed leniently and distrusted. A belief is only ever shown with the user's own quoted words,
 * copied from the note by the app; the model that places marks names a belief by its id alone.
 */
import type { GuidanceBelief } from './rich-text'
import type { GuidanceProposal } from './guidance'
import { estimateTokens } from './context-budget'

/** The folder of the document base that holds belief notes. */
export const BELIEFS_DIR = 'beliefs'
/** How much of the guidance request the beliefs may take, in tokens (`estimateTokens`). */
export const BELIEF_TOKEN_BUDGET = 400
/** At most this many beliefs go to one guidance pass, however short they are. */
export const BELIEF_EXCERPT_LIMIT = 5
/** Quotes kept per belief in a guidance request: the newest ones. */
const QUOTES_PER_BELIEF = 2
const QUOTE_LIMIT = 300
const ID_LIMIT = 80
const REF_LIMIT = 200
const INFERRED_LIMIT = 300

/** One time the user said it, in their own words, and where. */
export interface BeliefEvidence {
  /** `YYYY-MM-DD`. */
  date: string
  kind: 'said' | 'predicted'
  quote: string
  conversationId: string
}

/** One `## belief: <id>` section of a note. */
export interface BeliefNote {
  /** `beliefs/<file>.md#<id>`. */
  ref: string
  path: string
  id: string
  /** The inference on top, in the curator's words; never shown as the user's. */
  inferred: string
  /** The subjects it bears on, lower-cased, for matching an answer. */
  subjects: string[]
  /** Newest first. */
  evidence: BeliefEvidence[]
}

/** Whether a document-base path lies in the beliefs folder (any case: some disks ignore it). */
export function isBeliefPath(relative: string): boolean {
  const first = relative.replace(/^(\.\/)+/, '').split('/')[0]
  return first.toLowerCase() === BELIEFS_DIR
}

const SECTION = /^##\s*belief:\s*(.+?)\s*$/i
const FIELD = /^\s*(inferred|bears on)\s*:\s*(.*)$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
/**
 * `- 2026-11-28 · said · "their words" · conversation <id>`; `predicted` for a prediction that
 * went wrong. `|` may stand for `·`, and curly quotes for straight ones.
 */
const EVIDENCE =
  /^\s*[-*]\s*(\d{4}-\d{2}-\d{2})\s*[·|]\s*(said|predicted)\b[^·|]*[·|]\s*["“](.+)["”]\s*[·|]\s*conversation\s+(\S+?)[\s.,;)]*(?:\s.*)?$/i

/** A belief id as it may stand in a ref: lower-case words joined by hyphens. */
export function beliefIdOf(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ID_LIMIT)
}

function oneLine(text: string, limit: number): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, limit)
}

/**
 * The beliefs in one note at `path`. A section without an id, an inference or one readable
 * quote is skipped: a belief is never shown without the user's own words.
 */
export function parseBeliefNote(path: string, content: string): BeliefNote[] {
  const notes: BeliefNote[] = []
  let current: (BeliefNote & { feedback: boolean }) | null = null
  const close = (): void => {
    if (current && current.id && current.inferred && current.evidence.length > 0) {
      current.evidence.sort((a, b) => b.date.localeCompare(a.date))
      const { feedback: _feedback, ...note } = current
      void _feedback
      if (!notes.some((item) => item.id === note.id)) notes.push(note)
    }
    current = null
  }
  for (const line of content.split('\n')) {
    const section = SECTION.exec(line)
    if (section) {
      close()
      const id = beliefIdOf(section[1])
      current = {
        ref: `${path}#${id}`.slice(0, REF_LIMIT),
        path,
        id,
        inferred: '',
        subjects: [],
        evidence: [],
        feedback: false
      }
      continue
    }
    if (/^#{1,2}\s/.test(line)) {
      close()
      continue
    }
    if (!current) continue
    if (/^\s*feedback\s*:/i.test(line)) {
      current.feedback = true
      continue
    }
    // The curator adds a later quote at the end of the section, which may be below the app's
    // Feedback list: an `Evidence:` line or a quote ends that list, since no feedback line
    // is `said` or `predicted`.
    if (/^\s*evidence\s*:/i.test(line)) {
      current.feedback = false
      continue
    }
    const evidence = EVIDENCE.exec(line)
    if (current.feedback && !evidence) continue
    current.feedback = false
    const field = evidence ? null : FIELD.exec(line)
    if (field) {
      if (field[1].toLowerCase() === 'inferred')
        current.inferred = oneLine(field[2], INFERRED_LIMIT)
      else
        current.subjects = field[2]
          .split(/[,;]/)
          .map((subject) => oneLine(subject, 80).toLowerCase())
          .filter((subject) => subject !== '')
      continue
    }
    if (!evidence) continue
    const [, date, kind, quote, conversationId] = evidence
    const words = oneLine(quote, QUOTE_LIMIT + 1)
    if (!DATE.test(date) || !CONVERSATION_ID.test(conversationId) || words === '') continue
    if (words.length > QUOTE_LIMIT) continue
    current.evidence.push({
      date,
      kind: kind.toLowerCase() === 'predicted' ? 'predicted' : 'said',
      quote: words,
      conversationId
    })
  }
  close()
  return notes
}

/* ---- Matching an answer's subjects ---- */

/** Too common to tell one subject from another. */
const STOP_WORDS = new Set(
  'the a an and or of to in on for with by at from as is are be it its this that these those their how what why when which who into about over under than then there'.split(
    ' '
  )
)

/** The words of `text`, lower-cased, letters and digits of any script. */
export function subjectWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 2 && !STOP_WORDS.has(word))
  )
}

/** One spelling for a word and its plural: enzymes and enzyme, theories and theory. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 4 && /(sses|xes|ches|shes)$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1)
  return word
}

/**
 * How many of the belief's subjects the text is about: a subject counts when every one of its
 * words appears in the text (plural or not). Zero means the belief is off the subject.
 */
export function beliefSubjectScore(note: BeliefNote, words: Set<string>): number {
  const stems = new Set([...words].map(stem))
  let score = 0
  for (const subject of note.subjects) {
    const parts = [...subjectWords(subject)]
    if (parts.length > 0 && parts.every((part) => stems.has(stem(part)))) score++
  }
  return score
}

/** The beliefs on the text's subjects, best match first, then the most recently said. */
export function matchBeliefs(notes: BeliefNote[], text: string): BeliefNote[] {
  const words = subjectWords(text)
  return notes
    .map((note) => ({ note, score: beliefSubjectScore(note, words) }))
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.note.evidence[0]?.date ?? '').localeCompare(a.note.evidence[0]?.date ?? '')
    )
    .map((item) => item.note)
}

/* ---- What the guidance pass reads ---- */

function excerptOf(note: BeliefNote): string {
  const quotes = note.evidence
    .slice(0, QUOTES_PER_BELIEF)
    .map(
      (item) =>
        `  - ${item.kind === 'predicted' ? 'predicted, and was wrong' : 'said'} on ${item.date}: "${item.quote}"`
    )
  return [`- id: ${note.id}`, `  inferred: ${note.inferred}`, ...quotes].join('\n')
}

/**
 * The beliefs that fit `budget` tokens, in order, at most `BELIEF_EXCERPT_LIMIT`, as the text
 * the guidance instruction carries. A belief that does not fit is skipped, not cut.
 */
export function beliefExcerpts(
  notes: BeliefNote[],
  budget = BELIEF_TOKEN_BUDGET
): { text: string; offered: BeliefNote[] } {
  const offered: BeliefNote[] = []
  const parts: string[] = []
  let used = 0
  for (const note of notes) {
    if (offered.length >= BELIEF_EXCERPT_LIMIT) break
    if (offered.some((item) => item.id === note.id)) continue
    const excerpt = excerptOf(note)
    const cost = estimateTokens(excerpt)
    if (used + cost > budget) continue
    used += cost
    offered.push(note)
    parts.push(excerpt)
  }
  return { text: parts.join('\n'), offered }
}

/** What a mark carries of the belief it pushes against: the newest quote, verbatim. */
export function guidanceBeliefOf(note: BeliefNote): GuidanceBelief {
  const [newest] = note.evidence
  return { ref: note.ref, quote: newest.quote, date: newest.date, kind: newest.kind }
}

/**
 * Proposals as the renderer receives them: a conflict that named an offered belief carries its
 * quote and date copied from the note; any other id, or one on a gray area, is dropped.
 */
export function resolveProposalBeliefs(
  proposals: GuidanceProposal[],
  offered: BeliefNote[]
): GuidanceProposal[] {
  return proposals.map((proposal) => {
    const { beliefId, ...rest } = proposal
    delete rest.belief
    const note =
      proposal.kind === 'conflict' && beliefId
        ? offered.find((item) => item.id === beliefId)
        : undefined
    return note ? { ...rest, belief: guidanceBeliefOf(note) } : rest
  })
}

/** A stored or received belief on a mark, if every field is sound; anything else is none. */
export function soundGuidanceBelief(raw: unknown): GuidanceBelief | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const value = raw as Record<string, unknown>
  const { ref, quote, date, kind } = value
  if (typeof ref !== 'string' || ref.length > REF_LIMIT || !isBeliefPath(ref)) return undefined
  if (!/^[^#]+\.md#[a-z0-9-]+$/i.test(ref)) return undefined
  if (typeof quote !== 'string' || quote.trim() === '' || quote.length > QUOTE_LIMIT)
    return undefined
  if (typeof date !== 'string' || !DATE.test(date)) return undefined
  if (kind !== 'said' && kind !== 'predicted') return undefined
  return { ref, quote, date, kind }
}

/** The line a Delta mark's hover bar shows for its belief, e.g. You said "…" on 11-28. */
export function beliefHoverLine(belief: GuidanceBelief): string {
  const verb = belief.kind === 'predicted' ? 'You predicted' : 'You said'
  return `${verb} “${belief.quote}” on ${belief.date.slice(5)}`
}

/* ---- Learning from Expand and Silence ---- */

export type BeliefOutcome = 'expanded' | 'silenced'

/** The dated line Expand or Silence on a mark adds under the belief's `Feedback:`. */
export function beliefFeedbackLine(date: string, outcome: BeliefOutcome, passage: string): string {
  const words = oneLine(passage, 120).replace(/"/g, "'")
  return outcome === 'expanded'
    ? `- ${date} · expanded · Delta mark on "${words}": the push landed`
    : `- ${date} · silenced · Delta mark on "${words}": not relevant, or the belief is misattributed`
}

/**
 * The note with `line` appended to the `Feedback:` list of belief `id`, the list created at the
 * end of the section when it has none. `null` when the note has no such belief.
 */
export function appendBeliefFeedback(content: string, id: string, line: string): string | null {
  const lines = content.split('\n')
  const start = lines.findIndex((item) => {
    const section = SECTION.exec(item)
    return section !== null && beliefIdOf(section[1]) === id
  })
  if (start < 0) return null
  let end = lines.length
  for (let index = start + 1; index < lines.length; index++) {
    if (/^#{1,2}\s/.test(lines[index])) {
      end = index
      break
    }
  }
  const feedback = lines.findIndex(
    (item, index) => index > start && index < end && /^\s*feedback\s*:/i.test(item)
  )
  if (feedback >= 0) {
    // After the list's last line, so a quote the curator added below it stays evidence.
    let after = feedback + 1
    while (after < end && /^\s*[-*]\s/.test(lines[after]) && !EVIDENCE.test(lines[after])) after++
    return [...lines.slice(0, after), line, ...lines.slice(after)].join('\n')
  }
  // The section's last line that is not blank: the new list goes right after it.
  let last = end - 1
  while (last > start && lines[last].trim() === '') last--
  return [...lines.slice(0, last + 1), 'Feedback:', line, ...lines.slice(last + 1)].join('\n')
}

/** Splits a ref into the note's path and the belief's id; `null` for anything else. */
export function splitBeliefRef(ref: string): { path: string; id: string } | null {
  const sound = soundGuidanceBelief({ ref, quote: '-', date: '2000-01-01', kind: 'said' })
  if (!sound) return null
  const hash = ref.lastIndexOf('#')
  return { path: ref.slice(0, hash), id: ref.slice(hash + 1) }
}

/** Text normalized for checking a quote against what the user wrote: case, spaces, quote marks. */
export function quoteKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”„"«»]/g, '"')
    .replace(/[‘’`]/g, "'")
    .replace(/[\s*_]+/g, ' ')
    .trim()
}

/** Whether `quote` is word for word in one of the user's own texts (their messages, questions). */
export function quoteIsTheirs(quote: string, userTexts: string[]): boolean {
  const key = quoteKey(quote)
    .replace(/[.…]+$/, '')
    .trim()
  if (key === '') return false
  return userTexts.some((text) => quoteKey(text).includes(key))
}
