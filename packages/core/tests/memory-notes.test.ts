import { describe, expect, it } from 'vitest'
import {
  correctionOf,
  CORRECTIONS_LIMIT,
  correctionsMaterial,
  INBOX_NOTE_LIMIT,
  INBOX_PROMPT_CHARS,
  localDate,
  soundCorrections,
  soundNote,
  waitingNotes,
  withInboxNote
} from '../src/memory-notes'
import { buildKbMemoryRequest, materialDate } from '../src/dream-material'
import { buildMemoryPrompt, buildNotesInstruction, KB_MEMORY_SYSTEM_PROMPT } from '../src/prompts'

describe('the date a note carries', () => {
  it("is the user's day, also late in the evening", () => {
    expect(localDate(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05')
    const evening = new Date(2026, 11, 21, 23, 30)
    expect(materialDate(evening.toISOString())).toBe('2026-12-21')
    expect(materialDate('not a date')).toBe('not a date')
  })

  it('is told to the passes that write', () => {
    expect(buildNotesInstruction('RULES', '2026-12-22')).toContain('Today is 2026-12-22.')
    expect(buildKbMemoryRequest('MATERIAL')).toContain(`Today is ${localDate(new Date())}.`)
  })
})

describe('the inbox', () => {
  it('gets one dated line a note, starting over once a review has emptied it', () => {
    const first = withInboxNote('', 'Says "I already know FFT"', '2026-12-17')
    expect(first).toBe('# Inbox\n\n- 2026-12-17 · Says "I already know FFT"\n')
    expect(withInboxNote('# Inbox\n\nEmpty — all notes filed.\n', 'A note', '2026-12-17')).toBe(
      '# Inbox\n\n- 2026-12-17 · A note\n'
    )
    expect(withInboxNote(first, 'Wants the picture first', '2026-12-18')).toBe(
      first + '- 2026-12-18 · Wants the picture first\n'
    )
  })

  it('keeps what else is written there, and never says the same thing twice', () => {
    const inbox = '# Inbox\n\nSomething the user typed here.'
    const next = withInboxNote(inbox, 'A note', '2026-12-17')
    expect(next).toContain('Something the user typed here.\n- 2026-12-17 · A note\n')
    expect(withInboxNote(next, 'A note', '2026-12-18')).toBe(next)
    expect(withInboxNote(next, '  ', '2026-12-18')).toBe(next)
  })

  it('gives answers what is waiting, the newest when it is long, and nothing when it is empty', () => {
    expect(waitingNotes('')).toBe('')
    expect(waitingNotes('# Inbox\n\nEmpty — all notes filed.')).toBe('')
    expect(waitingNotes('# Inbox\n\n(empty)\n')).toBe('')
    expect(waitingNotes('# Inbox\n\n- 2026-12-17 · A note\n')).toBe('- 2026-12-17 · A note')
    const lines = Array.from({ length: 200 }, (_, n) => `- 2026-12-17 · note number ${n}`)
    const waiting = waitingNotes(['# Inbox', '', ...lines].join('\n'))
    expect(waiting.length).toBeLessThanOrEqual(INBOX_PROMPT_CHARS)
    expect(waiting.startsWith('- 2026-12-17')).toBe(true)
    expect(waiting.endsWith('note number 199')).toBe(true)
  })

  it('takes a note as one plain line of bounded length', () => {
    expect(soundNote('- two\n  lines ')).toBe('two lines')
    expect(soundNote(true)).toBe('')
    expect(soundNote('x'.repeat(900))).toHaveLength(INBOX_NOTE_LIMIT)
  })

  it('is named to every reader as the notes still waiting for the review', () => {
    for (const writer of ['assistant', 'notes', 'curator'] as const) {
      expect(buildMemoryPrompt('index.md', [], writer)).toContain('waiting in')
    }
  })
})

describe('what the user corrects by hand', () => {
  it('is the lines they took out and the lines they wrote', () => {
    const before = '# Learning\n\nNever tables.\nLikes graphs.\n'
    const after = '# Learning\n\nTables are fine for comparisons.\nLikes graphs.\n'
    expect(correctionOf('index-learning.md', before, after, '2026-12-22')).toEqual({
      path: 'index-learning.md',
      date: '2026-12-22',
      removed: 'Never tables.',
      added: 'Tables are fine for comparisons.'
    })
    expect(correctionOf('a.md', before, `${before}\n`, '2026-12-22')).toBeNull()
    expect(correctionOf('a.md', 'x\nx', 'x', '2026-12-22')).toMatchObject({ removed: 'x' })
  })

  it('reads as a deletion when the file is gone', () => {
    expect(correctionOf('exam.md', 'Failed the exam.\n', null, '2026-12-22')).toEqual({
      path: 'exam.md',
      date: '2026-12-22',
      removed: 'Failed the exam.',
      added: '',
      deleted: true
    })
  })

  it('comes before the conversations in what the dream reads', () => {
    const corrections = [
      { path: 'a.md', date: '2026-12-22', removed: 'Old\nrule', added: 'New rule' },
      { path: 'b.md', date: '2026-12-22', removed: 'Gone', added: '', deleted: true as const }
    ]
    const request = buildKbMemoryRequest('MATERIAL', corrections)
    expect(request.indexOf('Corrected by the user by hand')).toBeGreaterThan(-1)
    expect(request.indexOf('Corrected by the user by hand')).toBeLessThan(
      request.indexOf('MATERIAL')
    )
    expect(request).toContain('They took out:\n  > Old\n  > rule\n  They wrote:\n  > New rule')
    expect(request).toContain('b.md · deleted by the user\n  It said:\n  > Gone')
    expect(correctionsMaterial([])).toBe('')
    expect(buildKbMemoryRequest('MATERIAL')).not.toContain('Corrected by')
    expect(KB_MEMORY_SYSTEM_PROMPT).toContain('"Corrected by the user by hand"')
  })

  it('is read back only when well formed, the newest kept', () => {
    const one = { path: 'a.md', date: '2026-12-22', removed: 'x', added: '' }
    expect(soundCorrections([one, null, { path: 1 }, { ...one, deleted: 'yes' }])).toEqual([
      one,
      one
    ])
    expect(soundCorrections({})).toEqual([])
    const many = Array.from({ length: 60 }, (_, n) => ({ ...one, path: `${n}.md` }))
    expect(soundCorrections(many)).toHaveLength(CORRECTIONS_LIMIT)
    expect(soundCorrections(many).at(-1)?.path).toBe('59.md')
  })
})
