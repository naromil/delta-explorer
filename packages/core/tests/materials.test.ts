import { describe, expect, it } from 'vitest'
import {
  MAX_MATERIALS,
  dropQuestion,
  materialIds,
  soundMaterials,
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
