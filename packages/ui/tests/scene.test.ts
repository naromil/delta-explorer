import { describe, expect, it } from 'vitest'
import { VISUAL_BLOCK_SYNTAX } from '@delta/core/prompts'
import type { DrawnShape, SceneVisual } from '../src/lib/scene'
import {
  SCENE_REPEAT_LIMIT,
  drawScene,
  firstSceneStep,
  sceneValues,
  sceneView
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
})
