import type { TidyItems } from '../src/canvas-tidy'
import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasMessageCard } from '../src/canvas'
import {
  CARD_WIDTHS,
  cardWidthForAnswerLength,
  defaultAnswerLengthForWidth,
  normalizeCanvasLayout,
  rectsOverlap
} from '../src/canvas'
import {
  GUIDANCE_CARD_SIZES,
  SPAWN_SIZES,
  VISUAL_WIDTHS,
  addedCardHistory,
  guidanceCardRect,
  soundSpawn,
  spawnDistances,
  spawnRect,
  settleSpawns,
  spawnRole,
  untouchedSpawns,
  withQuestionRewritten
} from '../src/canvas-spawn'
import { withAddedCardHistory, withSpawnDistances } from '../src/canvas-request'
import { buildCanvasAddedCardsNote, buildCanvasToolInstructions } from '../src/prompts'
import type { Turn } from '../src/conversation'

const answer: CanvasMessageCard = {
  kind: 'message',
  id: 'a',
  rect: { x: 0, y: 0, w: 400, h: 300 },
  userTurnId: 1,
  turnId: 2
}

describe('soundSpawn', () => {
  it('keeps a usable visual or exploration, trimmed', () => {
    expect(
      soundSpawn({ kind: 'visual', title: ' Parabola ', content: '\n```graph\ny = x^2\n```\n' })
    ).toEqual({
      kind: 'visual',
      title: 'Parabola',
      content: '```graph\ny = x^2\n```',
      relation: ''
    })
    expect(
      soundSpawn({ kind: 'explore', question: 'What is a vertex?', relation: 'has a' })
    ).toEqual({ kind: 'explore', question: 'What is a vertex?', relation: 'has a' })
  })

  it('keeps a known role and drops an unknown one', () => {
    expect(soundSpawn({ kind: 'explore', question: 'Why?', role: 'background' })).toMatchObject({
      role: 'background'
    })
    const unknown = soundSpawn({ kind: 'explore', question: 'Why?', role: 'sideways' })!
    expect(unknown).not.toHaveProperty('role')
    expect(spawnRole(unknown)).toBe('deeper')
    expect(spawnRole({ kind: 'visual', title: 't', content: 'c', relation: '' })).toBe('visual')
  })

  it('keeps the length the model chose for the card, and drops none or an unknown one (T123)', () => {
    expect(soundSpawn({ kind: 'explore', question: 'Why?', length: 'brief' })).toMatchObject({
      length: 'brief'
    })
    expect(soundSpawn({ kind: 'explore', question: 'Why?', length: 'none' })).not.toHaveProperty(
      'length'
    )
    expect(soundSpawn({ kind: 'explore', question: 'Why?', length: 'huge' })).not.toHaveProperty(
      'length'
    )
  })

  it('refuses what cannot become a card', () => {
    expect(soundSpawn(null)).toBeNull()
    expect(soundSpawn({ kind: 'explore', question: '  ' })).toBeNull()
    expect(soundSpawn({ kind: 'visual', title: 'Empty', content: '' })).toBeNull()
    expect(soundSpawn({ kind: 'note', text: 'x' })).toBeNull()
  })

  it('names an untitled visual', () => {
    expect(soundSpawn({ kind: 'visual', content: 'x' })).toMatchObject({ title: 'Visual' })
  })
})

describe('a suggestion', () => {
  it('is no longer a kind of card', () => {
    expect(soundSpawn({ kind: 'suggest', question: 'Why now?' })).toBeNull()
  })
})

