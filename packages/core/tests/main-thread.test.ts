import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasRect } from '../src/canvas'
import { threadThrough } from '../src/main-thread'

const rect = (x: number, y: number, w = 560, h = 440): CanvasRect => ({ x, y, w, h })

const message = (id: string, r: CanvasRect, extra: Record<string, unknown> = {}): CanvasCard =>
  ({ kind: 'message', id, rect: r, userTurnId: 1, turnId: 2, ...extra }) as CanvasCard
const expansion = (id: string, r: CanvasRect, hostId: string): CanvasCard => ({
  kind: 'expansion',
  id,
  rect: r,
  turnId: 2,
  expansionId: 3,
  hostId
})

// a → b → c down one column; b has an expansion on its right and a spawned card below-right;
// d is another session; c has an expansion of its own.
const cards: CanvasCard[] = [
  message('a', rect(0, 0)),
  message('b', rect(0, 500), { parentId: 'a' }),
  message('c', rect(0, 1000), { parentId: 'b' }),
  expansion('bx', rect(700, 500), 'b'),
  message('bs', rect(700, 1000, 400, 300), { parentId: 'b', spawned: true }),
  expansion('cx', { ...rect(700, 1600), h: 40 }, 'c'),
  message('d', rect(2000, 0)),
  { kind: 'note', id: 'n', rect: rect(-800, 0, 200, 100), text: 'mine' } as CanvasCard
]

describe('the thread through a card', () => {
  it('runs from the start through the card to its last continuation', () => {
    expect([...threadThrough(cards, 'b')].sort()).toEqual(['a', 'b', 'bs', 'c'])
  })

  it("climbs from an expansion through its host, leaving the host's other expansions out", () => {
    expect([...threadThrough(cards, 'bx')].sort()).toEqual(['a', 'b', 'bx'])
    expect(threadThrough(cards, 'c').has('cx')).toBe(false)
  })

  it('is empty for a card that is gone, and survives a loop in the links', () => {
    expect(threadThrough(cards, 'nope').size).toBe(0)
    const loop = [
      message('p', rect(0, 0), { parentId: 'q' }),
      message('q', rect(0, 500), { parentId: 'p' })
    ]
    expect([...threadThrough(loop, 'p')].sort()).toEqual(['p', 'q'])
  })
})
