import { describe, expect, it } from 'vitest'
import type { ConversationRecord, Turn } from '../src/conversation'
import { buildConversationMaterial } from '../src/dream-material'
import {
  markNoteRepliesSeen,
  noteId,
  soundNoteReplies,
  sortNoteReplies,
  withNoteReply,
  type NoteReply
} from '../src/note-replies'
import {
  highlightAt,
  setHighlightNoteInTurns,
  soundHighlights,
  toggleHighlightInTurns,
  type ExpansionNode
} from '../src/rich-text'
import { transformInTurns } from '../src/transform'

const DATES = { createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T11:00:00.000Z' }
const ANSWER = 'Light reactions make ATP. The Calvin cycle then fixes carbon.'

function chat(turns: Turn[]): ConversationRecord {
  return {
    id: 'conv',
    title: 'Photosynthesis',
    ...DATES,
    kbFed: false,
    source: 'chat',
    state: { turns }
  }
}

const turns = (): Turn[] => [
  { id: 1, role: 'user', content: 'How does photosynthesis work?', expansions: [] },
  { id: 2, role: 'assistant', content: ANSWER, expansions: [] }
]

describe('notes on highlights (T122)', () => {
  it('sets, edits and clears the note of the highlight holding an offset', () => {
    const highlighted = toggleHighlightInTurns(turns(), 2, { start: 0, end: 25 })
    const noted = setHighlightNoteInTurns(highlighted, 2, 10, '  ATP comes first  ')
    expect(noted[1].highlights).toEqual([{ start: 0, end: 25, note: 'ATP comes first' }])
    const cleared = setHighlightNoteInTurns(noted, 2, 0, '   ')
    expect(cleared[1].highlights).toEqual([{ start: 0, end: 25 }])
    // No highlight there, or the same note: nothing changes.
    expect(setHighlightNoteInTurns(noted, 2, 40, 'x')).toBe(noted)
    expect(setHighlightNoteInTurns(noted, 2, 3, 'ATP comes first')).toBe(noted)
  })

  it('reaches a highlight in an expansion answer', () => {
    const node: ExpansionNode = {
      id: 7,
      start: 0,
      end: 5,
      originalText: 'Light',
      answer: 'Photons excite chlorophyll.',
      status: 'done',
      folded: false,
      children: [],
      highlights: [{ start: 0, end: 7 }]
    }
    const base = turns()
    base[1] = { ...base[1], expansions: [node] }
    const noted = setHighlightNoteInTurns(base, 2, 2, 'energy in', 7)
    expect(noted[1].expansions[0].highlights).toEqual([{ start: 0, end: 7, note: 'energy in' }])
  })

  it('keeps notes when highlights merge, and when they are sound', () => {
    expect(
      soundHighlights(
        [
          { start: 0, end: 10, note: 'one' },
          { start: 8, end: 20, note: 'two' },
          { start: 30, end: 40, note: 7 }
        ],
        50
      )
    ).toEqual([
      { start: 0, end: 20, note: 'one\n\ntwo' },
      { start: 30, end: 40 }
    ])
    expect(highlightAt([{ start: 4, end: 9 }], 9)).toBeUndefined()
  })

  it('keeps a note through a Transform of a passage beside it', () => {
    const base = turns()
    base[1] = { ...base[1], highlights: [{ start: 26, end: 61, note: 'carbon in' }] }
    const result = transformInTurns(
      base,
      { turnId: 2, start: 0, end: 25 },
      'Light reactions make ATP.',
      'Light makes ATP.',
      ''
    )
    expect(result?.turns[1].highlights).toEqual([{ start: 17, end: 52, note: 'carbon in' }])
  })

  it('gives the dream each new note with an id, and keeps plain highlights read before as read', () => {
    const plain = turns()
    plain[1] = { ...plain[1], highlights: [{ start: 0, end: 25 }] }
    const hash = (text: string): string => text
    const before = buildConversationMaterial(chat(plain), { hash })
    const noted = setHighlightNoteInTurns(plain, 2, 0, 'ATP before the Calvin cycle')
    // The plain highlight's key did not change with this feature.
    const again = buildConversationMaterial(chat(plain), { hash, reviewed: new Set(before.keys) })
    expect(again.fresh).toBe(false)

    const material = buildConversationMaterial(chat(noted), {
      hash,
      reviewed: new Set(before.keys),
      replies: true
    })
    const id = noteId('conv', 'Light reactions make ATP.', 'ATP before the Calvin cycle')
    expect(material.fresh).toBe(true)
    expect(material.notes).toEqual([
      {
        id,
        passage: 'Light reactions make ATP.',
        note: 'ATP before the Calvin cycle',
        question: 'How does photosynthesis work?'
      }
    ])
    expect(material.text).toContain(
      `Their note on it (note id ${id}): "ATP before the Calvin cycle"`
    )
    // Without replies (a manual re-analysis, the extension) the note is read but has no id.
    const read = buildConversationMaterial(chat(noted), { hash })
    expect(read.notes).toEqual([])
    expect(read.text).toContain('Their note on it: "ATP before the Calvin cycle"')
  })
})

describe('replies to notes', () => {
  const reply = (id: string, at: string, seenAt?: string): NoteReply => ({
    id,
    conversationId: 'conv',
    title: 'T',
    passage: 'p',
    note: 'n',
    reply: 'r',
    at,
    ...(seenAt ? { seenAt } : {})
  })

  it('ids a note by its conversation, passage and words, whitespace aside', () => {
    expect(noteId('c', 'a  passage', 'my note')).toBe(noteId('c', 'a passage ', ' my\nnote'))
    expect(noteId('c', 'a passage', 'my note')).not.toBe(noteId('c', 'a passage', 'my notes'))
    expect(noteId('c', 'a passage', 'my note')).not.toBe(noteId('d', 'a passage', 'my note'))
  })

  it('drops malformed replies and unknown verdicts', () => {
    const sound = soundNoteReplies([
      { ...reply('a', '2026-12-20'), verdict: 'holds' },
      { ...reply('b', '2026-12-20'), verdict: 'maybe' },
      { id: 'c' },
      null
    ])
    expect(sound.map((item) => [item.id, item.verdict])).toEqual([
      ['a', 'holds'],
      ['b', undefined]
    ])
  })

  it('puts unread replies first, newest first, and replaces a reply to the same note', () => {
    const list = [
      reply('old', '2026-12-18'),
      reply('read', '2026-12-20', '2026-12-20'),
      reply('new', '2026-12-19')
    ]
    expect(sortNoteReplies(list).map((item) => item.id)).toEqual(['new', 'old', 'read'])
    const replaced = withNoteReply(list, { ...reply('old', '2026-12-21'), reply: 'again' })
    expect(replaced.filter((item) => item.id === 'old')).toHaveLength(1)
    expect(replaced[0].reply).toBe('again')
    const seen = markNoteRepliesSeen(list, ['old', 'read'], '2026-12-22')
    expect(seen.map((item) => item.seenAt)).toEqual(['2026-12-22', '2026-12-20', undefined])
  })
})
