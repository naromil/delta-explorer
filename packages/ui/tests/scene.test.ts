import { describe, expect, it } from 'vitest'
import { VISUAL_BLOCK_SYNTAX } from '@delta/core/prompts'
import type { DrawnShape, SceneVisual } from '../src/lib/scene'
import {
  SCENE_REPEAT_LIMIT,
  drawScene,
  firstSceneStep,
  sceneValues,
  sceneView,
  glideStart,
  shapeBetween,
  shapeShift
} from '../src/lib/scene'
import { startValues } from '../src/lib/sliders'
import { parseVisual } from '../src/lib/visuals'

function sceneOf(source: string): SceneVisual {
  const visual = parseVisual('scene', source)
  if (visual?.kind !== 'scene') throw new Error(`not a scene: ${visual?.kind ?? 'null'}`)
  return visual
}

function drawn(source: string, vars?: Record<string, number>): DrawnShape[] {
  const scene = sceneOf(source)
  return drawScene(scene, vars ?? startValues(scene.params))
}

function close(actual: number[], expected: number[]): void {
  expect(actual.length).toBe(expected.length)
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 6))
}

const taught = /```scene\n([\s\S]*?)```/.exec(VISUAL_BLOCK_SYNTAX.scene)?.[1] ?? ''

describe('scene blocks', () => {
  it('read the taught pendulum: view, slider, lets, steps and labelled shapes', () => {
    const scene = sceneOf(taught)
    expect(scene.caption).toBe('A pendulum pulled aside')
    expect(scene.xRange).toEqual([-3, 3])
    expect(scene.params).toEqual([{ name: 'a', min: -40, max: 40, start: 25 }])
    expect(scene.lets.map((item) => item.name)).toEqual(['s', 'c'])
    expect(scene.steps).toEqual(['Gravity pulls the bob down', 'Part of it swings the bob back'])
    const shapes = drawScene(scene, { a: 0 })
    expect(shapes.map((shape) => [shape.type, shape.step, shape.label])).toEqual([
      ['path', 0, undefined],
      ['path', 0, undefined],
      ['circle', 0, 'bob'],
      ['path', 1, 'weight'],
      ['path', 2, 'restoring']
    ])
    // Hanging straight down, the bob is at (0, -3) and nothing swings it back.
    const bob = shapes[2]
    expect(bob.type === 'circle' && bob.at).toEqual([0, -3])
    expect(bob.style).toEqual({ tone: 'blue', filled: true })
    const restoring = shapes[4]
    if (restoring.type !== 'path') throw new Error('not a path')
    close(restoring.points.flat(), [0, -3, 0, -3])
  })

  it('move with a slider and work lets out in order', () => {
    const scene = sceneOf('a: 0 | 4 | 1\nlet k = 2*a\nlet m = k + 1\npoint (m, a)')
    expect(sceneValues(scene, { a: 3 })).toMatchObject({ a: 3, k: 6, m: 7 })
    const [dot] = drawScene(scene, { a: 3 })
    expect(dot.type === 'dot' && dot.at).toEqual([7, 3])
  })

  it('declare sliders below the shapes that use them, as a graph does', () => {
    const [dot] = drawn('point (a, 1)\na: 0 | 5 | 2')
    expect(dot.type === 'dot' && dot.at).toEqual([2, 1])
  })

  it('draw every shape kind, with rects as closed four-cornered paths', () => {
    const shapes = drawn(
      [
        'line (0, 0) (1, 1) (2, 0) dashed',
        'arrow (0, 0) (0, 2) red: force',
        'polygon (0, 0) (1, 0) (0, 1) filled',
        'circle (1, 1, 0.5)',
        'rect (1, 2, 3, 1): box',
        'text (5, 5): label here',
        'point (2, 2)'
      ].join('\n')
    )
    expect(shapes.map((shape) => shape.type)).toEqual([
      'path',
      'path',
      'path',
      'circle',
      'path',
      'text',
      'dot'
    ])
    expect(shapes[0].style).toEqual({ dashed: true })
    expect(shapes[1]).toMatchObject({ arrow: true, label: 'force', style: { tone: 'red' } })
    expect(shapes[2]).toMatchObject({ closed: true, style: { filled: true } })
    expect(shapes[4]).toMatchObject({
      closed: true,
      label: 'box',
      points: [
        [1, 2],
        [4, 2],
        [4, 3],
        [1, 3]
      ]
    })
    expect(shapes[5]).toMatchObject({ type: 'text', label: 'label here' })
  })

  it('move and turn a group, nested groups adding up', () => {
    const shapes = drawn(
      ['group (10, 0, 90)', '  point (1, 0)', '  group (0, 1)', '    point (1, 0)'].join('\n')
    )
    const [first, second] = shapes
    if (first.type !== 'dot' || second.type !== 'dot') throw new Error('not dots')
    // Turned a quarter counter-clockwise, (1, 0) points up; the inner move goes left.
    close(first.at, [10, 1])
    close(second.at, [9, 1])
  })

  it('repeat what is indented under it for each whole count, with the counter in scope', () => {
    const shapes = drawn(['repeat k (1, 3)', '  circle (2*k, 0, 0.5)', 'point (k, 0)'].join('\n'))
    // The point after the repeat cannot use k, so it does not read.
    expect(shapes.map((shape) => shape.type === 'circle' && shape.at[0])).toEqual([2, 4, 6])
    const many = drawn('repeat k (0, 1000)\n  point (k, 0)')
    expect(many).toHaveLength(SCENE_REPEAT_LIMIT)
  })

  it('plot a function of x over its own span, lifting the pen where it is undefined', () => {
    const [curve] = drawn('plot (0, 2): x^2')
    if (curve.type !== 'path') throw new Error('not a path')
    expect(curve.points[0]).toEqual([0, 0])
    close(curve.points[curve.points.length - 1], [2, 4])
    const pieces = drawn('plot (-1, 1): sqrt(abs(x))/x')
    expect(pieces).toHaveLength(2)
    const [styled] = drawn('plot (0, 1): sin(3*x)/3 dashed orange')
    expect(styled.style).toEqual({ tone: 'orange', dashed: true })
    expect(drawn('plot (0, 1) green: x')[0].style).toEqual({ tone: 'green' })
  })

  it('fit the view around every slider position, so it stands still while one plays', () => {
    const scene = sceneOf('a: 0 | 10 | 1\npoint (a, 0)\npoint (0, 2)')
    const view = sceneView(scene)
    expect(view.x[0]).toBeLessThan(0)
    expect(view.x[1]).toBeGreaterThan(10)
    expect(view.y[1]).toBeGreaterThan(2)
    expect(sceneView(sceneOf('x: 0 | 4\ny: -1 | 1\npoint (9, 9)'))).toEqual({
      x: [0, 4],
      y: [-1, 1]
    })
  })

  it('count steps from the lines, whatever the sliders hide', () => {
    const scene = sceneOf('a: 0 | 2 | 1\n[One]\ncircle (0, 0, a - 1)\n[Two]\npoint (1, 1)')
    expect(drawScene(scene, { a: 1 }).map((shape) => shape.step)).toEqual([2])
    expect(firstSceneStep(scene)).toBe(1)
    expect(firstSceneStep(sceneOf('point (0, 0)\n[Later]\npoint (1, 1)'))).toBe(0)
  })

  it('cut only a plot’s outer values from the view, never another shape', () => {
    const view = sceneView(sceneOf('plot: sin(x)\nrect (-4, -1, 8, 4): box'))
    expect(view.y[1]).toBeGreaterThan(3)
    const steep = sceneView(sceneOf('plot: 1/x\npoint (0, 2)'))
    expect(steep.y[1]).toBeGreaterThan(2)
    expect(steep.y[1]).toBeLessThan(100)
  })

  it('skip what does not read, with what is indented under it, and draw the rest', () => {
    const shapes = drawn(
      [
        'circle (0, 0)',
        'wobble (1, 1)',
        'group (1, 2',
        '  point (5, 5)',
        'point (q, 1)',
        'line (0, 0) (1, 1) sparkly',
        'point (3, 3)'
      ].join('\n')
    )
    expect(shapes).toHaveLength(1)
    expect(shapes[0].type === 'dot' && shapes[0].at).toEqual([3, 3])
  })

  it('draw while streaming: a half-written line and a trailing heading cost nothing', () => {
    const scene = sceneOf('point (0, 0)\nline (0, 0) (1,')
    expect(drawScene(scene, {})).toHaveLength(1)
    expect(sceneOf('point (0, 0)\n[Next]').steps).toEqual([])
    expect(parseVisual('scene', 'caption: Nothing yet\nx: 0 | 1')).toBeNull()
  })

  it('read a scene that arranges as a layout, and hold scenes as layout panels', () => {
    const layout = parseVisual(
      'scene',
      'row\n  flow\n    A\n    B\n  scene: Ball\n    circle (0, 0, 1)'
    )
    expect(layout?.kind).toBe('layout')
    if (layout?.kind !== 'layout') return
    const [flow, ball] = layout.root.children
    expect(flow).toMatchObject({ type: 'panel', kind: 'flow' })
    expect(ball).toMatchObject({ type: 'panel', kind: 'scene', caption: 'Ball' })
    expect(ball.type === 'panel' && ball.visual?.kind).toBe('scene')
    // The taught layout, written as a scene, is the same layout.
    const taughtLayout = /```layout\n([\s\S]*?)```/.exec(VISUAL_BLOCK_SYNTAX.layout)?.[1] ?? ''
    expect(parseVisual('scene', taughtLayout)).toEqual(parseVisual('layout', taughtLayout))
  })

  it('never put a layout inside a layout through a scene panel', () => {
    const layout = parseVisual('layout', 'row\n  scene: Inner\n    column\n      flow\n        A')
    if (layout?.kind !== 'layout') throw new Error('not a layout')
    const [inner] = layout.root.children
    expect(inner.type === 'panel' && inner.visual).toBeNull()
  })

  it('name elements, draw nodes and boxes, and join named elements with edges (#114 step 1)', () => {
    const shapes = drawn(
      [
        'A = node (0, 0)',
        'B = box (2, 0): Bee',
        'A -> B: link',
        'B <- A dashed',
        'A -- B -- A'
      ].join('\n')
    )
    const a = shapes.find((shape) => shape.name === 'A')
    const b = shapes.find((shape) => shape.name === 'B')
    expect(a).toMatchObject({ type: 'node', at: [0, 0], label: 'A' })
    expect(b).toMatchObject({ type: 'box', at: [2, 0], label: 'Bee' })
    const edges = shapes.filter((shape) => shape.type === 'edge')
    expect(edges.map((edge) => edge.type === 'edge' && [edge.direction, edge.label])).toEqual([
      ['forward', 'link'],
      ['forward', undefined],
      ['none', undefined],
      ['none', undefined]
    ])
    // `B <- A` is the edge A -> B; a pair joined more than once bows apart.
    const [first, second, third] = edges
    expect(first.type === 'edge' && first.from).toEqual([0, 0])
    expect(second).toMatchObject({ from: [0, 0], to: [2, 0], style: { dashed: true } })
    expect(first.type === 'edge' && first.bend).toBe(0)
    expect(second.type === 'edge' && second.bend).not.toBe(0)
    expect(third.type === 'edge' && third.bend).not.toBe(second.type === 'edge' && second.bend)
    expect(edges[1]).toMatchObject({
      fromEnd: { type: 'node' },
      toEnd: { type: 'box', label: 'Bee' }
    })
  })

  it('place what no line places: names only edges mention, in layers when the edges point down', () => {
    const shapes = drawn('A -> B\nA -> C\nB -> D')
    const at = (name: string): [number, number] => {
      const shape = shapes.find((candidate) => candidate.name === name)
      if (shape?.type !== 'node') throw new Error(`no node ${name}`)
      return shape.at
    }
    expect(shapes.filter((shape) => shape.type === 'node')).toHaveLength(4)
    expect(at('A')[1]).toBeGreaterThan(at('B')[1])
    expect(at('B')[1]).toBeCloseTo(at('C')[1], 6)
    expect(at('D')[1]).toBeLessThan(at('B')[1])
    expect(at('D')[0]).toBeCloseTo(at('B')[0], 6)
    expect(at('B')[0]).not.toBeCloseTo(at('C')[0], 3)
    // Undirected or looping edges get the force layout: still a place for each, all apart.
    const ring = drawn('A -- B\nB -- C\nC -> A').filter((shape) => shape.type === 'node')
    expect(ring).toHaveLength(3)
    const spots = ring.map((shape) => (shape.type === 'node' ? shape.at.join(',') : ''))
    expect(new Set(spots).size).toBe(3)
    expect(ring.every((shape) => shape.type === 'node' && shape.at.every(Number.isFinite))).toBe(
      true
    )
  })

  it('place an element beside another, as a chain of them needs (#114 step 2)', () => {
    const shapes = drawn(
      [
        'C = box below B: cell',
        'A = node (1, 1)',
        'B = node right of A by 2',
        'D = node above A'
      ].join('\n')
    )
    const at = (name: string): unknown => shapes.find((shape) => shape.name === name)
    expect(at('B')).toMatchObject({ at: [3, 1] })
    expect(at('C')).toMatchObject({ at: [3, 0], label: 'cell' })
    expect(at('D')).toMatchObject({ at: [1, 2] })
    // Beside an element that never comes: left out.
    expect(drawn('point (0, 0)\nE = node left of Nowhere')).toHaveLength(1)
  })

  it('hold another diagram as an element, with its own lines, that edges can reach (#114 step 3)', () => {
    const scene = sceneOf(
      ['T = trace (0, 0, 4, 1): the array', '  5 2 8 1', 'A = node (2, 3): i', 'A -> T'].join('\n')
    )
    const shapes = drawScene(scene, {})
    expect(shapes[0]).toMatchObject({
      type: 'component',
      kind: 'trace',
      at: [0, 0],
      w: 4,
      h: 1,
      source: '5 2 8 1',
      label: 'the array'
    })
    expect(shapes.find((shape) => shape.type === 'edge')).toMatchObject({
      from: [2, 3],
      to: [2, 0.5],
      toEnd: { type: 'rect', w: 4, h: 1 }
    })
    // A scene or a layout is never an element of a scene.
    expect(drawn('scene (0, 0, 1, 1)\n  point (0, 0)\npoint (5, 5)')).toHaveLength(1)
  })

  it('play stages that change what is there, with durations, carrying on from the stage named (#114 step 4)', () => {
    const scene = sceneOf(
      [
        'A -> B',
        'A -> C',
        'B -> D',
        '[Visit A]',
        'A: filled blue',
        '[Visit B and C] 2s',
        'B, C: filled blue',
        '[Only D] from start 1.5s',
        'D: red'
      ].join('\n')
    )
    expect(scene.steps).toEqual(['Visit A', 'Visit B and C', 'Only D'])
    expect(scene.stages).toEqual([{ from: 0 }, { from: 1, seconds: 2 }, { from: 0, seconds: 1.5 }])
    const style = (stage: number, name: string): unknown =>
      drawScene(scene, {}, undefined, stage).find((shape) => shape.name === name)
    expect(style(0, 'A')).toMatchObject({ style: {} })
    expect(style(1, 'A')).toMatchObject({ style: { filled: true, tone: 'blue' }, current: true })
    expect(style(2, 'A')).toMatchObject({ style: { filled: true, tone: 'blue' } })
    expect(style(2, 'A')).not.toHaveProperty('current')
    expect(style(2, 'C')).toMatchObject({ style: { filled: true, tone: 'blue' }, current: true })
    // "from start": the visits are not carried on.
    expect(style(3, 'A')).toMatchObject({ style: {} })
    expect(style(3, 'D')).toMatchObject({ style: { tone: 'red' } })
    // Drawn without a stage, the scene is as written.
    expect(drawScene(scene, {}).find((shape) => shape.name === 'A')).toMatchObject({ style: {} })
  })

  it('hide, show, move and relabel in a stage, and leave out what a stage does not carry', () => {
    const scene = sceneOf(
      [
        'A = node (0, 0)',
        'B = node (1, 0)',
        'A -- B',
        '[Hide]',
        'hide B',
        '[Move]',
        'show B',
        'move A (0, 2)',
        'label A: start',
        '[Aside] from start',
        'C = node (3, 3)'
      ].join('\n')
    )
    const names = (stage: number): string[] =>
      drawScene(scene, {}, undefined, stage).map(
        (shape) => `${shape.type}:${shape.name ?? ''}${shape.ahead ? '?' : ''}`
      )
    expect(names(0)).toEqual(['node:A', 'node:B', 'node:C?', 'edge:'])
    expect(names(1)).toEqual(['node:A', 'node:C?'])
    const moved = drawScene(scene, {}, undefined, 2)
    expect(moved.find((shape) => shape.name === 'A')).toMatchObject({
      at: [0, 2],
      label: 'start',
      current: true
    })
    expect(moved.find((shape) => shape.type === 'edge')).toMatchObject({ from: [0, 2], to: [1, 0] })
    expect(names(3)).toEqual(['node:A', 'node:B', 'node:C', 'edge:'])
    // The view holds every stage, the moved A included.
    expect(sceneView(scene).y[1]).toBeGreaterThan(3)
  })

  it('carry a moved circle, rectangle or diagram with its edges, and leave other auto places alone', () => {
    const scene = sceneOf(
      'C = circle (0, 0, 1)\nR = rect (0, 0, 2, 2)\nD = node (4, 0)\nC -> D\nR -> D\n[Move]\nmove C (0, 3)\nmove R (5, 5)'
    )
    const moved = drawScene(scene, {}, undefined, 1)
    const circle = moved.find((shape) => shape.name === 'C')
    expect(circle?.type === 'circle' && circle.at).toEqual([0, 3])
    const rect = moved.find((shape) => shape.name === 'R')
    if (rect?.type !== 'path') throw new Error('not a path')
    close(rect.points.flat(), [4, 4, 6, 4, 6, 6, 4, 6])
    const edges = moved.filter((shape) => shape.type === 'edge')
    expect(edges.map((edge) => edge.type === 'edge' && edge.from)).toEqual([
      [0, 3],
      [5, 5]
    ])

    const tree = sceneOf('A -> B\nA -> C\nB -> D\n[Move D]\nmove D (5, 5)')
    const at = (stage: number): Record<string, [number, number]> =>
      Object.fromEntries(
        drawScene(tree, {}, undefined, stage).flatMap((shape) =>
          shape.type === 'node' && shape.name ? [[shape.name, shape.at]] : []
        )
      )
    const before = at(0)
    const after = at(1)
    expect(after.D).toEqual([5, 5])
    for (const name of ['A', 'B', 'C']) expect(after[name]).toEqual(before[name])
  })

  it('keep a heading with brackets of its own whole, and read edges while streaming', () => {
    expect(sceneOf('point (0, 0)\n[Compare a[0] and a[1]]\npoint (1, 1)').steps).toEqual([
      'Compare a[0] and a[1]'
    ])
    const streaming = drawn('A -> B\nC -')
    expect(streaming.map((shape) => shape.type)).toEqual(['node', 'node', 'edge'])
    // Changes alone draw nothing yet.
    expect(parseVisual('scene', 'A: red\nhide B')).toBeNull()
  })

  it('read every taught scene example', () => {
    const examples = [...VISUAL_BLOCK_SYNTAX.scene.matchAll(/```scene\n([\s\S]*?)```/g)].map(
      (match) => sceneOf(match[1])
    )
    expect(examples).toHaveLength(3)
    const bfs = examples[1]
    expect(bfs.steps).toHaveLength(3)
    expect(bfs.stages[1]).toEqual({ from: 1, seconds: 2 })
    const last = drawScene(bfs, {}, undefined, 3)
    expect(last.filter((shape) => shape.type === 'node' && shape.style.filled)).toHaveLength(5)
  })
})

