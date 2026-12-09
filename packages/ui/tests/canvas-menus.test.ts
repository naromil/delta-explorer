import { describe, expect, it } from 'vitest'
import type { ConversationMeta, ConversationSource } from '@delta/core/conversation'
import { historyMenuItems } from '../src/canvas/canvas-menus'

function meta(id: string, source: ConversationSource, minute: number): ConversationMeta {
  const at = new Date(Date.UTC(2026, 11, 8, 12, minute)).toISOString()
  return { id, title: id, source, createdAt: at, updatedAt: at, kbFed: false, turnCount: 1 }
}

function labels(sessions: ConversationMeta[], openSearch?: () => void): string[] {
  return historyMenuItems(sessions, {
    canvasId: 'here',
    extras: [{ label: 'New canvas from this page', onSelect: () => {} }],
    deletable: true,
    newCanvas: () => {},
    openCanvas: () => {},
    openConversation: () => {},
    openSearch,
    deleteCanvas: () => {}
  }).map((item) => item.label)
}

/** This canvas, 20 others saved at minutes 0–19 in shuffled order, and 10 chats. */
const many: ConversationMeta[] = [
  meta('here', 'canvas', 59),
  ...Array.from({ length: 20 }, (_, i) => (i * 7) % 20).map((minute) =>
    meta(`canvas ${minute}`, 'canvas', minute)
  ),
  ...Array.from({ length: 10 }, (_, i) => meta(`chat ${i}`, 'chat', i))
]

describe('historyMenuItems', () => {
  it('puts search under the new-canvas actions and keeps the list short, newest first', () => {
    const items = labels(many, () => {})
    expect(items.slice(0, 3)).toEqual([
      'New canvas',
      'New canvas from this page',
      'Search conversations…'
    ])
    expect(items.at(-1)).toBe('Delete this canvas')
    const canvases = items.filter((label) => label.startsWith('canvas '))
    const chats = items.filter((label) => label.startsWith('chat '))
    expect(canvases).toEqual([19, 18, 17, 16, 15, 14, 13, 12].map((minute) => `canvas ${minute}`))
    expect(chats).toEqual(['chat 9', 'chat 8', 'chat 7', 'chat 6'])
    expect(items).not.toContain('here')
    expect(items.length).toBeLessThanOrEqual(16)
  })

  it('shows search even when everything fits', () => {
    expect(labels([meta('a', 'canvas', 1)], () => {})).toContain('Search conversations…')
  })

  it('lists every canvas where there is no search to reach the rest', () => {
    const items = labels(many)
    expect(items).not.toContain('Search conversations…')
    expect(items.filter((label) => label.startsWith('canvas '))).toHaveLength(20)
    expect(items.filter((label) => label.startsWith('chat '))).toHaveLength(4)
  })
})