describe('spawnRect', () => {
  it('puts a deeper exploration on the right of the answer, level with its top', () => {
    const rect = spawnRect([answer], 'a', 'explore')
    expect(rect).toMatchObject({ y: 0, ...SPAWN_SIZES.explore })
    expect(rect!.x).toBeGreaterThan(400)
  })

  it('gives a card the width its length carries, and the usual one without (T123)', () => {
    expect(spawnRect([answer], 'a', 'explore', 'deeper', 400)!.w).toBe(400)
    expect(spawnRect([answer], 'a', 'explore', 'deeper')!.w).toBe(SPAWN_SIZES.explore.w)
    for (const length of ['brief', 'standard', 'detailed'] as const) {
      expect(defaultAnswerLengthForWidth(cardWidthForAnswerLength(length))).toBe(length)
    }
  })

  it('keeps a wide visual clear of a card only its width reaches', () => {
    const near: CanvasCard = { ...answer, id: 'n', rect: { x: 470, y: 380, w: 480, h: 300 } }
    for (const width of Object.values(VISUAL_WIDTHS)) {
      const rect = spawnRect([answer, near], 'a', 'visual', 'visual', width)!
      expect(rect.w).toBe(width)
      expect(rectsOverlap(rect, near.rect)).toBe(false)
    }
  })

  it('puts background on the left, and examples and visuals below', () => {
    const left = spawnRect([answer], 'a', 'explore', 'background')!
    expect(left.x + left.w).toBeLessThan(0)
    expect(left.y).toBe(0)
    for (const [kind, role] of [
      ['explore', 'example'],
      ['visual', 'visual']
    ] as const) {
      const below = spawnRect([answer], 'a', kind, role)!
      expect(below.x).toBe(0)
      expect(below.y).toBeGreaterThan(300)
    }
    expect(spawnRect([answer], 'a', 'visual')).toEqual(spawnRect([answer], 'a', 'visual', 'visual'))
  })

  it('stacks later cards below earlier ones, overlapping nothing', () => {
    const cards: CanvasCard[] = [answer]
    for (const kind of ['explore', 'explore', 'explore'] as const) {
      const rect = spawnRect(cards, 'a', kind)!
      for (const card of cards) expect(rectsOverlap(rect, card.rect)).toBe(false)
      cards.push({ kind: 'note', id: `n${cards.length}`, rect, text: '' })
    }
    expect(cards[2].rect.y).toBeGreaterThan(cards[1].rect.y)
  })

  it('stacks later cards on every side, overlapping nothing', () => {
    for (const role of ['background', 'example'] as const) {
      const cards: CanvasCard[] = [answer]
      for (let i = 0; i < 3; i++) {
        const rect = spawnRect(cards, 'a', 'explore', role)!
        for (const card of cards) expect(rectsOverlap(rect, card.rect)).toBe(false)
        cards.push({ kind: 'note', id: `n${i}`, rect, text: '' })
      }
    }
  })

  it('places nothing for a card that is gone', () => {
    expect(spawnRect([answer], 'gone', 'explore')).toBeNull()
  })
})

describe('spawned cards at load', () => {
  const turns: Turn[] = [
    { id: 1, role: 'user', content: 'q', expansions: [] },
    { id: 2, role: 'assistant', content: 'a', expansions: [] }
  ]

  it('keep a sound mark and relation, and drop broken ones', () => {
    const layout = normalizeCanvasLayout(
      {
        cards: [
          { ...answer, spawned: 'yes', relation: '   ' },
          { ...answer, id: 'b', parentId: 'a', spawned: true, relation: ' graphed as ' }
        ]
      },
      turns
    )
    const [first, second] = layout.cards as CanvasMessageCard[]
    expect(first.spawned).toBeUndefined()
    expect(first.relation).toBeUndefined()
    expect(second.spawned).toBe(true)
    expect(second.relation).toBe('graphed as')
  })

  it('drop the follow-up suggestions an older canvas saved, whatever they hold', () => {
    const layout = normalizeCanvasLayout(
      {
        cards: [
          { ...answer, suggestions: [{ question: ' Why? ', role: 'background' }] },
          { ...answer, id: 'b', suggestions: 'junk' }
        ]
      },
      turns
    )
    expect(layout.cards).toHaveLength(2)
    for (const card of layout.cards) expect('suggestions' in card).toBe(false)
  })
})

