import { describe, expect, it } from 'vitest'
import {
  MAX_COPIED_CHARS,
  MAX_COPIED_TOTAL_CHARS,
  MAX_MATERIALS,
  dropQuestion,
  materialIds,
  soundMaterials,
  withCopiedFiles,
  withMaterials,
  withoutMaterial
} from '../src/materials'
import type { MaterialRef } from '../src/materials'
import { linearRecordOf, linearStateOf, migrateConversationRecord } from '../src/conversation'
import type { ConversationRecord } from '../src/conversation'

const pdf: MaterialRef = { id: 'a', name: 'ch3.pdf', kind: 'file' }
const notes: MaterialRef = { id: 'b', name: 'notes', kind: 'folder' }
const slides: MaterialRef = { id: 'c', name: 'slides.pdf', kind: 'file' }

describe('conversation materials (T77)', () => {
  it('keeps only well-formed items, one per id', () => {
    expect(soundMaterials(undefined)).toEqual([])
    expect(
      soundMaterials([pdf, { ...pdf, name: 'again' }, { id: 'x', name: '', kind: 'file' }, 7])
    ).toEqual([pdf])
    expect(soundMaterials([{ id: 'x', name: 'n', kind: 'link' }])).toEqual([])
  })

  it('adds at the end, moves an item dropped again, and keeps the newest', () => {
    expect(withMaterials([pdf, notes], [pdf])).toEqual([notes, pdf])
    expect(withMaterials([pdf], [notes, slides])).toEqual([pdf, notes, slides])
    const many = Array.from({ length: MAX_MATERIALS + 3 }, (_, i) => ({
      id: `m${i}`,
      name: `f${i}.md`,
      kind: 'file' as const
    }))
    const kept = withMaterials([], many)
    expect(kept).toHaveLength(MAX_MATERIALS)
    expect(kept[0].id).toBe('m3')
    expect(withoutMaterial([pdf, notes], 'a')).toEqual([notes])
    expect(materialIds([pdf, notes])).toEqual(['a', 'b'])
    expect(materialIds(undefined)).toEqual([])
  })

  it('asks what a drop holds, naming every item', () => {
    expect(dropQuestion([pdf])).toBe('What is in ch3.pdf?')
    expect(dropQuestion([pdf, notes])).toBe('What is in ch3.pdf and notes?')
    expect(dropQuestion([pdf, notes, slides])).toBe('What is in ch3.pdf, notes and slides.pdf?')
  })

  it('belong to the chat or canvas they were dropped on, never to a look-up', () => {
    const base = {
      id: 'r',
      title: 't',
      createdAt: '2026-12-08T00:00:00Z',
      updatedAt: '2026-12-08T00:00:00Z',
      kbFed: false,
      state: { turns: [] },
      materials: [pdf, { id: '', name: 'bad', kind: 'file' }]
    }
    const chat = migrateConversationRecord({ ...base, source: 'chat' } as ConversationRecord)
    expect(chat.materials).toEqual([pdf])
    const lookup = migrateConversationRecord({
      ...base,
      source: 'lookup',
      lookup: { context: '' }
    } as ConversationRecord)
    expect(lookup.materials).toBeUndefined()
    const bare = migrateConversationRecord({
      ...base,
      materials: undefined,
      source: 'chat'
    } as ConversationRecord)
    expect('materials' in bare).toBe(false)

    if (chat.source !== 'chat') throw new Error('expected a chat')
    const state = linearStateOf(chat)
    expect(state.materials).toEqual([pdf])
    expect(linearRecordOf({ ...chat, source: 'chat' }, state).materials).toEqual([pdf])
    expect(linearRecordOf({ ...chat, source: 'chat' }, { turns: [] }).materials).toBeUndefined()
  })
})

describe('plain text files copied into a conversation (T147)', () => {
  const copy = (id: string, text: string): MaterialRef => ({
    id,
    name: `${id}.md`,
    kind: 'file',
    text
  })

  it('keeps a copy of a file, never of a folder, a blank or an overlong text', () => {
    expect(soundMaterials([copy('a', 'Notes')])).toEqual([copy('a', 'Notes')])
    expect(soundMaterials([{ ...notes, text: 'x' }])).toEqual([notes])
    for (const text of [' ', 'x'.repeat(MAX_COPIED_CHARS + 1), 7]) {
      expect(soundMaterials([{ ...pdf, text }])).toEqual([pdf])
    }
  })

  it('leaves a file past what the copies may hold together to be read where it is', () => {
    const full = 'x'.repeat(MAX_COPIED_CHARS)
    const files = Array.from({ length: MAX_COPIED_TOTAL_CHARS / MAX_COPIED_CHARS + 1 }, (_, i) =>
      copy(`m${i}`, full)
    )
    const kept = withMaterials([], files)
    expect(kept.map((item) => item.text !== undefined)).toEqual([true, true, false])
    expect(materialIds(kept)).toEqual(['m2'])
  })

  it('takes the newer text of a file dropped again', () => {
    expect(withMaterials([copy('n', 'old'), pdf], [copy('n', 'new')])).toEqual([
      pdf,
      copy('n', 'new')
    ])
  })

  it('sends the copies once, after the system prompt, and pinned', () => {
    const messages = [
      { role: 'system', content: 's' },
      { role: 'user', content: 'q' }
    ]
    expect(withCopiedFiles(messages, [pdf])).toBe(messages)
    expect(withCopiedFiles(messages, undefined)).toBe(messages)
    const sent = withCopiedFiles(messages, [pdf, copy('a', 'Entropy rises.')])
    expect(sent.map((message) => message.role)).toEqual(['system', 'user', 'user'])
    expect(sent[1].pinned).toBe(true)
    expect(sent[1].content).toContain('<file name="a.md">\nEntropy rises.\n</file>')
    expect(sent[1].content).not.toContain('ch3.pdf')
  })
})
