import { describe, expect, it } from 'vitest'
import type { CanvasCard, CanvasRect } from '../src/canvas'
import { normalizeCanvasLayout, sessionCardIds } from '../src/canvas'
import {
  BRANCH_GAP,
  EXPANSION_GAP,
  LINEAR_DRAFT_ID,
  TITLE_HEIGHT,
  MIN_TITLE_WIDTH,
  MIN_VISUAL_WIDTH,
  TITLE_WIDTH,
  TREE_NODE_WIDTH,
  TREE_ROW,
  TREE_SIDE_WIDTH,
  besideMoveAt,
  besideStep,
  canvasTree,
  expansionSide,
  linearLayout,
  movedBeside,
  numberedSides,
  openingSide,
  treeStep
} from '../src/linear-canvas'
import type { CanvasTreeNode, LinearInput, LinearItem, TreeDirection } from '../src/linear-canvas'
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
  it('narrows titles so they fit beside the thread, down to a floor (T98)', () => {
    const titleAt = (room?: number): number | undefined =>
      linearLayout(input({ room })).items.get('bx')?.rect.w
    expect(titleAt()).toBe(TITLE_WIDTH)
    expect(titleAt(2000)).toBe(TITLE_WIDTH)
    expect(titleAt(560 + 2 * (EXPANSION_GAP + 200))).toBe(200)
    expect(titleAt(600)).toBe(MIN_TITLE_WIDTH)
  })

  it('narrows a visual shown whole to the room beside the thread, down to a floor', () => {
    const visualAt = (room?: number, more: CanvasCard[] = []): number | undefined =>
      linearLayout(
        input({ cards: [...cards, ...more], mainId: 'c', choices: { b: 'c' }, room })
      ).items.get('cv')?.rect.w
    expect(visualAt()).toBe(400)
    expect(visualAt(560 + EXPANSION_GAP + 400)).toBe(400)
    expect(visualAt(560 + EXPANSION_GAP + 350)).toBe(350)
    expect(visualAt(600)).toBe(MIN_VISUAL_WIDTH)
    // One on the other side as well: the column cannot move aside for both.
    const other = message(
      'cw',
      { parentId: 'c', spawned: true, visual: true, side: 'right' },
      rect(0, 0, 400, 300)
    )
    expect(visualAt(560 + 2 * (EXPANSION_GAP + 350), [other])).toBe(350)
  })

  it('shares the room between a visual and the titles across from it, where both can be seen', () => {
    const across = expansion('cx', 'c', { side: 'right' })
    const widthsAt = (room: number): Array<number | undefined> => {
      const all = [...cards, across]
      const { items } = linearLayout(input({ cards: all, mainId: 'c', choices: { b: 'c' }, room }))
      return [items.get('cv')?.rect.w, items.get('cx')?.rect.w]
    }
    const taken = 560 + 2 * EXPANSION_GAP
    expect(widthsAt(taken + 400 + 280)).toEqual([400, 280])
    expect(widthsAt(taken + 400 + 200)).toEqual([400, 200])
    expect(widthsAt(taken + 350 + MIN_TITLE_WIDTH)).toEqual([350, MIN_TITLE_WIDTH])
    // No room for both: the visual has all it wants, as if nothing stood across from it.
    expect(widthsAt(taken + 300 + MIN_TITLE_WIDTH)[0]).toBe(400)
  })

  it('stacks the thread in one centred column, whatever the stored places', () => {
    const { items, thread } = linearLayout(input())
    expect(thread).toEqual(['a', 'b', 'd'])
    expect(items.get('a')?.rect).toEqual({ x: -280, y: 0, w: 560, h: 400 })
    expect(items.get('b')?.rect).toEqual({ x: -280, y: 400, w: 560, h: 400 })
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
      x: d.rect.x - BRANCH_GAP - TITLE_WIDTH,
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
    expect(items.get('bx')?.rect).toMatchObject({ x: b.x + b.w + EXPANSION_GAP, y: b.y + 120 })
    expect(items.get('by')?.rect).toMatchObject({
      x: b.x - EXPANSION_GAP - TITLE_WIDTH,
      y: b.y + 30
    })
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

  it('shows an expansion whose answer is a visual as it shows a visual', () => {
    const drawn = { visuals: new Set(['bx']) }
    const read = linearLayout(input({ mainId: 'b', ...drawn })).items
    expect(read.get('bx')).toMatchObject({ face: 'full', role: 'visual' })
    const folded = linearLayout(input({ mainId: 'b', ...drawn, closed: new Set(['bx']) })).items
    expect(folded.get('bx')?.face).toBe('title')
    expect(linearLayout(input({ mainId: 'a', ...drawn })).items.get('bx')?.face).toBe('title')
  })

  it("opens a title in place without its children, and folds a thread card's titles", () => {
    const { items } = linearLayout(input({ opened: new Set(['c']) }))
    const d = items.get('d')!.rect
    expect(items.get('c')).toMatchObject({
      face: 'full',
      role: 'branch',
      hidden: 1,
      rect: { x: d.x - BRANCH_GAP - 560, y: d.y, w: 560, h: 400 }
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
    expect(draft).toEqual({ x: -280, y: 800, w: 560, h: 200 })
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

describe('cards joined without gaps (T97)', () => {
  const sized = (w: number): CanvasCard[] => [
    message('a', {}, rect(0, 0, w, 400)),
    message('b', { parentId: 'a' }),
    expansion('bx', 'b')
  ]

  it('squares a corner where the neighbour is at least as wide', () => {
    const same = linearLayout(input({ cards: sized(560) })).items
    expect(same.get('a')?.square).toEqual({ bottom: true })
    expect(same.get('b')?.square).toEqual({ top: true })
    const wide = linearLayout(input({ cards: sized(720) })).items
    expect(wide.get('a')?.square).toBeUndefined()
    expect(wide.get('b')?.square).toEqual({ top: true })
    const draft = { parentId: 'b', w: 480, h: 200 }
    const asking = linearLayout(input({ cards: sized(560), draft }))
    expect(asking.draftSquare).toEqual({ top: true })
    expect(asking.items.get('b')?.square).toEqual({ top: true })
  })

  it('leaves an expansion read over its host rounded', () => {
    const { items } = linearLayout(input({ cards: sized(560), mainId: 'bx' }))
    expect(items.get('bx')?.square).toBeUndefined()
  })
})

describe('branches and expansions beside the thread (T97)', () => {
  it('ties the branches of a fork to the join with their parent', () => {
    const { forks, items } = linearLayout(input())
    const c = items.get('c')!.rect
    expect(forks.map((fork) => fork.parentId)).toEqual(['b'])
    expect(forks[0].path).toBe(
      `M 280 800 H ${-280 - BRANCH_GAP / 2} V ${800 + TITLE_HEIGHT / 2} ` +
        `M ${-280 - BRANCH_GAP / 2} ${800 + TITLE_HEIGHT / 2} H ${c.x + c.w}`
    )
    expect(linearLayout(input({ mainId: 'bx' })).forks[0].behind).toBe(1)
  })

  it('keeps branches level with the one switched on, expansions above moving up for them', () => {
    const anchors = new Map([['by', { top: 390, bottom: 399 }]])
    const { items } = linearLayout(input({ anchors }))
    expect(items.get('c')!.rect.y).toBe(items.get('d')!.rect.y)
    const by = items.get('by')!.rect
    expect(by.y + by.h).toBeLessThanOrEqual(items.get('c')!.rect.y)
    expect(by.y).toBeGreaterThan(items.get('b')!.rect.y)
  })

  it("puts a card's own expansions after its fork's titles, never beside the card above", () => {
    const own = [...cards, expansion('dx', 'd', { side: 'left' })]
    const { items } = linearLayout(
      input({ cards: own, anchors: new Map([['dx', { top: 10, bottom: 30 }]]) })
    )
    const c = items.get('c')!.rect
    expect(items.get('dx')!.rect.y).toBeGreaterThanOrEqual(c.y + c.h)
  })

  it('stands clear of every card it passes, however wide', () => {
    const mixed = [
      message('a', {}, rect(0, 0, 400, 100)),
      message('b', { parentId: 'a' }, rect(0, 0, 720, 400)),
      expansion('ax', 'a')
    ]
    const anchors = new Map([['ax', { top: 90, bottom: 99 }]])
    const { items } = linearLayout(input({ cards: mixed, mainId: 'a', anchors }))
    expect(items.get('ax')!.rect.x).toBe(360 + EXPANSION_GAP)
  })
})

describe('the numbers that open expansions (T106)', () => {
  it('go down by height, the left one first when level, unmeasured ones last', () => {
    const all = [...cards, expansion('bz', 'b'), expansion('bw', 'b')]
    const anchors = new Map([
      ['bw', { top: 40, x: 300 }],
      ['by', { top: 40, x: 80 }],
      ['bx', { top: 10, x: 200 }]
    ])
    // by stands on the left; bx, bw and bz on the right.
    expect(numberedSides(all, 'b', anchors)).toEqual(['bx', 'by', 'bw', 'bz'])
  })

  it('count a visual as any other expansion', () => {
    expect(numberedSides(cards, 'c', new Map())).toEqual(['cv'])
  })
})

describe('moving what stands beside the thread (T97)', () => {
  const fork: CanvasCard[] = [
    message('a'),
    message('p', { parentId: 'a' }),
    message('q', { parentId: 'a' }),
    message('r', { parentId: 'a' }),
    expansion('ax', 'a')
  ]
  const orderOf = (all: readonly CanvasCard[]): string[] => forkOf(canvasChildren(all), all, 'p')

  it('moves an expansion only to a side', () => {
    expect(besideStep(fork, 'ax', -1)).toEqual({ side: 'left' })
    const moved = movedBeside(fork, 'ax', { side: 'left' })
    expect(
      linearLayout(input({ cards: moved as CanvasCard[], mainId: 'a' })).items.get('ax')!.rect.x
    ).toBeLessThan(0)
    expect(movedBeside(fork, 'ax', { side: 'right' })).toBe(fork)
  })

  it('moves a branch a place along, and the thread still goes on with the newest', () => {
    const moved = movedBeside(fork, 'r', besideStep(fork, 'r', -1)!)
    expect(orderOf(moved)).toEqual(['p', 'r', 'q'])
    expect(mainThread(moved, 'a', {})).toEqual(['a', 'r'])
    expect(movedBeside(fork, 'r', besideStep(fork, 'r', 1)!)).toBe(fork)
    // One asked later stands last and is the one switched on.
    const later = [...moved, message('s', { parentId: 'a' })]
    expect(orderOf(later)).toEqual(['p', 'r', 'q', 's'])
    expect(mainThread(later, 'a', {})).toEqual(['a', 's'])
  })

  it('reads a drop as a side, or as a place in the stacks left and right of the thread', () => {
    const layout = linearLayout(input({ cards: fork, mainId: 'q' }))
    expect(besideMoveAt(fork, layout, 'ax', { x: -5, y: 0 })).toEqual({ side: 'left' })
    expect(besideMoveAt(fork, layout, 'p', { x: 400, y: 0 })).toEqual({ index: 1 })
    expect(besideMoveAt(fork, layout, 'p', { x: 400, y: 900 })).toEqual({ index: 2 })
    expect(besideMoveAt(fork, layout, 'r', { x: -400, y: 0 })).toEqual({ index: 0 })
  })

  it('keeps a sound order and side, and drops others', () => {
    const turns = [
      { id: 1, role: 'user' as const, content: 'q', expansions: [] },
      { id: 2, role: 'assistant' as const, content: 'a', expansions: [] }
    ]
    const load = (extra: Record<string, unknown>): CanvasCard =>
      normalizeCanvasLayout({ cards: [message('m', extra)] }, turns).cards[0]
    expect(load({ order: 2 })).toHaveProperty('order', 2)
    expect(load({ order: 'x' })).not.toHaveProperty('order')
    expect(load({ side: 'up' })).not.toHaveProperty('side')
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
    expect(items.get('y')!.rect.x).toBe(items.get('a')!.rect.x + 560 + BRANCH_GAP)
    // They stand where the next card would, tied to the card they follow.
    expect(items.get('x')!.rect.y).toBe(400)
    expect(mainThread(asked, 'a', { a: 'y' })).toEqual(['a', 'y'])
  })

  it('give way to a question the user asks after them', () => {
    const later = [...asked, message('z', { parentId: 'a' })]
    expect(mainThread(later, 'a', {})).toEqual(['a', 'z'])
  })
})

describe('the tree view', () => {
  const treeOf = (all: CanvasCard[]): Map<string, CanvasTreeNode> =>
    new Map(canvasTree(all).map((node) => [node.id, node]))
  /** No two nodes on one row overlap. */
  const expectClear = (nodes: Iterable<CanvasTreeNode>): void => {
    const all = [...nodes]
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        if (a.y !== b.y) continue
        expect(Math.abs(a.x - b.x), `${a.id} and ${b.id}`).toBeGreaterThan((a.width + b.width) / 2)
      }
    }
  }

  it('draws continuations as children and expansions at the level of their card', () => {
    const nodes = treeOf(cards)
    expect([...nodes.keys()].sort()).toEqual(cards.map((card) => card.id).sort())
    const at = (id: string): CanvasTreeNode => nodes.get(id)!
    expect(at('b').x).toBeCloseTo((at('c').x + at('d').x) / 2)
    expect(at('c').y).toBe(at('d').y)
    expect(at('c').y).toBeGreaterThan(at('b').y)
    for (const id of ['bx', 'by']) {
      const host = cards.find((card) => card.id === 'b')
      const side = expansionSide(
        cards.find((card) => card.id === id)!,
        host
      )
      expect(at(id)).toMatchObject({ side, parentId: 'b', width: TREE_SIDE_WIDTH })
      expect(at(id).x < at('b').x).toBe(side === 'left')
      expect(at(id).y).toBeLessThan(at('c').y)
    }
    expect(at('b').side).toBeUndefined()
    expectClear(nodes.values())
  })

  it('stands each expansion on the side it has on the board, one a row', () => {
    const nodes = treeOf([
      message('a'),
      message('b', { parentId: 'a' }),
      expansion('l', 'a', { side: 'left' }),
      expansion('r1', 'a', { side: 'right' }),
      expansion('r2', 'a', { side: 'right' })
    ])
    const a = nodes.get('a')!
    expect(nodes.get('l')).toMatchObject({ x: -nodes.get('r1')!.x + 2 * a.x, y: a.y })
    expect(nodes.get('r1')!.y).toBe(a.y)
    expect(nodes.get('r2')).toMatchObject({ x: nodes.get('r1')!.x, y: a.y + TREE_ROW })
    expect(nodes.get('b')!.x).toBe(a.x)
  })

  it('makes room for many expansions before the next level', () => {
    const many = Array.from({ length: 6 }, (_, i) => expansion(`x${i}`, 'a', { side: 'right' }))
    const nodes = treeOf([message('a'), ...many, message('b', { parentId: 'a' })])
    expect(nodes.get('b')!.y).toBe(6 * TREE_ROW + TREE_ROW)
  })

  it('draws what continues an expansion as a tree of its own, clear of the thread', () => {
    const all: CanvasCard[] = [
      message('a'),
      expansion('deep1', 'a', { side: 'right' }),
      message('d1', { parentId: 'deep1' }),
      message('d2', { parentId: 'd1' }),
      expansion('deep2', 'a', { side: 'right' }),
      message('e1', { parentId: 'deep2' }),
      expansion('leaf', 'a', { side: 'right' }),
      expansion('inner', 'deep1', { side: 'left' }),
      message('b', { parentId: 'a' }),
      message('b2', { parentId: 'a' }),
      expansion('bx', 'b2', { side: 'right' })
    ]
    const nodes = treeOf(all)
    const at = (id: string): CanvasTreeNode => nodes.get(id)!
    expect(nodes.size).toBe(all.length)
    // A card that continues an expansion is an ordinary node under it.
    expect(at('d1')).toMatchObject({ x: at('deep1').x, width: TREE_NODE_WIDTH })
    expect(at('d1').side).toBeUndefined()
    // The one nothing hangs from is nearest; the line to the farther tree passes above the other.
    expect(at('leaf').y).toBe(at('a').y)
    expect(at('deep1').y).toBeLessThan(at('deep2').y)
    expect(at('deep1').x).toBeGreaterThan(at('deep2').x)
    // The line from the card runs into the expansion's inner side, so nothing stands on it.
    expect(at('inner').y).toBeGreaterThan(at('deep1').y)
    expectClear(nodes.values())
  })

  it('steps with the arrows to the nearest node that way', () => {
    const all = canvasTree([
      message('a'),
      expansion('r', 'a', { side: 'right' }),
      message('b', { parentId: 'a' })
    ])
    const step = (id: string, to: TreeDirection): string | undefined =>
      treeStep(
        all,
        all.find((node) => node.id === id)!,
        to
      )?.id
    expect(step('a', 'down')).toBe('b')
    expect(step('a', 'right')).toBe('r')
    expect(step('r', 'left')).toBe('a')
    expect(step('b', 'up')).toBe('a')
    expect(step('a', 'up')).toBeUndefined()
    expect(step('r', 'down')).toBe('b')
  })

  it('goes up and down along the tree, not to whatever stands nearer', () => {
    const all = canvasTree([
      message('a'),
      expansion('x', 'a', { side: 'right' }),
      message('x1', { parentId: 'x' }),
      message('x2', { parentId: 'x' }),
      message('b', { parentId: 'a' }),
      message('c', { parentId: 'b' })
    ])
    const step = (id: string, to: TreeDirection): string | undefined =>
      treeStep(
        all,
        all.find((node) => node.id === id)!,
        to
      )?.id
    expect(step('x1', 'up')).toBe('x')
    expect(step('x', 'down')).toBe('x1')
    expect(step('c', 'up')).toBe('b')
  })

  describe('with expansions below, like branches (T125)', () => {
    const shaped = (
      all: CanvasCard[],
      shape: 'branches' | 'balanced'
    ): Map<string, CanvasTreeNode> => new Map(canvasTree(all, shape).map((node) => [node.id, node]))
    const fan: CanvasCard[] = [
      message('a'),
      expansion('l1', 'a', { side: 'left' }),
      expansion('l2', 'a', { side: 'left' }),
      expansion('r1', 'a', { side: 'right' }),
      message('b', { parentId: 'a' }),
      expansion('bx', 'b', { side: 'right' }),
      message('bxx', { parentId: 'bx' })
    ]

    it('puts every expansion on the level below: left ones left of the branches, the first nearest', () => {
      const nodes = shaped(fan, 'branches')
      const at = (id: string): CanvasTreeNode => nodes.get(id)!
      for (const id of ['l1', 'l2', 'r1', 'b']) expect(at(id).y).toBe(at('a').y + 3 * TREE_ROW)
      expect(at('l2').x).toBeLessThan(at('l1').x)
      expect(at('l1').x).toBeLessThan(at('b').x)
      expect(at('b').x).toBeLessThan(at('r1').x)
      expect(at('r1')).toMatchObject({ side: 'right', parentId: 'a', width: TREE_SIDE_WIDTH })
      // What continues an expansion hangs below it as before.
      expect(at('bxx')).toMatchObject({ parentId: 'bx', x: at('bx').x })
      expect(at('bxx').y).toBeGreaterThan(at('bx').y)
      expectClear(nodes.values())
    })

    it('keeps the thread straight, or centres each card over all it has when balanced', () => {
      const straight = shaped(fan, 'branches')
      expect(straight.get('b')!.x).toBe(straight.get('a')!.x)
      const balanced = shaped(fan, 'balanced')
      const a = balanced.get('a')!
      expect(a.x).toBeCloseTo((balanced.get('l2')!.x + balanced.get('r1')!.x) / 2)
      expect(balanced.get('b')!.x).not.toBe(a.x)
      expectClear(balanced.values())
    })

    it('steps down into expansions and back up', () => {
      const all = canvasTree(fan, 'branches')
      const step = (id: string, to: TreeDirection): string | undefined =>
        treeStep(
          all,
          all.find((node) => node.id === id)!,
          to,
          'branches'
        )?.id
      expect(step('a', 'down')).toBe('b')
      expect(step('r1', 'up')).toBe('a')
      expect(step('b', 'down')).toBe('bx')
      expect(step('b', 'left')).toBe('l1')
    })
  })

  it('stands sessions side by side', () => {
    const nodes = treeOf([message('a'), expansion('ax', 'a', { side: 'right' }), message('z')])
    expect(nodes.get('z')!.x - TREE_NODE_WIDTH / 2).toBeGreaterThan(
      nodes.get('ax')!.x + TREE_SIDE_WIDTH / 2
    )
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

describe('the numbers by height (T112, 2026-12-17)', () => {
  const all = [...cards, expansion('bz', 'b', { side: 'left' }), expansion('bw', 'b')]
  const anchors = new Map([
    ['bw', { top: 40, x: 300 }],
    ['bz', { top: 40, x: 80 }],
    ['by', { top: 90, x: 10 }],
    ['bx', { top: 10, x: 200 }]
  ])

  it('go from top to bottom, the left one first at the same height', () => {
    // bx (right, 10); bz (left, 40) before bw (right, 40); by (left, 90).
    expect(numberedSides(all, 'b', anchors)).toEqual(['bx', 'bz', 'bw', 'by'])
  })

  it('follow where the titles stand when the layout is given', () => {
    const at = (y: number): { rect: { x: number; y: number; w: number; h: number } } => ({
      rect: { x: 0, y, w: 10, h: 10 }
    })
    const placed = new Map([
      ['bx', at(100)],
      ['bz', at(140)],
      ['bw', at(140.5)],
      ['by', at(120)]
    ])
    expect(numberedSides(all, 'b', anchors, placed)).toEqual(['bx', 'by', 'bz', 'bw'])
  })
})

describe('the side a new expansion opens on (T119)', () => {
  const item = (
    x: number,
    y: number,
    w: number,
    h: number,
    role: LinearItem['role']
  ): LinearItem => ({
    rect: { x, y, w, h },
    face: role === 'main' ? 'full' : 'title',
    role,
    hidden: 0
  })
  const host = item(-300, 0, 600, 800, 'main')

  it('follows the term when both sides are clear', () => {
    const items = new Map([['h', host]])
    expect(openingSide(items, 'h', { x: -100, y: 200 })).toBe('left')
    expect(openingSide(items, 'h', { x: 100, y: 200 })).toBe('right')
  })

  it('takes the side with room when the other is crowded at that height', () => {
    const items = new Map([
      ['h', host],
      ['r1', item(330, 190, 280, 40, 'expansion')],
      ['r2', item(330, 238, 280, 40, 'expansion')]
    ])
    expect(openingSide(items, 'h', { x: 100, y: 200 })).toBe('left')
    // Far below the crowd the term decides again.
    expect(openingSide(items, 'h', { x: 100, y: 600 })).toBe('right')
  })

  it("stands on a visual's side where a title across from it would be off screen", () => {
    const visual = { ...item(-508, 0, 480, 400, 'visual'), face: 'full' as const }
    const items = new Map([
      ['h', host],
      ['v', visual]
    ])
    const across = host.rect.w + 2 * EXPANSION_GAP + MIN_VISUAL_WIDTH + MIN_TITLE_WIDTH
    expect(openingSide(items, 'h', { x: 100, y: 200 }, across)).toBe('right')
    expect(openingSide(items, 'h', { x: 100, y: 200 }, across - 1)).toBe('left')
    expect(openingSide(items, 'h', { x: 100, y: 200 })).toBe('right')
  })

  it('opens as usual in a view too narrow for a title on either side of its card', () => {
    const visual = { ...item(-508, 0, 480, 400, 'visual'), face: 'full' as const }
    const items = new Map([
      ['h', host],
      ['v', visual]
    ])
    const oneSide = host.rect.w + EXPANSION_GAP + MIN_TITLE_WIDTH
    expect(openingSide(items, 'h', { x: 100, y: 200 }, oneSide)).toBe('left')
    expect(openingSide(items, 'h', { x: 100, y: 200 }, oneSide - 1)).toBe('right')
  })

  it('opens on the right for a card it cannot find', () => {
    expect(openingSide(new Map(), 'h', { x: -100, y: 0 })).toBe('right')
  })
})
