import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasRect } from '../src/canvas'
import { normalizeCanvasLayout, sessionCardIds } from '../src/canvas'
import {
  LINEAR_DRAFT_ID,
  SIDE_GAP,
  THREAD_GAP,
  TITLE_HEIGHT,
  TITLE_WIDTH,
  canvasTree,
  linearLayout
} from '../src/linear-canvas'
import type { LinearInput } from '../src/linear-canvas'
import { canvasChildren, choicesThrough, forkOf, mainThread } from '../src/main-thread'

const rect = (x: number, y: number, w = 560, h = 400): CanvasRect => ({ x, y, w, h })
const message = (id: string, extra: Record<string, unknown> = {}, r = rect(0, 0)): CanvasCard =>
  ({ kind: 'message', id, rect: r, userTurnId: 1, turnId: 2, ...extra }) as CanvasCard
const expansion = (id: string, hostId: string, extra: Record<string, unknown> = {}): CanvasCard =>
  ({
    kind: 'expansion',
    id,
    rect: rect(700, 0, 480, 300),
    turnId: 2,
    expansionId: 3,
    hostId,
    ...extra
  }) as CanvasCard

// a → b → c, and b forks: b → c (older), b → d (newer). b has two expansions (bx right, by
// left), and c a visual the model drew. e is another session.
const cards: CanvasCard[] = [
  message('a'),
  message('b', { parentId: 'a' }),
  message('c', { parentId: 'b' }),
  message('d', { parentId: 'b' }),
  expansion('bx', 'b'),
  expansion('by', 'b', { side: 'left' }),
  message('cv', { parentId: 'c', spawned: true, visual: true }, rect(0, 0, 400, 300)),
  message('e')
]

const input = (extra: Partial<LinearInput> = {}): LinearInput => ({
  cards,
  mainId: 'b',
  choices: {},
  opened: new Set(),
  closed: new Set(),
  anchors: new Map(),
  ...extra
})

describe('the main thread', () => {
  it('runs from the start through the main card, then down the newest branch', () => {
    expect(mainThread(cards, 'b', {})).toEqual(['a', 'b', 'd'])
  })

  it('follows the branch switched on at a fork', () => {
    expect(mainThread(cards, 'a', { b: 'c' })).toEqual(['a', 'b', 'c'])
  })

  it('climbs from an expansion through its host and leaves its siblings out', () => {
    expect(mainThread(cards, 'bx', {})).toEqual(['a', 'b', 'bx'])
  })

  it('switches on every fork above a card so the thread passes through it', () => {
    const choices = choicesThrough(cards, 'c', { b: 'd' })
    expect(mainThread(cards, 'a', choices)).toEqual(['a', 'b', 'c'])
  })

  it('names a fork in age order', () => {
    expect(forkOf(canvasChildren(cards), cards, 'd')).toEqual(['c', 'd'])
    expect(forkOf(canvasChildren(cards), cards, 'bx')).toEqual([])
  })
})