describe('edges that change in a scene', () => {
  const edgesAt = (source: string, stage?: number): Array<Extract<DrawnShape, { type: 'edge' }>> =>
    drawScene(sceneOf(source), {}, undefined, stage).flatMap((shape) =>
      shape.type === 'edge' ? [shape] : []
    )

  it('are meant by their two ends, whichever way round', () => {
    const source = 'A -> B\nB -- C\n[Off]\nhide A -> B, C -- B\n[On]\nshow B -- A\nlabel A -> B: 7'
    expect([0, 1, 2].map((stage) => edgesAt(source, stage).length)).toEqual([2, 0, 1])
    expect(edgesAt(source, 2)[0]).toMatchObject({ label: '7', current: true })
  })

  it('stay one edge when written again in a later stage, with the new look', () => {
    const source =
      'A -> B: 0/9\nB -> A\n[Take it]\nA -> B red\n[Send 4]\nA -> B: 4/9\n[Done]\nA -> B: plain blue'
    const [start, taken, sent, done] = [0, 1, 2, 3].map((stage) => edgesAt(source, stage))
    expect([start, taken, sent, done].map((edges) => edges.length)).toEqual([2, 2, 2, 2])
    expect(start[0]).toMatchObject({ label: '0/9', style: {} })
    expect(taken[0]).toMatchObject({ label: '0/9', style: { tone: 'red' } })
    expect(sent[0]).toMatchObject({ label: '4/9', style: { tone: 'red' } })
    expect(done[0]).toMatchObject({ label: '4/9', style: { tone: 'blue' } })
    // Two in one stage are two edges, as between bridges.
    expect(edgesAt('A -- B\nA -- B')).toHaveLength(2)
  })

  it('come back when written again after being hidden, and are new where the first is not', () => {
    const source =
      'A -- B\n[Cut]\nhide A -- B\n[Join]\nB -- A\n[Other way] from start\nB -> A\n[On] from start\nB -> A'
    expect([0, 1, 2, 3, 4].map((stage) => edgesAt(source, stage).length)).toEqual([2, 1, 2, 2, 2])
  })

  it('may be hidden and joined the other way in one stage, as a rotation does', () => {
    const source = 'X -> Y\nY -> B\n[Turn]\nhide X -> Y, B <- Y\nY -> X\n[Then]\nX -> B'
    const pairsAt = (stage: number): string[] => {
      const shapes = drawScene(sceneOf(source), {}, undefined, stage)
      const nameAt = (at: number[]): string | undefined =>
        shapes.find((shape) => shape.type === 'node' && shape.at.join() === at.join())?.name
      return shapes.flatMap((shape) =>
        shape.type === 'edge' && !shape.ahead ? [`${nameAt(shape.from)}${nameAt(shape.to)}`] : []
      )
    }
    expect([0, 1, 2].map(pairsAt)).toEqual([['XY', 'YB'], ['YX'], ['YX', 'XB']])
  })

  it('join elements called x and y, which a range line does not get in the way of', () => {
    const scene = sceneOf(
      'x: -2 | 2\ny: -1 | 3\nx = node (0, 2)\nY = node (1, 0)\nx -- Y\nx, Y: red'
    )
    expect([scene.xRange, scene.yRange]).toEqual([
      [-2, 2],
      [-1, 3]
    ])
    const shapes = drawScene(scene, {})
    expect(shapes.map((shape) => shape.type)).toEqual(['node', 'node', 'edge'])
    expect(shapes[0].style.tone).toBe('red')
  })
})

