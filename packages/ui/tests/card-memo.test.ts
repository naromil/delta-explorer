import type { CanvasCard } from '@delta/core/canvas'
import { describe, expect, it } from 'vitest'
import { cardsToDraw, keptCards, nextToDraw, sameCardProps } from '../src/canvas/card-memo'
import { cardContent } from '../src/canvas/card-content'

const rect = { x: 0, y: 0, w: 400, h: 200 }
const card = { id: 'a', kind: 'message', turnId: 2, rect }
const onOpen = (): void => undefined

describe('sameCardProps', () => {
  it('leaves a card alone when the layout hands out equal objects again', () => {
    const before = { card, rect, square: { top: true }, answer: 'x', onOpen }
    const after = {
      card: { ...card, rect: { ...rect, y: 900 } },
      rect: { ...rect },
      square: { top: true },
      answer: 'x',
      onOpen
    }
    expect(sameCardProps(before, after)).toBe(true)
  })

  it('draws a card again when it moved, changed or lost a corner', () => {
    const before = { card, rect, square: { top: true }, answer: 'x', onOpen }
    expect(sameCardProps(before, { ...before, rect: { ...rect, y: 1 } })).toBe(false)
    expect(sameCardProps(before, { ...before, card: { ...card, color: 'red' } })).toBe(false)
    expect(sameCardProps(before, { ...before, square: undefined })).toBe(false)
    expect(sameCardProps(before, { ...before, answer: 'y' })).toBe(false)
    expect(sameCardProps(before, { ...before, onOpen: () => undefined })).toBe(false)
  })

  it('gives a card without expansions the same list every time', () => {
    const page = { id: 'p', kind: 'page', turnId: 9, url: 'https://a.b', title: 'A', rect }
    const read = (): unknown =>
      cardContent(page as never, { turns: [], streamingTurnIds: new Set() }).expansions
    expect(read()).toBe(read())
  })
})

describe('keptCards', () => {
  it('returns the same list while everything shown is in it', () => {
    const kept = ['a', 'b', 'c']
    expect(keptCards(kept, ['b'])).toBe(kept)
  })

  it('puts new cards first and drops the oldest past the limit, never one shown', () => {
    expect(keptCards(['a', 'b'], ['c'], 2)).toEqual(['c', 'a'])
    expect(keptCards(['a'], ['b', 'c', 'd'], 2)).toEqual(['b', 'c', 'd'])
  })
})

describe('nextToDraw', () => {
  const none = (): boolean => false
  it('takes the titles on the board first, then the newest of the rest', () => {
    expect(nextToDraw(['a', 'b', 'c'], (id) => id === 'b', [])).toBe('b')
    expect(nextToDraw(['a', 'b', 'c'], none, ['b'])).toBe('c')
  })

  it('stops when all are drawn or there is no more room', () => {
    expect(nextToDraw(['a'], none, ['a'])).toBeUndefined()
    expect(nextToDraw(['a', 'b'], none, ['a'], 1)).toBeUndefined()
  })

  it('does not count cards of another canvas', () => {
    expect(nextToDraw(['a'], none, ['x', 'y'], 2)).toBe('a')
  })
})

describe('cardsToDraw', () => {
  const card = (id: string, kind = 'message', x = 0): CanvasCard =>
    ({ id, kind, rect: { x, y: 0, w: 1, h: 1 } }) as unknown as CanvasCard
  const cards = [card('a'), card('b'), card('c'), card('n', 'note')]

  it('keeps the order of the cards whichever of them are on the board', () => {
    const kept = new Set(['a', 'b', 'c', 'n'])
    const drawn = (...ids: string[]): string[] =>
      cardsToDraw(
        cards,
        cards.filter((item) => ids.includes(item.id)),
        kept
      ).map((item) => item.id)
    expect(drawn('b')).toEqual(['a', 'b', 'c'])
    expect(drawn('a', 'c')).toEqual(['a', 'b', 'c'])
  })

  it('draws a card on the board at its place in the layout', () => {
    expect(cardsToDraw(cards, [card('b', 'message', 9)], new Set())).toEqual([
      card('b', 'message', 9)
    ])
  })
})
