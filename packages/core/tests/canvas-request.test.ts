import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasMessageCard, CanvasPageCard, CanvasRect } from '../src/canvas'
import { expansionCardRequest, messageCardRequest } from '../src/canvas-request'
import type { Turn } from '../src/conversation'
import {
  buildAnswerLengthInstruction,
  buildExpandUserInstruction,
  getSystemPrompt
} from '../src/prompts'
import type { ExpansionNode } from '../src/rich-text'

const at: CanvasRect = { x: 0, y: 0, w: 400, h: 300 }

const page: CanvasPageCard = {
  kind: 'page',
  id: 'page',
  rect: at,
  turnId: 1,
  title: 'Photosynthesis',
  url: 'https://example.org/photosynthesis'
}

const nested: ExpansionNode = {
  id: 7,
  start: 0,
  end: 11,
  originalText: 'Chlorophyll',
  answer: 'A green pigment.',
  status: 'done',
  folded: false,
  children: []
}

const turns: Turn[] = [
  { id: 1, role: 'user', content: 'Chlorophyll absorbs light.', expansions: [nested] },
  { id: 2, role: 'user', content: 'Why green?', expansions: [] },
  { id: 3, role: 'assistant', content: 'It reflects green light.', expansions: [] }
]

const question: CanvasMessageCard = {
  kind: 'message',
  id: 'q',
  rect: { ...at, y: 300 },
  userTurnId: 2,
  turnId: 3,
  parentId: 'page'
}

const cards: CanvasCard[] = [page, question]

describe('canvas requests', () => {
  it('send a message its session, the page first, and leave the length to the model', () => {
    // The answer being written is still blank.
    const asking = turns.map((turn) => (turn.id === 3 ? { ...turn, content: '' } : turn))
    const messages = messageCardRequest(cards, [], asking, question)
    expect(messages[0]).toEqual({ role: 'system', content: getSystemPrompt('chat') })
    expect(messages[1].content).toContain('Chlorophyll absorbs light.')
    expect(messages.at(-1)?.content).toContain('Why green?')
    expect(messages.at(-1)?.content).not.toMatch(/\d+ words/)
  })

  // T86: a length chosen for the question goes with it, and only with it.
  it('send the length chosen for a message, on its own question', () => {
    const asking = turns.map((turn) =>
      turn.id === 3
        ? { ...turn, content: '' }
        : turn.id === 2
          ? { ...turn, answerLength: 'brief' as const }
          : turn
    )
    const messages = messageCardRequest(cards, [], asking, question)
    expect(messages.at(-1)?.content).toContain(buildAnswerLengthInstruction('brief'))
    expect(messages[1].content).not.toContain('sentences')
    const term = expansionCardRequest(
      cards,
      [],
      turns,
      turns[0],
      { start: 20, end: 25 },
      undefined,
      'detailed'
    )
    expect(term?.at(-1)?.content).toContain(buildAnswerLengthInstruction('detailed'))
  })

  it('ask about a term on a page with the page as context, never as an earlier question', () => {
    const messages = expansionCardRequest(
      cards,
      [],
      turns,
      turns[0],
      { start: 12, end: 19 },
      undefined
    )
    expect(messages?.map((message) => message.role)).toEqual(['system', 'user', 'user'])
    expect(messages?.[1].content).toContain('https://example.org/photosynthesis')
    expect(messages?.[2].content).toContain(buildExpandUserInstruction('absorbs'))
  })

  it('walk the chain of expansions a nested term on a page sits in', () => {
    const messages = expansionCardRequest(
      cards,
      [],
      turns,
      turns[0],
      { start: 8, end: 15, parentExpansionId: 7 },
      undefined
    )
    expect(messages?.map((message) => message.role)).toEqual([
      'system',
      'user',
      'user',
      'assistant',
      'user'
    ])
    expect(messages?.[3].content).toBe('A green pigment.')
  })

  it('refuse a turn no card holds', () => {
    const orphan: Turn = { id: 9, role: 'assistant', content: 'Gone.', expansions: [] }
    expect(
      expansionCardRequest(cards, [], [...turns, orphan], orphan, { start: 0, end: 4 }, undefined)
    ).toBeNull()
  })
})

describe('pictures sent with a question (T147)', () => {
  const picture = { name: 'graph.png', mediaType: 'image/jpeg', data: 'AAAA' }
  const image = { mediaType: 'image/jpeg', data: 'AAAA' }

  it('stay with the question for whatever continues it', () => {
    const asked: Turn[] = [
      { id: 1, role: 'user', content: 'Read it', expansions: [], attachments: [picture] },
      { id: 2, role: 'assistant', content: 'A line.', expansions: [] },
      { id: 3, role: 'user', content: 'Its slope?', expansions: [] },
      { id: 4, role: 'assistant', content: '', expansions: [] }
    ]
    const first: CanvasMessageCard = {
      kind: 'message',
      id: 'a',
      rect: at,
      userTurnId: 1,
      turnId: 2
    }
    const next: CanvasMessageCard = { ...first, id: 'b', userTurnId: 3, turnId: 4, parentId: 'a' }
    const messages = messageCardRequest([first, next], [], asked, next)
    expect(messages.map((message) => message.images)).toEqual([
      undefined,
      [image],
      undefined,
      undefined
    ])
    const expansion = expansionCardRequest(
      [first, next],
      [],
      asked,
      asked[1],
      { start: 2, end: 6 },
      'Which?',
      undefined,
      undefined,
      [picture]
    )
    expect(expansion?.at(-1)?.images).toEqual([image])
  })

  it('go with an expansion of a page, and with the one it is nested in', () => {
    const pictured = [
      { ...turns[0], expansions: [{ ...nested, attachments: [picture] }] },
      ...turns.slice(1)
    ]
    const messages = expansionCardRequest(
      [page],
      [],
      pictured,
      pictured[0],
      { start: 2, end: 7, parentExpansionId: 7 },
      undefined,
      undefined,
      undefined,
      [picture]
    )
    expect(messages?.map((message) => message.images)).toEqual([
      undefined,
      undefined,
      [image],
      undefined,
      [image]
    ])
  })
})