describe('guidanceCardRect', () => {
  it('goes right at medium size when the guidance pass chose nothing', () => {
    const rect = guidanceCardRect([answer], 'a', {})
    expect(rect).toMatchObject({ y: 0, ...GUIDANCE_CARD_SIZES.medium })
    expect(rect!.x).toBeGreaterThan(400)
  })

  it('follows the chosen side and size, clear of other cards', () => {
    const left = guidanceCardRect([answer], 'a', { side: 'left', size: 'large' })!
    expect(left.x + left.w).toBeLessThan(0)
    expect(left).toMatchObject(GUIDANCE_CARD_SIZES.large)
    const below = guidanceCardRect([answer], 'a', { side: 'below', size: 'small' })!
    expect(below).toMatchObject({ x: 0, ...GUIDANCE_CARD_SIZES.small })
    expect(below.y).toBeGreaterThan(300)
    const blocker: CanvasCard = { ...answer, id: 'b', rect: { ...below } }
    const moved = guidanceCardRect([answer, blocker], 'a', { side: 'below', size: 'small' })!
    expect(rectsOverlap(moved, blocker.rect)).toBe(false)
  })

  it('is null without its host', () => {
    expect(guidanceCardRect([answer], 'gone', {})).toBeNull()
  })
})

describe('spawnDistances (T57)', () => {
  it('says how far out and how far down a card on each side would land', () => {
    const free = spawnDistances([answer], 'a')!
    expect(free.map((item) => item.side)).toEqual(['right', 'left', 'below'])
    expect(free.every((item) => item.gap === 120 && item.drop === 0)).toBe(true)
    // A card already on the right pushes a new one down past it.
    const right = spawnRect([answer], 'a', 'explore')!
    const taken: CanvasCard = { ...answer, id: 'r', rect: right }
    const crowded = spawnDistances([answer, taken], 'a')!
    expect(crowded[0].drop).toBeGreaterThanOrEqual(right.h)
    expect(crowded[1].drop).toBe(0)
    expect(spawnDistances([answer], 'gone')).toBeNull()
  })

  it('goes in the newest user message only, and names each side', () => {
    const messages = withSpawnDistances(
      [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'second' }
      ],
      [answer],
      'a'
    )
    expect(messages[0].content).toBe('first')
    expect(messages[2].content).toContain('second\n\nIf a card is added beside this one')
    expect(messages[2].content).toContain(
      "- right (deeper): 120 px to the right, level with this card's top"
    )
    expect(messages[2].content).toContain('- below (example or visual): 120 px under this card')
  })
})

describe('canvas tool instructions (T47)', () => {
  it('let a small visual sit inside the answer, and big ones go in their own card', () => {
    const text = buildCanvasToolInstructions(true)
    expect(text).not.toContain('never draw a diagram block')
    expect(text).toContain('may go right in your answer as a visual block')
    expect(text).toContain('canvas_add_visual instead when it is large')
  })
})

describe('visuals in expansions and their width', () => {
  it('tells an expansion to turn into the visual it is asked for, and an answer not', () => {
    expect(buildCanvasToolInstructions(false, false, true)).toContain(
      'turn the answer itself into the visual'
    )
    expect(buildCanvasToolInstructions(false)).not.toContain('turn the answer itself')
    expect(buildCanvasToolInstructions(true)).toContain('Never draw with characters')
  })

  it('keeps the width the answer chose, on the card presets, and drops an unknown one', () => {
    const visual = { kind: 'visual', title: 'Wide', content: 'x', relation: '' }
    expect(soundSpawn({ ...visual, width: 'large' })).toEqual({ ...visual, width: 'large' })
    expect(soundSpawn({ ...visual, width: 'huge' })).toEqual(visual)
    expect(Object.values(VISUAL_WIDTHS).sort()).toEqual([...CARD_WIDTHS].sort())
  })
})

