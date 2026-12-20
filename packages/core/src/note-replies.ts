/**
 * The user's own notes on highlighted passages, and the curator's replies to them (T122, #188).
 *
 * A note lives on its highlight in the conversation (`TextHighlight.note`). The reply does not:
 * the daily dream writes it while the conversation may be open and saving, so replies are kept
 * apart, keyed by `noteId`, and found again from the conversation, the passage and the note. A
 * note the user edits has a new id, so its old reply no longer shows and the next dream reads
 * the note again ("editing a note asks again").
 */

/** How the note reads against the passage; only given when the reply has a clear verdict. */
export type NoteVerdict = 'holds' | 'partly' | 'misses'
export const NOTE_VERDICTS: readonly NoteVerdict[] = ['holds', 'partly', 'misses']

/** Longest stored note and reply: a note is a margin note, a reply two or three sentences. */
export const NOTE_LIMIT = 2000
export const REPLY_LIMIT = 1200

export interface NoteReply {
  /** `noteId` of the note it answers. */
  id: string
  conversationId: string
  /** The conversation's title when the reply was written, for the Explored list. */
  title: string
  passage: string
  note: string
  /** The question whose answer holds the passage. */
  question?: string
  reply: string
  verdict?: NoteVerdict
  /** ISO time the curator wrote it. */
  at: string
  /** ISO time the user first opened it; absent while it is new. */
  seenAt?: string
}

/** A short, stable digest (FNV-1a, 2 × 32 bits) that the app and the renderer both compute. */
function digest(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ text.length
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/** Text as a note's key reads it: whitespace runs as one space, ends trimmed. */
function plain(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The id of a note on `passage` in a conversation; a reply is stored under it. */
export function noteId(conversationId: string, passage: string, note: string): string {
  return 'n' + digest([conversationId, plain(passage), plain(note)].join('\u0000'))
}

/** A note as stored: trimmed and capped; empty means no note. */
export function cleanNote(note: string | undefined): string | undefined {
  const text = (note ?? '').trim().slice(0, NOTE_LIMIT)
  return text === '' ? undefined : text
}

/** Accepts only well-formed replies (load boundary); anything else is dropped. */
export function soundNoteReplies(raw: unknown): NoteReply[] {
  if (!Array.isArray(raw)) return []
  const replies: NoteReply[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const r = item as Record<string, unknown>
    const text = (key: string): string | undefined =>
      typeof r[key] === 'string' ? (r[key] as string) : undefined
    const id = text('id')
    const conversationId = text('conversationId')
    const reply = text('reply')?.trim()
    const at = text('at')
    if (!id || !conversationId || !reply || !at) continue
    const verdict = text('verdict')
    const question = text('question')
    const seenAt = text('seenAt')
    replies.push({
      id,
      conversationId,
      title: text('title') ?? '',
      passage: text('passage') ?? '',
      note: text('note') ?? '',
      ...(question ? { question } : {}),
      reply: reply.slice(0, REPLY_LIMIT),
      ...(verdict && (NOTE_VERDICTS as readonly string[]).includes(verdict)
        ? { verdict: verdict as NoteVerdict }
        : {}),
      at,
      ...(seenAt ? { seenAt } : {})
    })
  }
  return replies
}

/** Newest first, unread ones before those already read. */
export function sortNoteReplies(replies: readonly NoteReply[]): NoteReply[] {
  return [...replies].sort((a, b) => {
    if (!a.seenAt !== !b.seenAt) return a.seenAt ? 1 : -1
    return b.at.localeCompare(a.at)
  })
}

/** Stores `reply`, replacing an earlier reply to the same note. */
export function withNoteReply(replies: readonly NoteReply[], reply: NoteReply): NoteReply[] {
  return [reply, ...replies.filter((item) => item.id !== reply.id)]
}

/** Marks the replies with `ids` as read at `at`; ones already read keep their time. */
export function markNoteRepliesSeen(
  replies: readonly NoteReply[],
  ids: readonly string[],
  at: string
): NoteReply[] {
  const marked = new Set(ids)
  return replies.map((item) =>
    marked.has(item.id) && !item.seenAt ? { ...item, seenAt: at } : item
  )
}