describe('the linear layout', () => {
  it('stacks the thread in one centred column, whatever the stored places', () => {
    const { items, thread } = linearLayout(input())
    expect(thread).toEqual(['a', 'b', 'd'])
    expect(items.get('a')?.rect).toEqual({ x: -280, y: 0, w: 560, h: 400 })
    expect(items.get('b')?.rect).toEqual({ x: -280, y: 400 + THREAD_GAP, w: 560, h: 400 })
    expect(items.get('b')?.role).toBe('main')
    expect(items.get('d')?.face).toBe('full')
    expect(items.has('e')).toBe(false)
  })

  it("puts the fork's older branch beside the one switched on, as a title", () => {
    const { items } = linearLayout(input())
    const d = items.get('d')!
    const c = items.get('c')!
    expect(c).toMatchObject({ face: 'title', role: 'branch' })
    expect(c.rect).toEqual({
      x: d.rect.x - SIDE_GAP - TITLE_WIDTH,
      y: d.rect.y,
      w: TITLE_WIDTH,
      h: TITLE_HEIGHT
    })
    // The visual drawn after c hangs from it, folded.
    expect(c.hidden).toBe(1)
  })

  it('places expansions as titles on their side, at the height of their term', () => {
    const anchors = new Map([
      ['bx', { top: 120, bottom: 140 }],
      ['by', { top: 30, bottom: 50 }]
    ])
    const { items } = linearLayout(input({ anchors }))
    const b = items.get('b')!.rect
    expect(items.get('bx')?.rect).toMatchObject({ x: b.x + b.w + SIDE_GAP, y: b.y + 120 })
    expect(items.get('by')?.rect).toMatchObject({ x: b.x - SIDE_GAP - TITLE_WIDTH, y: b.y + 30 })
  })

  it('keeps titles in one column apart when their terms are close', () => {
    const near = [...cards, expansion('bz', 'b')]
    const anchors = new Map([
      ['bx', { top: 100, bottom: 120 }],
      ['bz', { top: 104, bottom: 124 }]
    ])
    const { items } = linearLayout(input({ cards: near, anchors }))
    const first = items.get('bx')!.rect
    expect(items.get('bz')!.rect.y).toBeGreaterThanOrEqual(first.y + first.h)
  })

  it('lays an expansion that is the main card over its host, under its term', () => {
    const anchors = new Map([['bx', { top: 100, bottom: 120 }]])
    const { items } = linearLayout(input({ mainId: 'bx', anchors }))
    const b = items.get('b')!
    const bx = items.get('bx')!
    expect(b).toMatchObject({ behind: 1, face: 'full' })
    expect(bx.behind).toBeUndefined()
    expect(bx).toMatchObject({ over: true, face: 'full', role: 'main' })
    expect(bx.rect.y).toBe(b.rect.y + 126)
    expect(bx.rect.x + bx.rect.w / 2).toBe(b.rect.x + b.rect.w / 2)
  })

  it('leaves the layer behind where it stood, one layer down', () => {
    const anchors = new Map([
      ['bx', { top: 100, bottom: 120 }],
      ['by', { top: 30, bottom: 50 }]
    ])
    const before = linearLayout(input({ anchors })).items
    const after = linearLayout(input({ mainId: 'bx', anchors })).items
    for (const id of ['a', 'b', 'c', 'd', 'by']) {
      expect(after.get(id)?.rect).toEqual(before.get(id)?.rect)
      expect(after.get(id)?.face).toBe(before.get(id)?.face)
      expect(after.get(id)?.behind).toBe(1)
    }
    // Coming back, the thread runs on as it did.
    expect(linearLayout(input({ mainId: 'bx', anchors })).thread).toEqual(['a', 'b', 'bx'])
  })

  it("keeps the place an expansion being read left among its siblings' titles", () => {
    const near = [...cards, expansion('bz', 'b')]
    const anchors = new Map([
      ['bx', { top: 100, bottom: 120 }],
      ['bz', { top: 104, bottom: 124 }]
    ])
    const before = linearLayout(input({ cards: near, anchors })).items.get('bz')
    const after = linearLayout(input({ cards: near, mainId: 'bx', anchors })).items.get('bz')
    expect(after?.rect).toEqual(before?.rect)
  })

  it('stacks several layers in order, each with its own columns', () => {
    const deep = [
      ...cards,
      expansion('bxx', 'bx'),
      expansion('bxy', 'bx'),
      message('bxxn', { parentId: 'bxx' })
    ]
    const anchors = new Map([
      ['bx', { top: 100, bottom: 120 }],
      ['bxx', { top: 40, bottom: 60 }],
      ['bxy', { top: 40, bottom: 60 }]
    ])
    const { items, thread } = linearLayout(input({ cards: deep, mainId: 'bxx', anchors }))
    expect(thread).toEqual(['a', 'b', 'bx', 'bxx', 'bxxn'])
    expect(['a', 'd', 'bx', 'bxy', 'bxx', 'bxxn'].map((id) => items.get(id)?.behind)).toEqual([
      2,
      2,
      1,
      1,
      undefined,
      undefined
    ])
    expect(items.get('bxx')!.rect.y).toBe(items.get('bx')!.rect.y + 66)
    // The titles of one layer are not pushed by those of another.
    const alone = linearLayout(input({ cards: deep, mainId: 'bx', anchors })).items
    expect(items.get('bxy')!.rect).toEqual(alone.get('bxy')!.rect)
  })

  it('shows a visual whole beside the main card, and as a title beside any other', () => {
    const chosen = { b: 'c' }
    expect(linearLayout(input({ mainId: 'c', choices: chosen })).items.get('cv')).toMatchObject({
      face: 'full',
      role: 'visual'
    })
    expect(linearLayout(input({ mainId: 'a', choices: chosen })).items.get('cv')?.face).toBe(
      'title'
    )
  })

  it("opens a title in place without its children, and folds a thread card's titles", () => {
    const { items } = linearLayout(input({ opened: new Set(['c']) }))
    const d = items.get('d')!.rect
    expect(items.get('c')).toMatchObject({
      face: 'full',
      role: 'branch',
      hidden: 1,
      rect: { x: d.x - SIDE_GAP - 560, y: d.y, w: 560, h: 400 }
    })
    expect(items.has('cv')).toBe(false)
    const closed = linearLayout(input({ closed: new Set(['b']) }))
    expect(closed.items.has('bx')).toBe(false)
    expect(closed.items.get('b')?.hidden).toBe(2)
  })

  it('folds a visual beside the main card to its title', () => {
    const { items } = linearLayout(
      input({ mainId: 'c', choices: { b: 'c' }, closed: new Set(['cv']) })
    )
    expect(items.get('cv')?.face).toBe('title')
  })

  it('puts the draft after the card it continues, the old branch beside it', () => {
    const { items, thread, draft } = linearLayout(
      input({ draft: { parentId: 'b', w: 560, h: 200 } })
    )
    expect(thread).toEqual(['a', 'b', LINEAR_DRAFT_ID])
    expect(draft).toEqual({ x: -280, y: 2 * (400 + THREAD_GAP), w: 560, h: 200 })
    expect(items.get('c')?.role).toBe('branch')
    expect(items.get('d')?.role).toBe('branch')
    expect(items.get('d')!.rect.x).toBeLessThan(draft!.x)
  })

  it('shows a new session draft alone', () => {
    const { thread, draft, items } = linearLayout(input({ draft: { w: 560, h: 200 } }))
    expect(thread).toEqual([LINEAR_DRAFT_ID])
    expect(draft).toEqual({ x: -280, y: 0, w: 560, h: 200 })
    expect(items.size).toBe(0)
  })
})

