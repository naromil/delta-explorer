import { describe, expect, it } from 'vitest'
import type { ConversationMeta, ConversationSource } from '@delta/core/conversation'
import { cardMenuItems, historyMenuItems, widthMenuItems } from '../src/canvas/canvas-menus'

function meta(id: string, source: ConversationSource, minute: number): ConversationMeta {
  const at = new Date(Date.UTC(2026, 11, 8, 12, minute)).toISOString()
  return { id, title: id, source, createdAt: at, updatedAt: at, kbFed: false, turnCount: 1 }
}

function labels(sessions: ConversationMeta[], openSearch?: () => void): string[] {
  return historyMenuItems(sessions, {
    canvasId: 'here',
    noun: 'canvas',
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

  it('tells the two boards apart and moves this one to the other', () => {
    const items = historyMenuItems(
      [
        meta('thread', 'canvas', 1),
        { ...meta('drawn', 'canvas', 2), board: 'free' },
        { ...meta('here', 'canvas', 3), board: 'free' },
        meta('old', 'chat', 4)
      ],
      {
        canvasId: 'here',
        noun: 'canvas',
        board: 'free',
        extras: [],
        deletable: true,
        newCanvas: () => {},
        openCanvas: () => {},
        openConversation: () => {},
        moveToOtherBoard: () => {},
        deleteCanvas: () => {}
      }
    )
    expect(items.map((item) => item.label)).toEqual([
      'New canvas',
      'drawn',
      'old',
      'thread',
      'Open as a chat',
      'Delete this canvas'
    ])
    expect(items[2].detail).toMatch(/^Plain chat · /)
    expect(items[3].detail).toMatch(/^Chat · /)
  })
})

describe('cardMenuItems', () => {
  it('names a key for everything it does ("at least one keyboard way of doing every operation")', () => {
    const items = cardMenuItems(
      {
        kind: 'expansion',
        id: 'x',
        rect: { x: 0, y: 0, w: 480, h: 280 },
        turnId: 2,
        expansionId: 1,
        hostId: 'a'
      },
      {
        read: null,
        ask: () => {},
        note: () => {},
        copy: () => {},
        fold: { label: 'Open here', toggle: () => {} },
        side: { side: 'right', toggle: () => {} },
        width: () => {},
        remove: () => {}
      }
    )
    expect(items.filter((item) => !item.shortcut).map((item) => item.label)).toEqual([])
    expect(items.find((item) => item.label === 'Stand on the left')?.shortcut).toBe('Shift+←')
  })
})

describe('widthMenuItems', () => {
  it('lists the presets narrowest first, marks the one the card has and sets the one picked', () => {
    const set: number[] = []
    const items = widthMenuItems(480, (w) => set.push(w))
    expect(items.map((item) => item.label)).toEqual(['Narrow', 'Medium', 'Wide', 'Full'])
    expect(items.filter((item) => item.detail).map((item) => item.label)).toEqual(['Medium'])
    items[3].onSelect()
    expect(set).toEqual([720])
  })
})