describe('how the user treated the cards the model added (T78)', () => {
  const card = (
    id: string,
    turn: number,
    extra: Partial<CanvasMessageCard> = {}
  ): CanvasMessageCard => ({
    kind: 'message',
    id,
    rect: { x: turn * 500, y: 0, w: 400, h: 300 },
    userTurnId: turn,
    turnId: turn + 1,
    ...extra
  })
  const turn = (id: number, role: 'user' | 'assistant', content: string): Turn => ({
    id,
    role,
    content,
    expansions: []
  })
  const turns: Turn[] = [
    turn(10, 'user', 'What is a derivative?'),
    turn(11, 'assistant', 'A rate of change.'),
    turn(20, 'user', 'What is a limit?'),
    turn(21, 'assistant', 'What a function approaches.'),
    turn(30, 'user', 'Who invented calculus?'),
    turn(31, 'assistant', 'Newton and Leibniz.'),
    turn(40, 'user', 'Why does the limit exist?'),
    turn(41, 'assistant', 'Because the gap closes.'),
    turn(50, 'user', 'Slope graph'),
    turn(51, 'assistant', '```graph\ny = x^2\n```'),
    turn(60, 'user', 'A worked example?'),
    turn(61, 'assistant', ''),
    turn(70, 'user', 'And the second derivative?'),
    turn(71, 'assistant', '')
  ]
  const cards: CanvasCard[] = [
    card('root', 10),
    card('limit', 20, { parentId: 'root', spawned: true }),
    card('who', 30, { parentId: 'root', spawned: true }),
    card('why', 40, { parentId: 'limit' }),
    card('graph', 50, { parentId: 'root', spawned: true, collapsedFrom: 300 }),
    card('pending', 60, { parentId: 'root', spawned: true }),
    card('now', 70, { parentId: 'root' })
  ]

  it('sorts answered added cards by what the user did with them', () => {
    expect(addedCardHistory(cards, turns, 'now')).toEqual({
      asked: 2,
      followed: ['What is a limit?'],
      left: ['Who invented calculus?'],
      folded: ['Slope graph']
    })
  })

  it('counts a term expanded in a card, or a question about it, as going on from it', () => {
    const expanded: CanvasCard[] = [
      ...cards,
      {
        kind: 'expansion',
        id: 'e',
        rect: { x: 0, y: 900, w: 300, h: 200 },
        turnId: 31,
        expansionId: 1,
        hostId: 'who'
      }
    ]
    expect(addedCardHistory(expanded, turns, 'now').followed).toContain('Who invented calculus?')
    const asked = cards.map((item) => (item.id === 'now' ? { ...item, sources: ['graph'] } : item))
    expect(addedCardHistory(asked, turns, 'why').followed).toContain('Slope graph')
  })

  it('leaves out the cards under the card being answered again', () => {
    const history = addedCardHistory(cards, turns, 'root')
    expect(history).toEqual({ asked: 0, followed: [], left: [], folded: [] })
  })

  it('says nothing on a fresh canvas, and names each group otherwise', () => {
    expect(buildCanvasAddedCardsNote({ asked: 0, followed: [], left: [], folded: [] })).toBeNull()
    expect(buildCanvasAddedCardsNote({ asked: 2, followed: [], left: [], folded: [] })).toContain(
      'you have added no cards yet'
    )
    const note = buildCanvasAddedCardsNote(addedCardHistory(cards, turns, 'now'))!
    expect(note).toContain('Of the 3 cards you added')
    expect(note).toContain('- they went on from 1: "What is a limit?"')
    expect(note).toContain('- they have not gone on from 1: "Who invented calculus?"')
    expect(note).toContain('- they folded away 1: "Slope graph"')
  })

  it('goes on the newest user message only', () => {
    const messages = [
      { role: 'user' as const, content: 'first' },
      { role: 'assistant' as const, content: 'answer' },
      { role: 'user' as const, content: 'second' }
    ]
    const sent = withAddedCardHistory(messages, cards, turns, 'now')
    expect(sent[0].content).toBe('first')
    expect(sent[2].content).toContain(
      'second\n\nOn this canvas the user has asked 2 other questions'
    )
    expect(withAddedCardHistory(messages, [card('root', 10)], turns, 'root')).toBe(messages)
  })

  it('asks for judgement, not a card at the start of every canvas', () => {
    const text = buildCanvasToolInstructions(true)
    expect(text).not.toContain('a concept the user likely does not know')
    expect(text).toContain('Being early in a canvas is no reason by itself')
    expect(text).toContain('A card is as welcome deep into a canvas as at its start')
  })
})