describe('explorations the model added', () => {
  const asked: CanvasCard[] = [
    message('a'),
    message('x', { parentId: 'a', spawned: true }),
    message('y', { parentId: 'a', spawned: true })
  ]

  it('wait beside the card as branches until one is switched on', () => {
    expect(mainThread(asked, 'a', {})).toEqual(['a'])
    const { items } = linearLayout(input({ cards: asked, mainId: 'a' }))
    expect(items.get('x')).toMatchObject({ face: 'title', role: 'branch' })
    expect(items.get('y')!.rect.x).toBe(items.get('a')!.rect.x + 560 + SIDE_GAP)
    expect(mainThread(asked, 'a', { a: 'y' })).toEqual(['a', 'y'])
  })

  it('give way to a question the user asks after them', () => {
    const later = [...asked, message('z', { parentId: 'a' })]
    expect(mainThread(later, 'a', {})).toEqual(['a', 'z'])
  })
})

describe('the tree view', () => {
  it('draws continuations as children and expansions as points beside their card', () => {
    const nodes = canvasTree(cards)
    expect(nodes.map((node) => node.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    const byId = new Map(nodes.map((node) => [node.id, node]))
    expect(byId.get('b')?.satellites).toEqual(['bx', 'by'])
    expect(byId.get('c')?.satellites).toEqual(['cv'])
    expect(byId.get('b')?.x).toBe((byId.get('c')!.x + byId.get('d')!.x) / 2)
    expect(byId.get('d')!.depth).toBe(2)
    expect(byId.get('e')!.x).toBeGreaterThan(byId.get('d')!.x)
  })
})

describe('notes in a thread', () => {
  it('pass the history on to the card they were written after', () => {
    const withNote: CanvasCard[] = [
      message('a'),
      { kind: 'note', id: 'n', rect: rect(0, 0), text: 'mine', parentId: 'a' },
      message('b', { parentId: 'n' })
    ]
    expect(sessionCardIds(withNote, 'b')).toEqual(['b', 'n', 'a'])
    expect(mainThread(withNote, 'a', {})).toEqual(['a', 'n', 'b'])
  })

  it('lose a parent that is gone, and an unknown side or visual flag', () => {
    const turns = [
      { id: 1, role: 'user' as const, content: 'q', expansions: [] },
      { id: 2, role: 'assistant' as const, content: 'a', expansions: [] }
    ]
    const layout = normalizeCanvasLayout(
      {
        cards: [
          { kind: 'note', id: 'n', rect: rect(0, 0), text: 'x', parentId: 'gone' },
          message('m', { visual: true }),
          message('s', { visual: 'yes', spawned: true })
        ]
      },
      turns
    )
    expect(layout.cards.map((card) => Object.keys(card).sort())).toEqual([
      ['id', 'kind', 'rect', 'text'],
      ['id', 'kind', 'rect', 'turnId', 'userTurnId'],
      ['id', 'kind', 'rect', 'spawned', 'turnId', 'userTurnId']
    ])
  })
})