describe('arrays in a scene', () => {
  const stageOf = (source: string, stage?: number): DrawnShape[] =>
    drawScene(sceneOf(source), {}, undefined, stage)
  const cell = (shapes: DrawnShape[], name: string): DrawnShape => {
    const found = shapes.find((shape) => shape.name === name)
    if (!found) throw new Error(`no ${name}`)
    return found
  }
  const place = (shapes: DrawnShape[], name: string): number[] => {
    const shape = cell(shapes, name)
    return shape.type === 'path' || shape.type === 'edge' ? [] : shape.at
  }

  it('stand on their first cell, a unit a cell, rows downwards', () => {
    const shapes = stageOf('M = array (2, 5): 1 2 3 / 4 _ 6')
    const cells = shapes.filter((shape) => shape.type === 'cell')
    expect(cells.map((shape) => shape.label)).toEqual(['1', '2', '3', '4', undefined, '6'])
    close(place(shapes, 'M[0,0]'), [2, 5])
    close(place(shapes, 'M[1,2]'), [4, 4])
  })

  it('take cells that hold spaces, and rows on lines of their own', () => {
    expect(
      stageOf('array: next item | 1/2').flatMap((s) => (s.type === 'cell' ? s.label : []))
    ).toEqual(['next item', '1/2'])
    const rows = stageOf('M = array (0, 0) indexed:\n  1 2\n  3 4\npoint (5, 5)')
    expect(rows.filter((shape) => shape.type === 'cell')).toHaveLength(4)
    expect(rows.some((shape) => shape.type === 'dot')).toBe(true)
  })

  it('are stacked when no line places them, and placed beside others by their outlines', () => {
    const shapes = stageOf('A = array: 1 2\nB = array: 3 4\nC = array right of A by 1: 5 6')
    const [a, b] = [place(shapes, 'A'), place(shapes, 'B')]
    close([a[0] - b[0], a[1] - b[1]], [0, 2])
    close([place(shapes, 'C')[0] - a[0]], [3])
    // Below one cell, an array starts under it.
    const under = stageOf('A = array (0, 0): 1 2 3\nB = array below A[1]: 7 8')
    expect(place(under, 'B[0,0]')[0]).toBeCloseTo(1, 6)
  })

  it('are named cell by cell, in any of the ways code names them', () => {
    const source =
      'A = array (0, 0): 1 2 3 4\nM = array (0, 5): 1 2 3 / 4 5 6\n' +
      'A[1..2]: filled blue\nA[3]: red\nM[1, *]: filled green\nM[:, 0]: orange\nM[0][2]: gray'
    const shapes = stageOf(source)
    const tones = (name: string): string | undefined => cell(shapes, name).style.tone
    expect([0, 1, 2, 3].map((k) => tones(`A[0,${k}]`))).toEqual([undefined, 'blue', 'blue', 'red'])
    expect(['M[1,0]', 'M[1,1]', 'M[0,0]', 'M[0,2]'].map(tones)).toEqual([
      'orange',
      'green',
      'orange',
      'gray'
    ])
    // A slice ends before its last number, as in Python; a cell that is not there is no cell.
    const sliced = stageOf('A = array (0, 0): 1 2 3 4\nA[1:3]: red\nA[9] -> A[0]')
    expect(sliced.filter((shape) => shape.style.tone === 'red')).toHaveLength(2)
    expect(sliced.filter((shape) => shape.type === 'node' || shape.type === 'edge')).toEqual([])
  })

  it('are joined cell to cell, also by a repeat, an arrow in one row leaping over it', () => {
    const shapes = stageOf(
      'A = array (0, 3): 1 2 3\nB = array (0, 0): 1 2 3\nrepeat k (0, 2)\n  A[k] -> B[2-k]\nA[0] -> A[2]'
    )
    const edges = shapes.filter((shape) => shape.type === 'edge')
    expect(edges.map((edge) => [...edge.from, ...edge.to])).toEqual([
      [0, 3, 2, 0],
      [1, 3, 1, 0],
      [2, 3, 0, 0],
      [0, 3, 2, 3]
    ])
    expect(edges.map((edge) => Math.abs(edge.bend) >= 0.5)).toEqual([false, false, false, true])
  })

  it('join a run of cells from the one nearest the other end', () => {
    const shapes = stageOf(
      'M = array (0, 0): 1 2 3 / 4 5 6\nv = array (5, 0): 7 / 8\nM[0,*] -> v[0]'
    )
    const [edge] = shapes.filter((shape) => shape.type === 'edge')
    expect([edge.from, edge.to]).toEqual([
      [2, 0],
      [5, 0]
    ])
  })

  it('change in a stage: a value, a pointer moved along, a move of the whole', () => {
    const source =
      'A = array (0, 0): 5 2 8\ni = node below A[0]\n[On]\nmove i below A[2]\nlabel A[1]: 7\n' +
      '[Up]\nmove A (0, 4)\n[Off]\nmove i below A[9]'
    const [start, on, up, off] = [0, 1, 2, 3].map((stage) => stageOf(source, stage))
    expect(place(start, 'i')[0]).toBe(0)
    expect(place(on, 'i')[0]).toBe(2)
    expect(cell(start, 'A[0,1]').label).toBe('2')
    expect(cell(on, 'A[0,1]').label).toBe('7')
    // The pointer goes where its cell goes; sent beside no cell, it stays where it was.
    close(place(up, 'A[0,2]'), [2, 4])
    close([place(up, 'i')[1] - place(on, 'i')[1]], [4])
    close(place(off, 'i'), place(up, 'i'))
  })

  it('swap two values, whose index then names what stands there', () => {
    const source = 'A = array (0, 0): 5 2 8 1\n[Swap]\nswap A[0], A[3]\n[Done]\nA[0]: filled green'
    const [before, after, done] = [0, 1, 2].map((stage) => stageOf(source, stage))
    expect(cell(after, 'A[0,0]').label).toBe('1')
    expect(cell(after, 'A[0,3]').label).toBe('5')
    close(place(after, 'A[0,0]'), [0, 0])
    expect(cell(done, 'A[0,0]')).toMatchObject({ label: '1', style: { tone: 'green' } })
    // The same shape is followed from one place to the other.
    const five = after.find((shape) => shape.label === '5')
    const was = before.find((shape) => shape.id === five?.id)
    if (!five || !was) throw new Error('no 5')
    expect(was.label).toBe('5')
    expect(shapeShift(five, was)).toEqual([3, 0])
    expect(shapeBetween(five, was, 0.5)).toMatchObject({ at: [1.5, 0] })
    expect(shapeShift(cell(after, 'A[0,1]'), cell(before, 'A[0,1]'))).toBeNull()
  })

  it('sent on before they are there, go on from where they are', () => {
    const source =
      'A = node (0, 0)\n[Right]\nmove A to (4, 0)\n[Up]\nmove A to (4, 2)\n[Back]\nmove A to (0, 0)'
    const at = (from: Parameters<typeof glideStart>[0]): DrawnShape =>
      cell([...glideStart(from, (stage) => stageOf(source, stage)).values()], 'A')
    expect(at(1)).toMatchObject({ at: [4, 0] })
    const right = { from: 0, to: 1, along: 0.25 }
    expect(at(right)).toMatchObject({ at: [1, 0] })
    expect(at({ from: right, to: 2, along: 0 })).toMatchObject({ at: [1, 0] })
    expect(at({ from: right, to: 2, along: 0.5 })).toMatchObject({ at: [2.5, 1] })
  })

  it('change without any stage too: lines before a heading are how the scene starts', () => {
    const shapes = stageOf('A = node (0, 0)\nA: filled blue')
    expect(cell(shapes, 'A').style).toEqual({ filled: true, tone: 'blue' })
  })

  it('are in view whole, with the numbers under them', () => {
    const view = sceneView(sceneOf('A = array (0, 0) indexed: 1 2 3 4'))
    expect(view.x[0]).toBeLessThan(-0.5)
    expect(view.x[1]).toBeGreaterThan(3.5)
    expect(view.y[0]).toBeLessThan(-1)
  })
})
