import { describe, expect, it } from 'vitest'
import { VISUAL_BLOCK_SYNTAX } from '@delta/core/prompts'
import type { VisualBlockKind } from '@delta/core/prompts'
import type { LayoutGroup, LayoutPanel, Visual } from '../src/lib/visuals'
import { LAYOUT_PANEL_LIMIT, isVisualLanguage, parseVisual, splitItem } from '../src/lib/visuals'

/** The example in each syntax note, as the model would copy it. */
function example(kind: VisualBlockKind): string {
  const match = new RegExp('```' + kind + '\\n([\\s\\S]*?)```').exec(VISUAL_BLOCK_SYNTAX[kind])
  return match?.[1] ?? ''
}

describe('diagram blocks', () => {
  it('know their languages and nothing else', () => {
    expect(isVisualLanguage('flow')).toBe(true)
    expect(isVisualLanguage('matrix')).toBe(true)
    expect(isVisualLanguage('python')).toBe(false)
    expect(isVisualLanguage('toString')).toBe(false)
    expect(isVisualLanguage(undefined)).toBe(false)
  })

  it('split a title from its detail only at a colon and a space', () => {
    expect(splitItem('Water split: releases oxygen')).toEqual({
      title: 'Water split',
      detail: 'releases oxygen'
    })
    expect(splitItem('10:30 meeting')).toEqual({ title: '10:30 meeting' })
    expect(splitItem('- **Step one**')).toEqual({ title: 'Step one' })
    expect(splitItem('   ')).toBeNull()
  })

  it('draw every example the model is taught', () => {
    for (const kind of Object.keys(VISUAL_BLOCK_SYNTAX) as VisualBlockKind[]) {
      expect(parseVisual(kind, example(kind)), kind).not.toBeNull()
    }
  })

  it('read a flow as steps in order', () => {
    const visual = parseVisual('flow', example('flow'))
    expect(visual?.kind === 'flow' && visual.items.map((item) => item.title)).toEqual([
      'Light absorbed',
      'Water split',
      'Sugar built'
    ])
  })

  it('nest a tree by indentation', () => {
    const visual = parseVisual('tree', example('tree'))
    if (visual?.kind !== 'tree') throw new Error('not a tree')
    const [cell] = visual.roots
    expect(cell.title).toBe('Cell')
    expect(cell.children.map((child) => child.title)).toEqual(['Nucleus', 'Cytoplasm', 'Membrane'])
    expect(cell.children[1].children.map((child) => child.title)).toEqual([
      'Mitochondria',
      'Ribosomes'
    ])
  })

  it('read a matrix with its axes and four quadrants', () => {
    const visual = parseVisual('matrix', example('matrix'))
    if (visual?.kind !== 'matrix') throw new Error('not a matrix')
    expect(visual.x).toEqual(['urgent', 'not urgent'])
    expect(visual.y).toEqual(['unimportant', 'important'])
    expect(visual.sections.map((section) => section.heading)).toEqual([
      'Do now',
      'Schedule',
      'Delegate',
      'Drop'
    ])
  })

  it('read a venn as left, right and shared', () => {
    const visual = parseVisual('venn', example('venn'))
    if (visual?.kind !== 'venn') throw new Error('not a venn')
    expect(visual.sections.map((section) => section.items)).toEqual([
      ['two identical cells'],
      ['four varied cells'],
      ['copy DNA first']
    ])
  })

  it('draw what has arrived while a block is still streaming, and nothing before', () => {
    expect(parseVisual('cycle', '')).toBeNull()
    const partial = parseVisual('cycle', 'Evaporation: water turns to vap')
    expect(partial?.kind === 'cycle' && partial.items).toHaveLength(1)
  })

  it('read a graph: curves, a vertical line, the range and marked points', () => {
    const visual = parseVisual(
      'graph',
      'y = x^2 - 2\nf(x) = 2x + 1\nx = 1\nx: -4 | 4\npoint: (0, -2) vertex\nthis is not math'
    )
    if (visual?.kind !== 'graph') throw new Error('not a graph')
    expect(visual.curves.map((curve) => curve.label)).toEqual(['y = x^2 - 2', 'f(x) = 2x + 1'])
    expect(visual.curves[0].fn(3)).toBe(7)
    expect(visual.verticals.map((line) => [line.x(NaN), line.label])).toEqual([[1, 'x = 1']])
    expect(visual.xRange).toEqual([-4, 4])
    expect(visual.points.map((p) => [p.x(NaN), p.y(NaN), p.label])).toEqual([[0, -2, 'vertex']])
    expect(visual.params).toEqual([])
  })

  it('read a button as a slider from 0 to 1 that carries its words', () => {
    const graph = parseVisual('graph', 'y = x + t\nbutton t: Add one\nbutton y: no\nbutton: no')
    if (graph?.kind !== 'graph') throw new Error('not a graph')
    expect(graph.params).toEqual([{ name: 't', min: 0, max: 1, start: 0, button: 'Add one' }])
    expect(graph.curves[0].fn(2, { t: 1 })).toBe(3)
    const scene = parseVisual('scene', 'button t: Move\nA = node (t, 0)')
    if (scene?.kind !== 'scene') throw new Error('not a scene')
    expect(scene.params.map((param) => param.button)).toEqual(['Move'])
  })

  it('read a graph parameter as a slider that curves, lines and points may use', () => {
    const visual = parseVisual(
      'graph',
      'y = a*sin(x) + k\nx = t\npoint: (t, a*sin(t)) here\na: 0 | 3 | 2\nt: -6 | 6\nk: 2 | 4\nx: -8 | 8\ne: 0 | 1'
    )
    if (visual?.kind !== 'graph') throw new Error('not a graph')
    // A parameter may be declared after the line that uses it; x, y and e are never one.
    expect(visual.params).toEqual([
      { name: 'a', min: 0, max: 3, start: 2 },
      { name: 't', min: -6, max: 6, start: 1 },
      { name: 'k', min: 2, max: 4, start: 3 }
    ])
    expect(visual.xRange).toEqual([-8, 8])
    const vars = { a: 2, t: Math.PI / 2, k: 1 }
    expect(visual.curves[0].fn(Math.PI / 2, vars)).toBeCloseTo(3)
    expect(visual.verticals[0].x(NaN, vars)).toBeCloseTo(Math.PI / 2)
    expect(visual.points[0].y(NaN, vars)).toBeCloseTo(2)
  })

  it('leave out a line that names a parameter nobody declared', () => {
    const visual = parseVisual('graph', 'y = b*x\ny = x')
    expect(visual?.kind === 'graph' && visual.curves.map((curve) => curve.label)).toEqual(['y = x'])
  })

  it('read a chart: its title and one bar per line', () => {
    const visual = parseVisual('chart', 'title: Population\nCanada: 40,100,000\nIceland: 0.39')
    expect(visual).toEqual({
      kind: 'chart',
      title: 'Population',
      frames: [
        {
          heading: '',
          bars: [
            { label: 'Canada', value: 40100000 },
            { label: 'Iceland', value: 0.39 }
          ]
        }
      ]
    })
  })

  it('read a chart with headings as frames, dropping one with no bars yet', () => {
    const visual = parseVisual('chart', '[1990]\nA: 1\nB: 2\n[2020]\nA: 3\n[2050]')
    if (visual?.kind !== 'chart') throw new Error('not a chart')
    expect(visual.frames.map((frame) => [frame.heading, frame.bars.length])).toEqual([
      ['1990', 2],
      ['2020', 1]
    ])
  })

  it('read a trace: a frame per caption, marked cells, and cells that hold spaces', () => {
    const visual = parseVisual('trace', example('trace'))
    if (visual?.kind !== 'trace') throw new Error('not a trace')
    expect(visual.frames).toHaveLength(4)
    expect(visual.frames[2].caption).toBe('Swap them')
    expect(visual.frames[2].rows).toEqual([
      [
        { text: '2', marked: true },
        { text: '5', marked: true },
        { text: '8', marked: false },
        { text: '1', marked: false }
      ]
    ])
    const table = parseVisual(
      'trace',
      'head: | R | r\n|---|---|---|\n| R | RR* | Rr |\nr | Rr | r r'
    )
    if (table?.kind !== 'trace') throw new Error('not a trace')
    expect(table.head).toEqual(['', 'R', 'r'])
    expect(table.frames).toHaveLength(1)
    expect(table.frames[0].rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['R', 'RR', 'Rr'],
      ['r', 'Rr', 'r r']
    ])
    expect(table.frames[0].rows[0][1].marked).toBe(true)
  })

  it('read matrices side by side, a sign between them, each value its own cell', () => {
    const visual = parseVisual(
      'trace',
      '[Row 1, column 2]\n1* 2* | × | 5 6* | = | 19 22*\n3 4 |   | 7 8* |   | _ _\n'
    )
    if (visual?.kind !== 'trace') throw new Error('not a trace')
    expect(visual.parts).toEqual([
      { span: 2 },
      { span: 1, sign: true },
      { span: 2 },
      { span: 1, sign: true },
      { span: 2 }
    ])
    const [first, second] = visual.frames[0].rows
    expect(first.map((cell) => cell.text)).toEqual(['1', '2', '×', '5', '6', '=', '19', '22'])
    expect(first.flatMap((cell) => (cell.marked ? [cell.text] : []))).toEqual(['1', '2', '6', '22'])
    expect(second.map((cell) => cell.text)).toEqual(['3', '4', '', '7', '8', '', '', ''])
    // An empty entry is still a cell; the place beside a sign is not.
    expect(second.map((cell) => cell.blank ?? false).indexOf(true)).toBe(6)
  })

  it('keep matrices drawn as matrices while a later row streams in, letter by letter', () => {
    const first = '[Row 1, column 1]\n1* 2* | × | 5* 6 | = | 19 _\n'
    const rest = '3 4 | × | 7* 8 | = | _ _\n[Row 1, column 2]\n1* 2* | × | 5 6* | = | 19 22'
    for (let end = 0; end <= rest.length; end += 1) {
      const visual = parseVisual('trace', first + rest.slice(0, end))
      if (visual?.kind !== 'trace') throw new Error('not a trace')
      expect([rest.slice(0, end), visual.parts?.length]).toEqual([rest.slice(0, end), 5])
      const widths = visual.frames.flatMap(({ rows }) => rows.map((row) => row.length))
      expect(new Set(widths)).toEqual(new Set([8]))
    }
    const visual = parseVisual('trace', `${first}3 4 | × | 7*`)
    if (visual?.kind !== 'trace') throw new Error('not a trace')
    expect(visual.frames[0].rows[1].map((cell) => cell.text)).toEqual([
      ...['3', '4', '×', '7', '', '', '', '']
    ])
  })

  it('leave the rows under a shorter matrix empty, also when that begins or ends the row', () => {
    const visual = parseVisual(
      'trace',
      'head: A | | v | | Av\n1 2 3 | × | 1 | = | 14\n4 5 6 | | 2 | | 32\n | | 3 | | \n'
    )
    if (visual?.kind !== 'trace') throw new Error('not a trace')
    expect(visual.parts?.map((part) => part.span)).toEqual([3, 1, 1, 1, 1])
    expect(visual.frames[0].rows[2].map((cell) => cell.text)).toEqual(['', '', '', '', '3', '', ''])
  })

  it('leave a table of signs or of words as the table it is', () => {
    for (const source of [
      'head: x | f | sign\n1 | 2 | +\n2 | -3 | -\n',
      'red bull | = | blue sky\none two | = | six ten\n'
    ]) {
      const visual = parseVisual('trace', source)
      if (visual?.kind !== 'trace') throw new Error('not a trace')
      expect(visual.parts).toBeUndefined()
      expect(visual.frames[0].rows[0]).toHaveLength(3)
    }
  })

  it('keeps a trace row of dashes standing for empty cells', () => {
    const filling = parseVisual('trace', '[Start: nothing filled]\n- - -\n[Fill the first]\n1* - -')
    if (filling?.kind !== 'trace') throw new Error('not a trace')
    expect(filling.frames.map((frame) => frame.caption)).toEqual([
      'Start: nothing filled',
      'Fill the first'
    ])
    expect(filling.frames[0].rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['-', '-', '-']
    ])
    const piped = parseVisual('trace', '| a | b |\n|:--|--:|\n| - | - |')
    if (piped?.kind !== 'trace') throw new Error('not a trace')
    expect(piped.frames[0].rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['a', 'b'],
      ['-', '-']
    ])
  })

  it('read a network: links, chains, directions and a label that holds a dash', () => {
    const visual = parseVisual(
      'network',
      'Idle -> Running: start -- now\nrunning <-> Paused\nPaused -- Idle -> Done\nAlone\nIdle ->'
    )
    if (visual?.kind !== 'network') throw new Error('not a network')
    expect(visual.nodes).toEqual(['Idle', 'Running', 'Paused', 'Done', 'Alone'])
    expect(visual.edges).toEqual([
      { from: 0, to: 1, direction: 'forward', label: 'start -- now' },
      { from: 1, to: 2, direction: 'both' },
      { from: 2, to: 0, direction: 'none' },
      { from: 0, to: 3, direction: 'forward' }
    ])
  })

  it('read a link written backwards as the forward link it means', () => {
    const visual = parseVisual('network', 'Fox <- Rabbit: eats\nRabbit <-- Grass\nOwl ← Mouse')
    if (visual?.kind !== 'network') throw new Error('not a network')
    expect(visual.nodes).toEqual(['Fox', 'Rabbit', 'Grass', 'Owl', 'Mouse'])
    expect(visual.edges).toEqual([
      { from: 1, to: 0, direction: 'forward', label: 'eats' },
      { from: 2, to: 1, direction: 'forward' },
      { from: 4, to: 3, direction: 'forward' }
    ])
  })

  it('read chart values with a currency sign or an exponent, and leave out ones that are not a number', () => {
    const visual = parseVisual(
      'chart',
      'Revenue: $1,200\nLoss: -$5\nPopulation: 1.2e6\nShare: 3/4\nCells: 5 × 10^6\nRate: 3.5%'
    )
    if (visual?.kind !== 'chart') throw new Error('not a chart')
    expect(visual.frames[0].bars).toEqual([
      { label: 'Revenue', value: 1200 },
      { label: 'Loss', value: -5 },
      { label: 'Population', value: 1200000 },
      { label: 'Rate', value: 3.5 }
    ])
  })
})

