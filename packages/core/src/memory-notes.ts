/**
 * What reaches the document base between two dreams (T91), without a request of its own: the line
 * the pass after an answer keeps about the user, in the root inbox, and what the user changed by
 * hand on the Memory page, for the next dream to respect. Pure; the apps own the files.
 */

/** The date on the user's own clock, `YYYY-MM-DD`: an evening is not tomorrow, as in UTC. */
export function localDate(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/* ---- The inbox ---- */

export const INBOX_NOTE_LIMIT = 400
/** What every answer is given of the inbox, newest kept: a day's notes are a few lines. */
export const INBOX_PROMPT_CHARS = 3000

const INBOX_HEADING = '# Inbox'
/** How a review words an inbox it has emptied. */
const EMPTY_INBOX =
  /^\W*(empty|nothing|no (new |pending |open )?(notes|entries|items)|all notes)\b/i

/** The inbox without its heading, or '' when it only says that it is empty. */
function inboxBody(content: string): string {
  const lines = content.split('\n').filter((line) => !/^#\s/.test(line))
  const body = lines.join('\n').trim()
  return body.split('\n').every((line) => line.trim() === '' || EMPTY_INBOX.test(line)) ? '' : body
}

/** The notes waiting for the next review, as every answer reads them; '' when there are none. */
export function waitingNotes(inbox: string): string {
  const body = inboxBody(inbox)
  if (body.length <= INBOX_PROMPT_CHARS) return body
  const cut = body.slice(-INBOX_PROMPT_CHARS)
  return cut.slice(cut.indexOf('\n') + 1)
}

/** One line of plain text, or '' when the model gave no usable note. */
export function soundNote(value: unknown): string {
  if (typeof value !== 'string') return ''
  const note = value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-*•]\s+/, '')
  return note.length > INBOX_NOTE_LIMIT ? `${note.slice(0, INBOX_NOTE_LIMIT - 1)}…` : note
}

/** The inbox with one more dated note; unchanged when it already holds the same one. */
export function withInboxNote(inbox: string, note: string, date: string): string {
  const line = soundNote(note)
  if (line === '' || inbox.includes(line)) return inbox
  const entry = `- ${date} · ${line}\n`
  if (inboxBody(inbox) === '') return `${INBOX_HEADING}\n\n${entry}`
  return `${inbox.trimEnd()}\n${entry}`
}

/* ---- What the user changed by hand ---- */

export interface MemoryCorrection {
  path: string
  /** The date on the user's clock. */
  date: string
  /** Lines they took out, and lines they wrote. */
  removed: string
  added: string
  /** They deleted the whole file; `removed` is what it said. */
  deleted?: true
}

const CORRECTION_CHARS = 1500
/** Kept while no dream runs; the oldest go first. */
export const CORRECTIONS_LIMIT = 40

function clip(text: string): string {
  return text.length > CORRECTION_CHARS ? `${text.slice(0, CORRECTION_CHARS)}…` : text
}

/** The lines of `text` that `other` does not have, each counted once per time it appears. */
function linesOnlyIn(text: string, other: string): string {
  const rest = new Map<string, number>()
  for (const line of other.split('\n')) rest.set(line.trim(), (rest.get(line.trim()) ?? 0) + 1)
  const only = text.split('\n').filter((line) => {
    const key = line.trim()
    if (key === '') return false
    const left = rest.get(key) ?? 0
    if (left > 0) rest.set(key, left - 1)
    return left === 0
  })
  return clip(only.join('\n'))
}

/** What a save or a delete (`after` null) on the Memory page changed; null when nothing did. */
export function correctionOf(
  path: string,
  before: string,
  after: string | null,
  date: string
): MemoryCorrection | null {
  if (after === null) {
    return { path, date, removed: clip(before.trim()), added: '', deleted: true }
  }
  const removed = linesOnlyIn(before, after)
  const added = linesOnlyIn(after, before)
  return removed === '' && added === '' ? null : { path, date, removed, added }
}

/** Accepts only well-formed corrections (load boundary), the newest `CORRECTIONS_LIMIT`. */
export function soundCorrections(raw: unknown): MemoryCorrection[] {
  if (!Array.isArray(raw)) return []
  const sound: MemoryCorrection[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const { path, date, removed, added, deleted } = item as Record<string, unknown>
    if (typeof path !== 'string' || typeof date !== 'string') continue
    if (typeof removed !== 'string' || typeof added !== 'string') continue
    sound.push({ path, date, removed, added, ...(deleted === true ? { deleted } : {}) })
  }
  return sound.slice(-CORRECTIONS_LIMIT)
}

/** The corrections as the dream reads them, ahead of the conversations; '' when there are none. */
export function correctionsMaterial(corrections: readonly MemoryCorrection[]): string {
  if (corrections.length === 0) return ''
  const quoted = (text: string): string => text.replace(/^/gm, '  > ')
  const parts = corrections.flatMap(({ path, date, removed, added, deleted }) => [
    `- ${date} · ${path}${deleted ? ' · deleted by the user' : ''}`,
    ...(removed ? [deleted ? '  It said:' : '  They took out:', quoted(removed)] : []),
    ...(added ? ['  They wrote:', quoted(added)] : [])
  ])
  return ['Corrected by the user by hand:', ...parts].join('\n')
}
