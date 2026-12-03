/**
 * The scene language (review #90, step 2): a drawing in its own coordinate plane, written line
 * by line like every other diagram, so a scene still streaming draws what has arrived.
 *
 *   caption: what the whole shows          x: 0 | 10   y: 0 | 6   (the view; y points up)
 *   a: 0 | 60 | 30                         a slider, as in `graph`
 *   let h = 3 sin(a pi/180)                a value computed from sliders and earlier lets
 *   point (x, y) · line (x, y) (x, y) … · arrow (x, y) (x, y) … · polygon (x, y) (x, y) (x, y) …
 *   circle (x, y, r) · rect (x, y, w, h) · text (x, y): words · plot: sin(x) · plot (0, 6): x^2
 *   group (dx, dy, turn°)                  what is indented under it, moved and turned
 *   repeat k (1, 5)                        what is indented under it, once for each whole k
 *   [Heading]                              a step: what follows appears from that step on
 *
 * A shape may end with style words (`dashed`, `filled`, a tone such as `blue`) and `: label`.
 * Numbers are expressions read by `math-expression.ts`; nothing the model writes runs as code.
 * A scene that arranges (`row`, `column`, `grid N` or a diagram's kind) is a layout: that is
 * handled in `visuals.ts`, so every layout is a scene too.
 */
import type { Fn, Vars } from './math-expression'
import { compileExpression, isParameterName } from './math-expression'
import type { GraphParam } from './sliders'
import { parameterCorners, parseParam, parseRange, startValues } from './sliders'

export const SCENE_TONES = ['blue', 'red', 'green', 'orange', 'purple', 'gray'] as const
export type SceneTone = (typeof SCENE_TONES)[number]

export interface SceneStyle {
  tone?: SceneTone
  dashed?: boolean
  filled?: boolean
}

/** A coordinate pair, each an expression of the sliders, lets and repeat counters in scope. */
export interface ScenePair {
  x: Fn
  y: Fn
}

interface Placed {
  /** The step it appears at: 0 before any `[Heading]`, 1 after the first, and so on. */
  step: number
}

export type SceneShape = Placed &
  SceneStyle &
  (
    | { type: 'point'; at: ScenePair; label?: string }
    | { type: 'path'; points: ScenePair[]; closed: boolean; arrow: boolean; label?: string }
    | { type: 'circle'; at: ScenePair; r: Fn; label?: string }
    | { type: 'rect'; at: ScenePair; w: Fn; h: Fn; label?: string }
    | { type: 'text'; at: ScenePair; label: string }
    | { type: 'plot'; fn: Fn; from?: Fn; to?: Fn }
  )

export interface SceneGroup extends Placed {
  type: 'group'
  move?: ScenePair
  /** Degrees, counter-clockwise, about the group's moved origin. */
  turn?: Fn
  children: SceneNode[]
}

export interface SceneRepeat extends Placed {
  type: 'repeat'
  name: string
  from: Fn
  to: Fn
  children: SceneNode[]
}

export type SceneNode = SceneShape | SceneGroup | SceneRepeat

export interface SceneVisual {
  kind: 'scene'
  caption?: string
  xRange?: [number, number]
  yRange?: [number, number]
  params: GraphParam[]
  lets: Array<{ name: string; fn: Fn }>
  /** The `[Heading]` of each step after the first; empty when the scene does not step. */
  steps: string[]
  nodes: SceneNode[]
}

export const SCENE_PARAM_LIMIT = 3
export const SCENE_LET_LIMIT = 8
export const SCENE_DEPTH_LIMIT = 4
export const SCENE_REPEAT_LIMIT = 40
/** Drawn shapes in all, after every repeat is unrolled. */
export const SCENE_SHAPE_LIMIT = 160
const PLOT_SAMPLES = 240

/* ---- Reading ---- */

function indentOf(line: string): number {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? ''
  return lead.replace(/\t/g, '  ').length
}

