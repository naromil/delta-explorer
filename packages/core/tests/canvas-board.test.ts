import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasLayout, CanvasRect } from '../src/canvas'
import { normalizeCanvasLayout, rectsOverlap } from '../src/canvas'
import { toFreeBoard, toLinearBoard } from '../src/canvas-board'
import { conversationLabel } from '../src/conversation'

function message(id: string, rect: CanvasRect, parentId?: string): CanvasCard {
  const n = id.charCodeAt(0) * 10
  return {
    kind: 'message',
    id,
    rect,
    userTurnId: n,
    turnId: n + 1,
    ...(parentId ? { parentId } : {})
  }
}

function expansion(id: string, hostId: string, side: 'left' | 'right'): CanvasCard {
  return {
    kind: 'expansion',
    id,
    rect: { x: 0, y: 100, w: 480, h: 300 },
    turnId: 971,
    expansionId: 1,
    hostId,
    side
  }
}

const layoutOf = (cards: CanvasCard[]): CanvasLayout => ({
  cards,
  frames: [],
  links: [],
  stack: [],
  viewport: { x: 5, y: -4000, zoom: 1 }
})

const rectOf = (layout: CanvasLayout, id: string): CanvasRect =>
  layout.cards.find((card) => card.id === id)!.rect

describe('moving a canvas to the free board', () => {
  const thread = layoutOf([
    message('a', { x: 0, y: 0, w: 720, h: 900 }),
    message('b', { x: 0, y: 440, w: 720, h: 600 }, 'a'),
    message('c', { x: 0, y: 440, w: 720, h: 500 }, 'a'),
    expansion('l', 'a', 'left'),
    expansion('r', 'a', 'right'),
    message('s', { x: 0, y: 0, w: 720, h: 300 })
  ])

  it('lays out cards that were only read as a thread, clear of each other', () => {
    const free = toFreeBoard(thread)
    expect(free.board).toBe('free')
    free.cards.forEach((card, i) =>
      free.cards
        .slice(i + 1)
        .forEach((other) =>
          expect(rectsOverlap(card.rect, other.rect), `${card.id}/${other.id}`).toBe(false)
        )
    )
  })

  it('keeps what continues a card below it and an expansion on its side', () => {
    const free = toFreeBoard(thread)
    const a = rectOf(free, 'a')
    expect(rectOf(free, 'b').y).toBeGreaterThanOrEqual(a.y + a.h)
    expect(rectOf(free, 'c').y).toBeGreaterThanOrEqual(a.y + a.h)
    expect(rectOf(free, 'l').x).toBeLessThan(a.x)
    expect(rectOf(free, 'r').x).toBeGreaterThanOrEqual(a.x + a.w)
  })

  it('stands an expansion of an expansion outside it, not between it and its card', () => {
    const free = toFreeBoard(layoutOf([...thread.cards, expansion('n', 'r', 'left')]))
    const r = rectOf(free, 'r')
    expect(rectOf(free, 'n').x).toBeGreaterThanOrEqual(r.x + r.w)
  })

  it('leaves cards placed by hand exactly where they stand', () => {
    const placed = layoutOf([
      message('a', { x: 40, y: 0, w: 560, h: 300 }),
      message('b', { x: 700, y: 130, w: 560, h: 300 }, 'a')
    ])
    expect(toFreeBoard(placed).cards).toEqual(placed.cards)
  })

  it('opens with its first card on screen', () => {
    const { cards, viewport } = toFreeBoard(thread)
    expect(Math.min(...cards.map((card) => card.rect.x)) + viewport.x).toBeGreaterThan(0)
    expect(Math.min(...cards.map((card) => card.rect.y)) + viewport.y).toBeGreaterThan(0)
  })

  it('comes back as it was, places kept', () => {
    const free = toFreeBoard(thread)
    const back = toLinearBoard(free)
    expect('board' in back).toBe(false)
    expect(back.cards).toEqual(free.cards)
  })
})

describe('a board arranged by hand, read as a chat and brought back', () => {
  const placed: CanvasLayout = {
    ...layoutOf([
      message('a', { x: 40, y: 0, w: 560, h: 300 }),
      message('b', { x: 900, y: 130, w: 400, h: 200 }, 'a'),
      message('c', { x: 40, y: 700, w: 560, h: 300 })
    ]),
    board: 'free',
    frames: [{ id: 'f', rect: { x: 0, y: -60, w: 700, h: 400 }, title: 'Start' }]
  }
  /** What the chat leaves: the cards moved and grown, and two asked there lying over them. */
  const chat = toLinearBoard(placed)
  const read = normalizeCanvasLayout(
    JSON.parse(
      JSON.stringify({
        ...chat,
        cards: [
          ...chat.cards.map((card) => ({ ...card, rect: { ...card.rect, y: 90, h: 800 } })),
          message('d', { x: 0, y: 0, w: 720, h: 440 }, 'b'),
          { ...expansion('e', 'a', 'left'), turnId: 971 }
        ]
      })
    ),
    ['a', 'b', 'c', 'd'].flatMap((id) => {
      const n = id.charCodeAt(0) * 10
      return [
        { id: n, role: 'user' as const, content: 'q', expansions: [] },
        {
          id: n + 1,
          role: 'assistant' as const,
          content: 'an answer',
          expansions:
            id === 'a'
              ? [
                  {
                    id: 1,
                    start: 0,
                    end: 2,
                    originalText: 'an',
                    answer: 'x',
                    children: [],
                    status: 'done' as const,
                    folded: false
                  }
                ]
              : []
        }
      ]
    })
  )
  const back = toFreeBoard(read)

  it('puts every card back where it stood, at its size, with its frame around it', () => {
    for (const id of ['a', 'b', 'c']) expect(rectOf(back, id)).toEqual(rectOf(placed, id))
    expect(back.frames).toEqual(placed.frames)
    expect('places' in back).toBe(false)
  })

  it('stands what was asked in the chat beside the card it hangs from, clear of all', () => {
    expect(back.cards).toHaveLength(5)
    const [a, b, d, e] = ['a', 'b', 'd', 'e'].map((id) => rectOf(back, id))
    expect(d).toMatchObject({ x: b.x, w: 720, h: 440 })
    expect(d.y).toBeGreaterThan(b.y + b.h)
    expect(e.x + e.w).toBeLessThan(a.x)
    back.cards.forEach((card, i) =>
      back.cards
        .slice(i + 1)
        .forEach((other) => expect(rectsOverlap(card.rect, other.rect)).toBe(false))
    )
  })
})

describe('the board a canvas is on', () => {
  it('is kept at load, and anything unknown is the linear one', () => {
    expect(normalizeCanvasLayout({ board: 'free' }, []).board).toBe('free')
    expect(normalizeCanvasLayout({ board: 'round' }, []).board).toBeUndefined()
    expect(normalizeCanvasLayout({}, []).board).toBeUndefined()
  })

  it('names the conversation', () => {
    expect(conversationLabel({ source: 'canvas' })).toBe('Chat')
    expect(conversationLabel({ source: 'canvas', board: 'free' })).toBe('Canvas')
    expect(conversationLabel({ source: 'chat' })).toBe('Plain chat')
    expect(conversationLabel({ source: 'lookup' })).toBe('Look-up')
  })
})
