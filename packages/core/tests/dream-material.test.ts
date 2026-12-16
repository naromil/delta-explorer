import { describe, expect, it } from 'vitest'
import { normalizeCanvasLayout, type CanvasPageCard } from '../src/canvas'
import type { CanvasRecord, ConversationRecord, Turn } from '../src/conversation'
import { buildConversationMaterial } from '../src/dream-material'
import type { ExpansionNode } from '../src/rich-text'

const DATES = { createdAt: '2026-12-16T10:00:00.000Z', updatedAt: '2026-12-16T11:00:00.000Z' }
const hash = (text: string): string => text

const PAGE_TEXT = 'Chlorophyll absorbs light.'
const page: CanvasPageCard = {
  kind: 'page',
  id: 'page',
  rect: { x: 0, y: 0, w: 400, h: 300 },
  turnId: 1,
  title: 'Photosynthesis',
  url: 'https://example.org/photosynthesis'
}

const expansion: ExpansionNode = {
  id: 1,
  start: 0,
  end: 11,
  originalText: 'Chlorophyll',
  answer: 'A green pigment.',
  prompt: 'why green?',
  status: 'done',
  folded: false,
  children: []
}

function pageCanvas(expansions: ExpansionNode[] = []): CanvasRecord {
  const turns: Turn[] = [
    { id: 1, role: 'assistant', content: PAGE_TEXT, expansions },
    { id: 2, role: 'user', content: 'What is the Calvin cycle?', expansions: [] },
    { id: 3, role: 'assistant', content: 'It fixes carbon.', expansions: [] }
  ]
  const canvas = normalizeCanvasLayout({ cards: [page] }, turns)
  return { id: 'c', title: 'T', ...DATES, kbFed: false, source: 'canvas', state: { turns }, canvas }
}

function chat(...contents: string[]): ConversationRecord {
  const turns = contents.map((content, index): Turn => ({
    id: index + 1,
    role: index % 2 === 0 ? 'user' : 'assistant',
    content,
    expansions: []
  }))
  return { id: 'a', title: 'T', ...DATES, kbFed: false, source: 'chat', state: { turns } }
}

describe('a page on a canvas as material', () => {
  it('never reads the page text as something said, but keeps what was expanded in it', () => {
    const { text } = buildConversationMaterial(pageCanvas([expansion]), { hash })
    expect(text).not.toContain(`Assistant: ${PAGE_TEXT}`)
    expect(text).toContain('- User: What is the Calvin cycle?')
    expect(text).toContain('Term: "Chlorophyll"')
    expect(text).toContain('User asked: "why green?"')
  })

  it('has nothing to read when only the page is there', () => {
    const record = pageCanvas()
    record.state.turns = record.state.turns.slice(0, 1)
    const about = ['Page: Photosynthesis']
    const material = buildConversationMaterial(record, { hash, about })
    expect(material).toMatchObject({ fresh: false, keys: [] })
    expect(material.text).toContain('Page: Photosynthesis')
  })
})

describe('what a dream read before', () => {
  it('lists only the exchanges and notes that came since', () => {
    const first = buildConversationMaterial(chat('One?', 'First.'), { hash, notes: ['old note'] })
    const next = buildConversationMaterial(chat('One?', 'First.', 'Two?', 'Second.'), {
      hash,
      notes: ['old note', 'new note'],
      reviewed: new Set(first.keys)
    })
    expect(next.fresh).toBe(true)
    expect(next.text).toContain('- User: Two?')
    expect(next.text).toContain('(1 earlier exchange reviewed before)')
    expect(next.text).not.toContain('- User: One?')
    expect(next.text).toContain('- new note')
    expect(next.text).not.toContain('old note')
  })

  it('is not fresh when nothing came since', () => {
    const { keys } = buildConversationMaterial(chat('One?', 'First.'), { hash })
    const again = buildConversationMaterial(chat('One?', 'First.'), {
      hash,
      reviewed: new Set(keys)
    })
    expect(again.fresh).toBe(false)
  })
})