function plainLabel(text: string): string {
  return text
    .replace(/(\*\*|__|`)/g, '')
    .replace(/^["“']|["”']$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * `(a, b) (c, d) words: label` → the bracketed groups split at their top-level commas, the
 * words after them, and the label. A group that does not close (still streaming) is null.
 */
function splitArguments(
  text: string
): { groups: string[][]; words: string[]; label?: string } | null {
  const groups: string[][] = []
  let i = 0
  for (;;) {
    while (text[i] === ' ' || text[i] === '\t') i += 1
    if (text[i] !== '(') break
    let depth = 0
    let start = i + 1
    const parts: string[] = []
    let closed = false
    for (; i < text.length; i += 1) {
      const char = text[i]
      if (char === '(') depth += 1
      else if (char === ')') {
        depth -= 1
        if (depth === 0) {
          parts.push(text.slice(start, i).trim())
          closed = true
          i += 1
          break
        }
      } else if (char === ',' && depth === 1) {
        parts.push(text.slice(start, i).trim())
        start = i + 1
      }
    }
    if (!closed) return null
    groups.push(parts)
  }
  const rest = text.slice(i)
  const colon = rest.search(/:(\s|$)/)
  const words = (colon < 0 ? rest : rest.slice(0, colon)).trim().split(/\s+/).filter(Boolean)
  const label = colon < 0 ? undefined : plainLabel(rest.slice(colon + 1)) || undefined
  return { groups, words, ...(label ? { label } : {}) }
}

function readStyle(words: string[]): SceneStyle | null {
  const style: SceneStyle = {}
  for (const word of words.map((w) => w.toLowerCase())) {
    if (word === 'dashed') style.dashed = true
    else if (word === 'filled') style.filled = true
    else if ((SCENE_TONES as readonly string[]).includes(word)) style.tone = word as SceneTone
    else return null
  }
  return style
}

interface Scope {
  names: string[]
}

function expression(text: string, scope: Scope): Fn | null {
  return text.trim() === '' ? null : compileExpression(text, scope.names)
}

function pair(parts: string[] | undefined, scope: Scope): ScenePair | null {
  if (!parts || parts.length !== 2) return null
  const x = expression(parts[0], scope)
  const y = expression(parts[1], scope)
  return x && y ? { x, y } : null
}

function numbers(parts: string[] | undefined, count: number, scope: Scope): Fn[] | null {
  if (!parts || parts.length !== count) return null
  const fns = parts.map((part) => expression(part, scope))
  return fns.every((fn): fn is Fn => fn !== null) ? fns : null
}

const SHAPE_WORDS = ['point', 'line', 'arrow', 'polygon', 'circle', 'rect', 'text'] as const

/** One shape line, or null when it does not read (yet). */
function readShape(word: string, rest: string, scope: Scope, step: number): SceneShape | null {
  if (word === 'plot') {
    // `plot: expr` or `plot (from, to): expr`; the colon carries the function, not a label.
    const colon = rest.indexOf(':')
    if (colon < 0) return null
    const head = splitArguments(rest.slice(0, colon))
    // Style words may come before the colon or, like every other shape's, at the end.
    const body = rest
      .slice(colon + 1)
      .trim()
      .split(/\s+/)
    let trailing = 0
    while (trailing < body.length - 1 && readStyle([body[body.length - 1 - trailing]])) {
      trailing += 1
    }
    const fn = compileExpression(body.slice(0, body.length - trailing).join(' '), scope.names)
    if (!head || !fn) return null
    const style = readStyle([...head.words, ...body.slice(body.length - trailing)])
    if (!style) return null
    const span = head.groups.length > 0 ? numbers(head.groups[0], 2, scope) : null
    if (head.groups.length > 0 && !span) return null
    return { type: 'plot', fn, step, ...style, ...(span ? { from: span[0], to: span[1] } : {}) }
  }
  const args = splitArguments(rest)
  if (!args) return null
  const style = readStyle(args.words)
  if (!style) return null
  const label = args.label ? { label: args.label } : {}
  const { groups } = args
  switch (word) {
    case 'point': {
      const at = groups.length === 1 ? pair(groups[0], scope) : null
      return at ? { type: 'point', at, step, ...style, ...label } : null
    }
    case 'text': {
      const at = groups.length === 1 ? pair(groups[0], scope) : null
      return at && args.label ? { type: 'text', at, label: args.label, step, ...style } : null
    }
    case 'line':
    case 'arrow':
    case 'polygon': {
      const points = groups.map((group) => pair(group, scope))
      const least = word === 'polygon' ? 3 : 2
      if (points.length < least || points.some((point) => point === null)) return null
      return {
        type: 'path',
        points: points as ScenePair[],
        closed: word === 'polygon',
        arrow: word === 'arrow',
        step,
        ...style,
        ...label
      }
    }
    case 'circle': {
      const fns = groups.length === 1 ? numbers(groups[0], 3, scope) : null
      if (!fns) return null
      return { type: 'circle', at: { x: fns[0], y: fns[1] }, r: fns[2], step, ...style, ...label }
    }
    case 'rect': {
      const fns = groups.length === 1 ? numbers(groups[0], 4, scope) : null
      if (!fns) return null
      const [x, y, w, h] = fns
      return { type: 'rect', at: { x, y }, w, h, step, ...style, ...label }
    }
  }
  return null
}

/** `group`, `group (dx, dy)` or `group (dx, dy, turn)`. */
function readGroup(rest: string, scope: Scope, step: number): SceneGroup | null {
  const args = splitArguments(rest)
  if (!args || args.words.length > 0 || args.groups.length > 1) return null
  const parts = args.groups[0]
  if (!parts) return { type: 'group', step, children: [] }
  if (parts.length !== 2 && parts.length !== 3) return null
  const fns = numbers(parts, parts.length, scope)
  if (!fns) return null
  return {
    type: 'group',
    step,
    move: { x: fns[0], y: fns[1] },
    ...(fns[2] ? { turn: fns[2] } : {}),
    children: []
  }
}

/** `repeat k (from, to)`: k is a letter free in this scope. */
function readRepeat(rest: string, scope: Scope, step: number): SceneRepeat | null {
  const head = /^\s*([a-z])\s+(.*)$/i.exec(rest)
  const name = head?.[1].toLowerCase()
  if (!head || !name || !isParameterName(name) || scope.names.includes(name)) return null
  const args = splitArguments(head[2])
  if (!args || args.words.length > 0 || args.groups.length !== 1) return null
  const fns = numbers(args.groups[0], 2, scope)
  if (!fns) return null
  return { type: 'repeat', name, from: fns[0], to: fns[1], step, children: [] }
}

const ARRANGE_HEAD = /^(row|column|grid)(\s+\d+)?\s*(:.*)?$/i

/** Whether the scene arranges diagrams (and so is read as a layout) rather than drawing. */
export function sceneArranges(source: string, isPanelKind: (word: string) => boolean): boolean {
  return source.split(/\r?\n/).some((line) => {
    if (line.trim() === '' || indentOf(line) !== 0) return false
    const text = line.trim()
    if (ARRANGE_HEAD.test(text)) return true
    const head = /^([a-z]+)\s*(?::|$)/i.exec(text)
    return head !== null && isPanelKind(head[1].toLowerCase())
  })
}

/**
 * Lines that do not read are skipped with what is indented under them, so a line still
 * streaming, a misspelt word or a container past the depth limit costs nothing more.
 */
export function parseScene(source: string): SceneVisual | null {
  const scene: SceneVisual = { kind: 'scene', params: [], lets: [], steps: [], nodes: [] }
  const all = source.split(/\r?\n/).filter((line) => line.trim() !== '')
  // Sliders first, as in a graph: a shape may use one declared further down.
  for (const line of all) {
    const param = parseParam(line.trim())
    if (
      param &&
      scene.params.length < SCENE_PARAM_LIMIT &&
      !scene.params.some((known) => known.name === param.name)
    ) {
      scene.params.push(param)
    }
  }
  const global: Scope = { names: scene.params.map((param) => param.name) }
  type Frame = { indent: number; children: SceneNode[]; scope: Scope; depth: number }
  const stack: Frame[] = [{ indent: -1, children: scene.nodes, scope: global, depth: 0 }]
  let skipUnder: number | null = null
  let step = 0
  for (const line of all) {
    const indent = indentOf(line)
    if (skipUnder !== null && indent > skipUnder) continue
    skipUnder = null
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
    const frame = stack[stack.length - 1]
    const text = line.trim()
    const heading = /^\[(.+)\]$/.exec(text)
    if (heading) {
      scene.steps.push(plainLabel(heading[1]))
      step = scene.steps.length
      continue
    }
    if (parseParam(text)) continue
    const caption = /^caption\s*:\s*(.+)$/i.exec(text)
    if (caption && frame.depth === 0) {
      scene.caption ??= plainLabel(caption[1])
      continue
    }
    const view = /^([xy])\s*:\s*(.+\|.+)$/i.exec(text)
    if (view && frame.depth === 0) {
      const value = parseRange(view[2])
      if (view[1].toLowerCase() === 'x') scene.xRange = value
      else scene.yRange = value
      continue
    }
    const letLine = /^let\s+([a-z])\s*=\s*(.+)$/i.exec(text)
    if (letLine) {
      const name = letLine[1].toLowerCase()
      const fn = compileExpression(letLine[2], global.names)
      if (
        frame.depth === 0 &&
        fn &&
        isParameterName(name) &&
        !global.names.includes(name) &&
        scene.lets.length < SCENE_LET_LIMIT
      ) {
        scene.lets.push({ name, fn })
        global.names = [...global.names, name]
      }
      continue
    }
    const head = /^([a-z]+)\b(.*)$/i.exec(text)
    const word = head?.[1].toLowerCase()
    const rest = head?.[2] ?? ''
    if (word === 'group' || word === 'repeat') {
      const node =
        frame.depth < SCENE_DEPTH_LIMIT
          ? word === 'group'
            ? readGroup(rest, frame.scope, step)
            : readRepeat(rest, frame.scope, step)
          : null
      if (!node) {
        skipUnder = indent
        continue
      }
      frame.children.push(node)
      const scope =
        node.type === 'repeat' ? { names: [...frame.scope.names, node.name] } : frame.scope
      stack.push({ indent, children: node.children, scope, depth: frame.depth + 1 })
      continue
    }
    const shape =
      word && (word === 'plot' || (SHAPE_WORDS as readonly string[]).includes(word))
        ? readShape(word, rest, frame.scope, step)
        : null
    if (shape) frame.children.push(shape)
    else skipUnder = indent
  }
  // A heading after the last shape (still streaming) is not a step yet.
  const lastStep = highestStep(scene.nodes)
  scene.steps = scene.steps.slice(0, lastStep)
  return scene.nodes.length > 0 ? scene : null
}

/**
 * The first step any shape is placed at: the steps before it hold nothing to show. Read from
 * the lines, not from what the sliders draw, so moving a slider never changes the steps.
 */
export function firstSceneStep(scene: SceneVisual): number {
  const lowest = (nodes: SceneNode[]): number =>
    nodes.reduce(
      (low, node) =>
        Math.min(
          low,
          node.type === 'group' || node.type === 'repeat' ? lowest(node.children) : node.step
        ),
      scene.steps.length
    )
  return lowest(scene.nodes)
}

function highestStep(nodes: SceneNode[]): number {
  return nodes.reduce(
    (high, node) =>
      Math.max(
        high,
        node.step,
        node.type === 'group' || node.type === 'repeat' ? highestStep(node.children) : 0
      ),
    0
  )
}

/* ---- Drawing ---- */

/** A shape in the scene's own coordinates, every expression worked out. */
export type DrawnShape = { step: number; style: SceneStyle; label?: string } & (
  | { type: 'dot'; at: [number, number] }
  | { type: 'path'; points: Array<[number, number]>; closed: boolean; arrow: boolean }
  | { type: 'circle'; at: [number, number]; r: number }
  | { type: 'text'; at: [number, number] }
)

/** x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

function compose(m: Matrix, dx: number, dy: number, degrees: number): Matrix {
  const angle = (degrees * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const [ex, ey] = apply(m, dx, dy)
  return [
    m[0] * cos + m[2] * sin,
    m[1] * cos + m[3] * sin,
    -m[0] * sin + m[2] * cos,
    -m[1] * sin + m[3] * cos,
    ex,
    ey
  ]
}

function finite(...values: number[]): boolean {
  return values.every((value) => Number.isFinite(value))
}

/** Each slider's value, then each let worked out from them in the order written. */
export function sceneValues(scene: SceneVisual, sliders: Vars = startValues(scene.params)): Vars {
  const vars: Record<string, number> = { ...sliders }
  for (const { name, fn } of scene.lets) vars[name] = fn(NaN, vars)
  return vars
}

/**
 * Every shape at these slider values, unrolled and moved into the scene's coordinates. `plotX`
 * is the span a `plot` without its own runs over. A shape whose numbers come out undefined is
 * left out, so a slider can take one out of the picture.
 */
export function drawScene(
  scene: SceneVisual,
  sliders: Vars,
  plotX: [number, number] = [-5, 5]
): DrawnShape[] {
  const drawn: DrawnShape[] = []
  const walk = (nodes: SceneNode[], m: Matrix, vars: Vars): void => {
    for (const node of nodes) {
      if (drawn.length >= SCENE_SHAPE_LIMIT) return
      if (node.type === 'group') {
        const dx = node.move?.x(NaN, vars) ?? 0
        const dy = node.move?.y(NaN, vars) ?? 0
        const turn = node.turn?.(NaN, vars) ?? 0
        if (finite(dx, dy, turn)) walk(node.children, compose(m, dx, dy, turn), vars)
        continue
      }
      if (node.type === 'repeat') {
        const from = Math.ceil(node.from(NaN, vars))
        const to = Math.floor(node.to(NaN, vars))
        if (!finite(from, to)) continue
        const last = Math.min(to, from + SCENE_REPEAT_LIMIT - 1)
        for (let k = from; k <= last; k += 1) walk(node.children, m, { ...vars, [node.name]: k })
        continue
      }
      const style: SceneStyle = {
        ...(node.tone ? { tone: node.tone } : {}),
        ...(node.dashed ? { dashed: true } : {}),
        ...(node.filled ? { filled: true } : {})
      }
      const base = { step: node.step, style }
      const at = (p: ScenePair): [number, number] | null => {
        const x = p.x(NaN, vars)
        const y = p.y(NaN, vars)
        return finite(x, y) ? apply(m, x, y) : null
      }
      switch (node.type) {
        case 'point':
        case 'text': {
          const point = at(node.at)
          if (!point) break
          drawn.push({
            ...base,
            type: node.type === 'point' ? 'dot' : 'text',
            at: point,
            ...(node.label ? { label: node.label } : {})
          })
          break
        }
        case 'path': {
          const points = node.points.map(at)
          if (points.some((point) => point === null)) break
          drawn.push({
            ...base,
            type: 'path',
            points: points as Array<[number, number]>,
            closed: node.closed,
            arrow: node.arrow,
            ...(node.label ? { label: node.label } : {})
          })
          break
        }
        case 'circle': {
          const centre = at(node.at)
          const r = node.r(NaN, vars)
          if (!centre || !finite(r) || r <= 0) break
          drawn.push({
            ...base,
            type: 'circle',
            at: centre,
            r,
            ...(node.label ? { label: node.label } : {})
          })
          break
        }
        case 'rect': {
          const x = node.at.x(NaN, vars)
          const y = node.at.y(NaN, vars)
          const w = node.w(NaN, vars)
          const h = node.h(NaN, vars)
          if (!finite(x, y, w, h)) break
          const corners: Array<[number, number]> = [
            apply(m, x, y),
            apply(m, x + w, y),
            apply(m, x + w, y + h),
            apply(m, x, y + h)
          ]
          drawn.push({
            ...base,
            type: 'path',
            points: corners,
            closed: true,
            arrow: false,
            ...(node.label ? { label: node.label } : {})
          })
          break
        }
        case 'plot': {
          const from = node.from?.(NaN, vars) ?? plotX[0]
          const to = node.to?.(NaN, vars) ?? plotX[1]
          if (!finite(from, to) || to <= from) break
          // The pen lifts where the function is undefined, so each defined run is one path.
          let run: Array<[number, number]> = []
          const flush = (): void => {
            if (run.length > 1) {
              drawn.push({ ...base, type: 'path', points: run, closed: false, arrow: false })
            }
            run = []
          }
          for (let i = 0; i <= PLOT_SAMPLES; i += 1) {
            const x = from + ((to - from) * i) / PLOT_SAMPLES
            const y = node.fn(x, vars)
            if (finite(y)) run.push(apply(m, x, y))
            else flush()
          }
          flush()
          break
        }
      }
    }
  }
  walk(scene.nodes, IDENTITY, sceneValues(scene, sliders))
  return drawn
}

function extent(values: number[], fallback: [number, number]): [number, number] {
  const finiteValues = values.filter((value) => Number.isFinite(value))
  if (finiteValues.length === 0) return fallback
  let low = Math.min(...finiteValues)
  let high = Math.max(...finiteValues)
  if (high - low < 1e-9) {
    low -= 1
    high += 1
  }
  const pad = (high - low) * 0.08
  return [low - pad, high + pad]
}

/**
 * The part of the plane shown: the `x:` and `y:` lines where given, otherwise fitted around
 * every shape at every slider's ends, so the view stands still while a slider plays.
 */
export function sceneView(scene: SceneVisual): { x: [number, number]; y: [number, number] } {
  const corners = parameterCorners(scene.params)
  const reach = (shape: DrawnShape): Array<[number, number]> => {
    if (shape.type === 'path') return shape.points
    if (shape.type === 'circle') {
      const [cx, cy] = shape.at
      return [
        [cx - shape.r, cy - shape.r],
        [cx + shape.r, cy + shape.r]
      ]
    }
    return [shape.at]
  }
  const withoutPlots: SceneVisual = { ...scene, nodes: withoutPlotNodes(scene.nodes) }
  const fixed = corners.flatMap((vars) => drawScene(withoutPlots, vars).flatMap(reach))
  const x =
    scene.xRange ??
    extent(
      fixed.map(([px]) => px),
      [-5, 5]
    )
  if (scene.yRange) return { x, y: scene.yRange }
  const onlyPlots: SceneVisual = { ...scene, nodes: onlyPlotNodes(scene.nodes) }
  const plotted = corners
    .flatMap((vars) => drawScene(onlyPlots, vars, x).flatMap(reach))
    .map(([, py]) => py)
    .sort((a, b) => a - b)
  // An asymptote must not flatten everything else: the outer 2% of a plot's values are cut.
  // Only the plots' own: every other shape stays in view whole.
  const trim = plotted.length > 20 ? Math.floor(plotted.length * 0.02) : 0
  const ys = [...fixed.map(([, py]) => py), ...plotted.slice(trim, plotted.length - trim)]
  return { x, y: extent(ys, [-5, 5]) }
}

function withoutPlotNodes(nodes: SceneNode[]): SceneNode[] {
  return nodes.flatMap((node): SceneNode[] => {
    if (node.type === 'plot') return []
    if (node.type === 'group' || node.type === 'repeat') {
      return [{ ...node, children: withoutPlotNodes(node.children) }]
    }
    return [node]
  })
}

function onlyPlotNodes(nodes: SceneNode[]): SceneNode[] {
  return nodes.flatMap((node): SceneNode[] => {
    if (node.type === 'plot') return [node]
    if (node.type === 'group' || node.type === 'repeat') {
      return [{ ...node, children: onlyPlotNodes(node.children) }]
    }
    return []
  })
}
