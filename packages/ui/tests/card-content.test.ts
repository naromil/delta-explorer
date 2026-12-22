import { describe, expect, it } from 'vitest'
import type { CanvasMessageCard } from '@delta/core/canvas'
import type { Turn } from '@delta/core/conversation'
import { cardContent } from '../src/canvas/card-content'

const turns: Turn[] = [
  { id: 1, role: 'user', content: 'What is entropy?', expansions: [] },
  { id: 2, role: 'assistant', content: 'Long words. The rest.', expansions: [] }
]
const card: CanvasMessageCard = {
  kind: 'message',
  id: 'c1',
  rect: { x: 0, y: 0, w: 720, h: 400 },
  userTurnId: 1,
  turnId: 2
}
const pending = {
  id: 'r',
  target: { turnId: 2, start: 0, end: 11 },
  passage: 'Long words.',
  instruction: '',
  text: null
}

describe('an answer with a passage being rewritten (T98)', () => {
  const read = (text: string | null, turnId = 2): ReturnType<typeof cardContent> =>
    cardContent(card, {
      turns,
      streamingTurnIds: new Set(),
      rewriting: [{ ...pending, text, target: { ...pending.target, turnId } }]
    })

  it('keeps the old passage until the first words, then shows the new ones in place', () => {
    expect(read(null)).toMatchObject({ answer: 'Long words. The rest.', rewriting: 'waiting' })
    expect(read('Short')).toMatchObject({ answer: 'Short The rest.', rewriting: 'writing' })
  })

  it('leaves other cards as they are', () => {
    expect(read('Short', 9).rewriting).toBeUndefined()
  })
})

describe('a visual the model added', () => {
  const read = (own: Turn[]): ReturnType<typeof cardContent> =>
    cardContent(
      { ...card, spawned: true, visual: true },
      { turns: own, streamingTurnIds: new Set() }
    )

  it('is titled by the name it came with, so no title is asked for it', () => {
    expect(read(turns).title).toBe('What is entropy?')
    expect(cardContent(card, { turns, streamingTurnIds: new Set() }).title).toBeUndefined()
  })

  it('takes the title its own answer got when it was asked again', () => {
    expect(read([turns[0], { ...turns[1], title: 'Entropy, drawn' }]).title).toBe('Entropy, drawn')
  })
})