function layoutOf(source: string): Extract<Visual, { kind: 'layout' }> | null {
  const visual = parseVisual('layout', source)
  return visual?.kind === 'layout' ? visual : null
}

describe('layout blocks', () => {
  it('read the taught example as a captioned row of a flow and a cycle', () => {
    const layout = layoutOf(example('layout'))
    expect(layout?.caption).toBe('Photosynthesis in two stages')
    expect(layout?.root.arrange).toBe('row')
    const [flow, cycle] = layout?.root.children as LayoutPanel[]
    expect(flow).toMatchObject({ type: 'panel', kind: 'flow', caption: 'Light reactions' })
    expect(flow.visual?.kind === 'flow' && flow.visual.items.length).toBe(2)
    expect(cycle).toMatchObject({ kind: 'cycle', caption: 'Calvin cycle' })
    expect(cycle.visual?.kind === 'cycle' && cycle.visual.items.length).toBe(3)
  })

  it('keep a tree panel its own levels and nest arrangements', () => {
    const layout = layoutOf(
      [
        'grid 3: Parts',
        '  tree: Cell',
        '    Cell',
        '      Nucleus',
        '      Membrane',
        '  column',
        '    chart',
        '      A: 1',
        '    venn',
        '      [X]',
        '      - x'
      ].join('\n')
    )
    const root = layout?.root as LayoutGroup
    expect(root).toMatchObject({ arrange: 'grid', columns: 3, caption: 'Parts' })
    const tree = root.children[0] as LayoutPanel
    expect(tree.source).toBe('Cell\n  Nucleus\n  Membrane')
    expect(tree.visual?.kind === 'tree' && tree.visual.roots[0].children.length).toBe(2)
    const column = root.children[1] as LayoutGroup
    expect(column.arrange).toBe('column')
    expect(column.children.map((child) => child.type === 'panel' && child.kind)).toEqual([
      'chart',
      'venn'
    ])
  })

  it('stack top-level diagrams in a column and skip what is not a diagram', () => {
    const layout = layoutOf(
      'flow\n  A\n  B\nlayout\n  flow\n    C\npython\n  x = 1\ntimeline\n  1900: x'
    )
    expect(layout?.root.arrange).toBe('column')
    expect(layout?.root.children.map((child) => child.type === 'panel' && child.kind)).toEqual([
      'flow',
      'timeline'
    ])
  })

  it('draw a panel that is still streaming as its text, and nothing before any panel', () => {
    expect(layoutOf('caption: Two views\nrow')).toBeNull()
    const layout = layoutOf('row\n  flow: First\n    A\n  cycle: Second')
    const [, partial] = layout?.root.children as LayoutPanel[]
    expect(partial).toMatchObject({ kind: 'cycle', visual: null, source: '' })
  })

  it('stop at the panel limit and the depth limit', () => {
    const many = Array.from({ length: LAYOUT_PANEL_LIMIT + 2 }, () => 'flow\n  A').join('\n')
    expect(layoutOf(many)?.root.children).toHaveLength(LAYOUT_PANEL_LIMIT)
    const deep = layoutOf('row\n  column\n    row\n      column\n        flow\n          A')
    const first = deep?.root.children[0] as LayoutGroup
    const second = first.children[0] as LayoutGroup
    expect(second.arrange).toBe('row')
    expect(second.children[0]).toMatchObject({ type: 'panel', kind: 'flow' })
  })

  it('draw a mermaid flowchart as a network: ids, labels, link words and chains (#116)', () => {
    const visual = parseVisual(
      'mermaid',
      [
        'flowchart LR',
        '  A[Light] -->|drives| B(Photosynthesis)',
        '  B --> C{{Glucose}} --> D[(Store)]',
        '  B -- releases --> E["Oxygen gas"]',
        '  E & C -.-> F((Respiration)); F --- A',
        '  F <--> B',
        '  classDef hot fill:#f00',
        '  %% a comment',
        '  G'
      ].join('\n')
    )
    if (visual?.kind !== 'network') throw new Error('not a network')
    expect(visual.nodes).toEqual([
      'Light',
      'Photosynthesis',
      'Glucose',
      'Store',
      'Oxygen gas',
      'Respiration',
      'G'
    ])
    expect(visual.edges).toEqual([
      { from: 0, to: 1, direction: 'forward', label: 'drives' },
      { from: 1, to: 2, direction: 'forward' },
      { from: 2, to: 3, direction: 'forward' },
      { from: 1, to: 4, direction: 'forward', label: 'releases' },
      { from: 4, to: 5, direction: 'forward' },
      { from: 2, to: 5, direction: 'forward' },
      { from: 5, to: 0, direction: 'none' },
      { from: 5, to: 1, direction: 'both' }
    ])
  })

  it('draw no other kind of mermaid diagram, and read a flowchart while it streams', () => {
    expect(parseVisual('mermaid', 'sequenceDiagram\n  A->>B: hi')).toBeNull()
    expect(parseVisual('mermaid', 'flowchart TD')).toBeNull()
    const streaming = parseVisual('mermaid', 'graph TD\n  A[One] --> B[Tw')
    expect(streaming?.kind === 'network' && streaming.nodes).toEqual(['One'])
  })

  it('read a flowchart on one line, a node named End, and the trapezoid shapes', () => {
    const oneLine = parseVisual('mermaid', 'graph LR; A-->B; B-->C')
    expect(oneLine?.kind === 'network' && oneLine.nodes).toEqual(['A', 'B', 'C'])
    expect(oneLine?.kind === 'network' && oneLine.edges).toHaveLength(2)
    const end = parseVisual('mermaid', 'flowchart TD\n  Start --> End\n  End[Finish]\n  end')
    expect(end?.kind === 'network' && end.nodes).toEqual(['Start', 'Finish'])
    const shapes = parseVisual('mermaid', 'flowchart TD\n  A[/Input\\] --> B[\\Output/]')
    expect(shapes?.kind === 'network' && shapes.nodes).toEqual(['Input', 'Output'])
  })
})