describe('settling an answer and its cards', () => {
  const child = (id: string, parentId: string, x: number, y: number): CanvasMessageCard => ({
    kind: 'message',
    id,
    rect: { x, y, w: 320, h: 200 },
    userTurnId: 10,
    turnId: 11,
    parentId,
    spawned: true
  })
  const items = (cards: CanvasCard[]): TidyItems => ({ cards, frames: [], links: [] })

  it('finds only the cards the agent placed that nobody moved, and what hangs under them', () => {
    const cards: CanvasCard[] = [
      answer,
      child('b', 'a', 600, 0),
      child('c', 'a', 600, 400),
      child('d', 'c', 1100, 400),
      child('e', 'b', 1100, 0)
    ]
    // 'c' was moved by the user, which leaves 'd' under it alone as well.
    expect(untouchedSpawns(cards, 'a', new Set(['b', 'd', 'e']))).toEqual(['b', 'e'])
  })

  it('tidies the cards around the answer and never moves the answer', () => {
    // Two deeper cards strewn on the right, one far off; a visual below.
    const cards: CanvasCard[] = [
      answer,
      child('b', 'a', 900, 37),
      child('c', 'a', 1500, 900),
      child('v', 'a', 13, 700)
    ]
    const result = settleSpawns(items(cards), 'a', new Set(['b', 'c', 'v']))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.cards.find((update) => update.id === 'a')).toBeUndefined()
    const moved = new Map(cards.map((card) => [card.id, card.rect]))
    for (const update of result.cards) moved.set(update.id, update.rect)
    const rects = [...moved.values()]
    rects.forEach((rect, i) =>
      rects.slice(i + 1).forEach((other) => expect(rectsOverlap(rect, other)).toBe(false))
    )
    // Each card keeps its side: the deeper ones right, the visual below.
    expect(moved.get('b')!.x).toBeGreaterThan(400)
    expect(moved.get('c')!.x).toBeGreaterThan(400)
    expect(moved.get('v')!.y).toBeGreaterThan(300)
    // And the far one comes back near its answer.
    expect(moved.get('c')!.y).toBeLessThan(900)
  })

  it('leaves alone a card the user moved, and does nothing when there is nothing to tidy', () => {
    const cards: CanvasCard[] = [answer, child('b', 'a', 1500, 900)]
    expect(settleSpawns(items(cards), 'a', new Set())).toEqual({ ok: false })
    expect(settleSpawns(items(cards), 'gone', new Set(['b']))).toEqual({ ok: false })
  })

  it('moves nothing when the tidied cards would land on something else', () => {
    const cards: CanvasCard[] = [answer, child('b', 'a', 1500, 0)]
    const tidied = settleSpawns(items(cards), 'a', new Set(['b']))
    expect(tidied.ok).toBe(true)
    if (!tidied.ok) return
    const blocker: CanvasCard = { kind: 'note', id: 'n', rect: tidied.cards[0].rect, text: '' }
    expect(settleSpawns(items([...cards, blocker]), 'a', new Set(['b']))).toEqual({ ok: false })
  })
})

describe('a question rewritten on a card', () => {
  const rect = { x: 0, y: 0, w: 400, h: 300 }
  const added: CanvasCard = {
    kind: 'message',
    id: 'a',
    rect,
    userTurnId: 1,
    turnId: 2,
    spawned: true
  }
  const other: CanvasCard = { ...added, id: 'b', userTurnId: 3, turnId: 4 }
  const turns: Turn[] = [{ id: 1, role: 'user', content: 'How does it scale?', expansions: [] }]

  it('makes a card the model added the user’s, and asking it again unchanged does not', () => {
    const [mine, untouched] = withQuestionRewritten([added, other], turns, 'a', 'does it scale?')
    expect(mine).not.toHaveProperty('spawned')
    expect(untouched).toBe(other)
    expect(withQuestionRewritten([added], turns, 'a', ' How does it scale? ')).toEqual([added])
  })
})
