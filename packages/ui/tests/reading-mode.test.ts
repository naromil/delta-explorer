import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasRect } from '@delta/core/canvas'
import { ASIDE_SIZE, isReadable, readingAsides, readingThread } from '../src/canvas/reading-mode'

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
// d is another session; c has an expansion of its own, folded to its title.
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
;(cards[5] as { collapsedFrom?: number }).collapsedFrom = 440

describe('the thread read (T81)', () => {
  it('runs from the start through the card read to its last continuation', () => {
    expect([...readingThread(cards, 'b')].sort()).toEqual(['a', 'b', 'bs', 'c'])
  })

  it('climbs from an expansion through its host', () => {
    expect([...readingThread(cards, 'bx')].sort()).toEqual(['a', 'b', 'bx'])
  })

  it('is empty for a card that is gone, and survives a loop in the links', () => {
    expect(readingThread(cards, 'nope').size).toBe(0)
    const loop = [
      message('p', rect(0, 0), { parentId: 'q' }),
      message('q', rect(0, 500), { parentId: 'p' })
    ]
    expect([...readingThread(loop, 'p')].sort()).toEqual(['p', 'q'])
  })

  it('reads answers only', () => {
    expect(isReadable(cards[0])).toBe(true)
    expect(isReadable(cards[3])).toBe(true)
    expect(isReadable(cards[7])).toBe(false)
    expect(isReadable(undefined)).toBe(false)
  })
})

describe('cards that step aside (T81)', () => {
  it('are the expansions and added cards off the thread, never collapsed ones, notes or sessions', () => {
    expect([...readingAsides(cards, 'c').keys()].sort()).toEqual(['bs', 'bx'])
    // Reading the expansion keeps it; the added card under b is off that thread.
    expect([...readingAsides(cards, 'bx').keys()]).toEqual(['bs'])
  })

  it('shrink into the aside box, keeping their shape, toward the card they hang from', () => {
    const asides = readingAsides(cards, 'c')
    const scale = Math.min(ASIDE_SIZE.w / 560, ASIDE_SIZE.h / 440)
    // Toward b on its left: the left side stays, the middle of its height too.
    expect(asides.get('bx')).toEqual({ scale, dx: 0, dy: (440 * (1 - scale)) / 2 })
    // b's centre (280, 720) is left of and above bs (700, 1000): its top-left corner stays.
    const bs = asides.get('bs')
    expect(bs?.dx).toBe(0)
    expect(bs?.dy).toBe(0)
    expect(bs?.scale).toBe(Math.min(ASIDE_SIZE.w / 400, ASIDE_SIZE.h / 300))
  })

  it('never grow a card already smaller than the box', () => {
    const small = [message('a', rect(0, 0)), expansion('x', rect(700, 0, 200, 100), 'a')]
    const other = [...small, message('z', rect(0, 900))]
    expect(readingAsides(other, 'z').get('x')).toEqual({ scale: 1, dx: 0, dy: 0 })
  })

  it('are none while nothing is read', () => {
    expect(readingAsides(cards, 'nope').size).toBe(0)
  })
})
