import { describe, expect, it } from 'vitest'
import type { LinearItem } from '@delta/core/linear-canvas'
import {
  READING_TOP,
  cardAtMiddle,
  jumpView,
  readerShift,
  revealView,
  scrolledView,
  viewFor
} from '../src/canvas/reading-position'

const HEIGHT = 900
const item = (y: number, h: number, more: Partial<LinearItem> = {}): LinearItem =>
  ({ rect: { x: 0, y, w: 560, h }, face: 'full', role: 'thread', hidden: 0, ...more }) as LinearItem

describe('jumping to a card', () => {
  it('centres a short card and starts a tall one under the title bar', () => {
    expect(jumpView({ y: 100, h: 300 }, HEIGHT)).toBe(200)
    expect(jumpView({ y: 100, h: 2000 }, HEIGHT) + 100).toBe(READING_TOP)
  })

  it('never puts a card that just fits under the title bar', () => {
    for (let h = 700; h < HEIGHT; h += 10) {
      expect(jumpView({ y: 0, h }, HEIGHT)).toBeGreaterThanOrEqual(READING_TOP)
    }
  })
})

describe('a card the reader did not jump to', () => {
  it('leaves the view alone while the middle of it is on the card', () => {
    expect(viewFor('stay', { y: 0, h: 3000 }, -1500, HEIGHT)).toBe(-1500)
  })

  it('brings back the end of a tall card left above, not its start', () => {
    const view = viewFor('stay', { y: 0, h: 3000 }, -3100, HEIGHT)
    expect(3000 + view).toBe(600)
  })

  it('shows the start of a card just opened, moving no more than it takes', () => {
    expect(viewFor('open', { y: 500, h: 80 }, -300, HEIGHT)).toBe(-300)
    expect(viewFor('open', { y: 1000, h: 80 }, -300, HEIGHT) + 1000).toBe(300)
    expect(viewFor('open', { y: 200, h: 80 }, -300, HEIGHT) + 200).toBe(READING_TOP)
  })
})

describe('revealing the composer', () => {
  it('moves only when part of it is off screen', () => {
    expect(revealView({ y: 400, h: 200 }, 0, HEIGHT)).toBe(0)
    expect(revealView({ y: 800, h: 200 }, 0, HEIGHT)).toBe(-148)
    expect(revealView({ y: 20, h: 200 }, 0, HEIGHT)).toBe(52)
  })
})

describe('scrolling', () => {
  const cards = [
    { y: 0, h: 1000 },
    { y: 1040, h: 1000 }
  ]

  it('stops with the first card under the title bar and the last in the middle', () => {
    expect(scrolledView(0, 500, cards, HEIGHT)).toBe(READING_TOP)
    expect(scrolledView(-1000, -9000, cards, HEIGHT)).toBe(450 - 2040)
  })

  it('never pulls back a view that already stands past an end', () => {
    expect(scrolledView(300, 400, cards, HEIGHT)).toBe(300)
    expect(scrolledView(300, 250, cards, HEIGHT)).toBe(250)
  })

  it('keeps cards that all fit in the middle', () => {
    const one = [{ y: 0, h: 200 }]
    expect(scrolledView(350, -400, one, HEIGHT)).toBe(350)
    expect(scrolledView(350, 900, one, HEIGHT)).toBe(350)
  })

  it('goes nowhere on an empty canvas', () => {
    expect(scrolledView(120, -400, [], HEIGHT)).toBe(120)
  })
})

describe('a layout that changes under the reader', () => {
  it('follows the card in the middle of the view', () => {
    const before = new Map([
      ['a', item(0, 1000)],
      ['b', item(1040, 1000)]
    ])
    const after = new Map([
      ['a', item(0, 1200)],
      ['b', item(1240, 1000)]
    ])
    expect(readerShift(before, after, -1200, HEIGHT)).toBe(200)
    expect(readerShift(before, after, 0, HEIGHT)).toBe(0)
  })

  it('looks past a card that went and prefers the layer being read', () => {
    const before = new Map([
      ['host', item(0, 3000, { behind: 1 })],
      ['gone', item(500, 400)],
      ['next', item(940, 400)]
    ])
    const after = new Map([
      ['host', item(50, 3000)],
      ['next', item(500, 400)]
    ])
    expect(readerShift(before, after, -300, HEIGHT)).toBe(-440)
    after.delete('next')
    expect(readerShift(before, after, -300, HEIGHT)).toBe(50)
  })
})

describe('the card scrolled to (T124)', () => {
  const thread = ['a', 'b', 'c']
  const items = new Map<string, LinearItem>([
    ['a', item(0, 200)],
    ['b', item(200, 1200)],
    ['c', item(1400, 600)]
  ])

  it('is the card under the middle of the view', () => {
    expect(cardAtMiddle(thread, items, -500, HEIGHT)).toBe('b')
    expect(cardAtMiddle(thread, items, -1200, HEIGHT)).toBe('c')
  })

  it('is the last card when the thread is scrolled to its end', () => {
    // scrolledView stops with the last card's end in the middle of the view.
    expect(cardAtMiddle(thread, items, HEIGHT / 2 - 2000, HEIGHT)).toBe('c')
  })

  it('is a short first card shown whole under the title bar', () => {
    expect(cardAtMiddle(thread, items, READING_TOP, HEIGHT)).toBe('a')
  })

  it('never picks a title beside the thread or a layer behind', () => {
    const layered = new Map<string, LinearItem>([
      ['a', item(0, 200, { behind: 1 })],
      ['x', item(400, 40, { face: 'title', role: 'expansion' })],
      ['b', item(800, 400)]
    ])
    expect(cardAtMiddle(['a', 'x', 'b'], layered, 0, HEIGHT)).toBe('b')
  })

  it('has nothing to pick on an empty board', () => {
    expect(cardAtMiddle([], new Map(), 0, HEIGHT)).toBeNull()
  })
})
