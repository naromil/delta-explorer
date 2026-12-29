import { describe, expect, it } from 'vitest'
import type { CanvasExpansionCard, CanvasMessageCard } from '../src/canvas'
import {
  DEFAULT_EXPANSION_SIZE,
  FREE_MESSAGE_SIZE,
  fitCardToAnswer,
  normalizeCanvasLayout,
  setCardCollapsed,
  successorSize,
  withUserMoves
} from '../src/canvas'
import { answerRoom, besidePictures, estimateWords, withCardWords } from '../src/card-words'
import { expansionCardRequest, messageCardRequest } from '../src/canvas-request'
import type { Turn } from '../src/conversation'

const message = (h: number, fields: Partial<CanvasMessageCard> = {}): CanvasMessageCard => ({
  kind: 'message',
  id: 'a',
  rect: { x: 0, y: 0, w: 560, h },
  userTurnId: 1,
  turnId: 2,
  ...fields
})

const turns = (answerLength?: Turn['answerLength']): Turn[] => [
  {
    id: 1,
    role: 'user',
    content: 'Why is the sky blue?',
    expansions: [],
    ...(answerLength ? { answerLength } : {})
  },
  { id: 2, role: 'assistant', content: 'Light scatters.', expansions: [] }
]

describe('words a card holds', () => {
  it('grow with the card, and shrink with a longer question or larger text', () => {
    const size = { w: 480, h: 360 }
    const words = estimateWords(size, 20)
    expect(estimateWords({ w: 600, h: 500 }, 20)).toBeGreaterThan(words)
    expect(estimateWords(size, 400)).toBeLessThan(words)
    expect(estimateWords(size, 20, { charWidth: 7.8, lineHeight: 24 })).toBeLessThan(words)
  })

  it('count a question as two lines at most, as the card shows it', () => {
    const size = { w: 480, h: 360 }
    expect(estimateWords(size, 4000)).toBe(estimateWords(size, 400))
  })

  it('never reach zero', () => {
    expect(estimateWords({ w: 40, h: 40 }, 100)).toBeGreaterThan(0)
  })
})

describe('the size an answer is asked for', () => {
  it('stays the height the user drew once the card has fitted its answer', () => {
    const drawn = message(300, { drawnHeight: 300 })
    const [update] = fitCardToAnswer([drawn], 'a', () => 130)
    expect(update.rect.h).toBe(130)
    expect(answerRoom({ ...drawn, rect: update.rect })).toEqual({ w: 560, h: 300 })
  })

  it('follows a resize, but not a move', () => {
    const drawn = message(300, { drawnHeight: 300 })
    const [moved] = withUserMoves([drawn], [{ id: 'a', rect: { x: 50, y: 9, w: 560, h: 300 } }])
    expect(answerRoom(moved).h).toBe(300)
    const [resized] = withUserMoves([drawn], [{ id: 'a', rect: { x: 0, y: 0, w: 640, h: 220 } }])
    expect(answerRoom(resized)).toEqual({ w: 640, h: 220 })
  })

  it('is at least the usual height for a card nobody sized there', () => {
    expect(answerRoom(message(120)).h).toBe(FREE_MESSAGE_SIZE.h)
    expect(answerRoom(message(900)).h).toBe(900)
    const expansion: CanvasExpansionCard = {
      kind: 'expansion',
      id: 'e',
      rect: { x: 0, y: 0, w: 480, h: 90 },
      turnId: 2,
      expansionId: 1,
      hostId: 'a'
    }
    expect(answerRoom(expansion).h).toBe(DEFAULT_EXPANSION_SIZE.h)
  })

  it('stays when a card is made wider and its height moved by a pixel or two on the way', () => {
    const short = message(140, { drawnHeight: 440 })
    const resizedTo = (h: number): unknown => {
      const [card] = withUserMoves([short], [{ id: 'a', rect: { x: 0, y: 0, w: 700, h } }])
      return card.kind === 'message' ? [card.rect.h, card.drawnHeight] : null
    }
    expect(resizedTo(142)).toEqual([142, 440])
    expect(resizedTo(137)).toEqual([137, 440])
    expect(resizedTo(200)).toEqual([200, 200])
  })

  it('gives a follow-up beside a short answer the room its card was given', () => {
    const short = message(140, { drawnHeight: 440 })
    expect(successorSize(answerRoom(short), 'right')).toEqual({ w: 560, h: 440 })
  })

  it('is not the height of the title bar while the card is collapsed', () => {
    const [collapsed] = setCardCollapsed([message(700)], 'a', true)
    expect(answerRoom(collapsed).h).toBe(700)
  })

  it('drops a stored height that is no height', () => {
    const layout = (drawnHeight: unknown): unknown => ({
      board: 'free',
      cards: [{ ...message(300), drawnHeight }]
    })
    const heightOf = (value: unknown): unknown => {
      const [card] = normalizeCanvasLayout(layout(value), turns()).cards
      return card.kind === 'message' ? card.drawnHeight : null
    }
    expect(heightOf(240)).toBe(240)
    expect(heightOf('240')).toBeUndefined()
    expect(heightOf(-1)).toBeUndefined()
  })
})

describe('the length in a request', () => {
  const card = message(300)

  it('is the words the card holds, on the message being answered only', () => {
    // The answer being written is still blank.
    const asking = turns().map((turn) => (turn.id === 2 ? { ...turn, content: '' } : turn))
    const messages = messageCardRequest([card], [], asking, card, 120)
    expect(messages.at(-1)?.content).toMatch(/^Why is the sky blue\?\n\n.*about 120 words/)
    expect(messages[0].content).not.toContain('120 words')
  })

  it('is the chosen one when there is one', () => {
    const [, asked] = messageCardRequest([card], [], turns('brief'), card, 120)
    expect(asked.content).toContain('2 to 3 sentences')
    expect(asked.content).not.toContain('120 words')
  })

  it('goes to an expansion the same way', () => {
    const [user, answer] = turns()
    const request = (length?: 'brief'): string | undefined =>
      expansionCardRequest(
        [card],
        [],
        [user, answer],
        answer,
        { start: 0, end: 5 },
        undefined,
        length,
        70
      )?.at(-1)?.content
    expect(request()).toContain('about 70 words')
    expect(request('brief')).not.toContain('about 70 words')
  })

  it('leaves the messages alone without a number', () => {
    const messages = [{ role: 'user', content: 'Hi' }]
    expect(withCardWords(messages, undefined)).toBe(messages)
  })
})

describe('a question sent with pictures (T147)', () => {
  it('leaves fewer words, and never fewer than an answer needs', () => {
    const size = { w: 560, h: 440 }
    expect(besidePictures(size, 0)).toBe(size)
    expect(estimateWords(besidePictures(size, 2), 20)).toBeLessThan(estimateWords(size, 20))
    expect(estimateWords(besidePictures({ w: 240, h: 120 }, 1), 20)).toBe(10)
  })
})
