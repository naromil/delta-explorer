/**
 * The scene language (review #90 step 2, #114 steps 1–5): a drawing in its own coordinate plane,
 * written line by line like every other diagram, so a scene still streaming draws what has
 * arrived. The scene is the root frame (#115): it holds shapes, named elements joined by edges,
 * and other diagrams as elements.
 *
 *   caption: what the whole shows          x: 0 | 10   y: 0 | 6   (the view; y points up)
 *   a: 0 | 60 | 30                         a slider, as in `graph`
 *   button t: Transpose                    a slider as a button: a press plays t from 0 to 1 or back
 *   let h = 3 sin(a pi/180)                a value computed from sliders and earlier lets
 *   point (x, y) · line (x, y) (x, y) … · arrow (x, y) (x, y) … · polygon (x, y) (x, y) (x, y) …
 *   circle (x, y, r) · rect (x, y, w, h) · text (x, y): words · plot: sin(x) · plot (0, 6): x^2
 *   node (x, y) · box (x, y): words        a small circle (a graph's vertex) and a labelled box
 *   A = node (x, y): label                 a named element; any shape may have a name
 *   A = node · B = node right of A by 2    placed automatically, or beside another element
 *   A = array (x, y): 5 2 8 1              a row of cells, or rows with ` / ` between them; its
 *                                          first cell stands at the point. `A[2]`, `M[1,2]`,
 *                                          `A[1..3]`, `M[1,*]` name cells wherever a name may stand
 *   A -> B: label · A -- B · A <-> B       an edge between any two named elements; a name no
 *                                          line declares is a node placed automatically
 *   T = trace (x, y, w, h)                 another diagram as an element, its lines indented
 *   group (dx, dy, turn°)                  what is indented under it, moved and turned
 *   repeat k (1, 5)                        what is indented under it, once for each whole k
 *   [Heading] 2s from Other                a stage: what follows appears from it on; it plays
 *                                          for 2 s and carries on from the stage named
 *   A, B: filled blue · hide A · show A · label A: words · move A (x, y) · move A below B ·
 *   swap A[0], A[3] · hide A -> B          changes in a stage; an edge written again in a later
 *                                          stage is the same edge with its new look
 *
 * A shape may end with style words (`dashed`, `filled`, a tone such as `blue`) and `: label`.
 * Numbers are expressions read by `math-expression.ts`; nothing the model writes runs as code.
 * A scene that arranges (`row`, `column`, `grid N` or a diagram's kind) is a layout: that is
 * handled in `visuals.ts`, so every layout is a scene too.
 */
import type { Fn, Vars } from './math-expression'
import { compileExpression, isParameterName } from './math-expression'
import type { LayoutEdge } from './network-layout'
import { layoutNetwork } from './network-layout'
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

/** One place in an array's index: a number, a run of them (ends included) or all. */
export type SceneIndex =
  { type: 'one'; at: Fn } | { type: 'span'; from: Fn; to: Fn } | { type: 'all' }

/** What a line calls an element by: its name, or cells of an array (`A[2]`, `M[1,*]`). */
export interface SceneRef {
  name: string
  index?: SceneIndex[]
  /** In a change, the other end of an edge meant by its ends (`hide A -> B`). */
  link?: SceneRef
}

export type SceneSide = 'right' | 'left' | 'above' | 'below'

/** Where a node or box goes: at a point, beside another element, or wherever the layout puts it. */
export type ScenePlace =
  | { type: 'at'; at: ScenePair }
  | { type: 'auto' }
  | { type: 'beside'; side: SceneSide; of: SceneRef; by?: Fn }

interface Placed {
  /** The step it appears at: 0 before any `[Heading]`, 1 after the first, and so on. */
  step: number
  /** `A = …`: what edges, changes and placements call it. */
  name?: string
}

export type SceneEdgeDirection = 'forward' | 'both' | 'none'

export type SceneShape = Placed &
  SceneStyle &
  (
    | { type: 'point'; at: ScenePair; label?: string }
    | { type: 'path'; points: ScenePair[]; closed: boolean; arrow: boolean; label?: string }
    | { type: 'circle'; at: ScenePair; r: Fn; label?: string }
    | { type: 'rect'; at: ScenePair; w: Fn; h: Fn; label?: string }
    | { type: 'text'; at: ScenePair; label: string }
    | { type: 'plot'; fn: Fn; from?: Fn; to?: Fn }
    | { type: 'node'; place: ScenePlace; label?: string }
    | { type: 'box'; place: ScenePlace; label?: string }
    | { type: 'array'; place: ScenePlace; rows: string[][]; indexed?: boolean }
    | {
        type: 'edge'
        from: SceneRef
        to: SceneRef
        direction: SceneEdgeDirection
        label?: string
      }
    | {
        type: 'component'
        /** A diagram kind other than a scene or a layout; `visuals.ts` reads its lines. */
        kind: string
        at: ScenePair
        w: Fn
        h: Fn
        source: string
        label?: string
      }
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

/** A line in a stage that changes elements already there, from that stage on. */
export interface SceneChange {
  type: 'change'
  step: number
  /** For `swap`, the two that change places. */
  targets: SceneRef[]
  action: 'style' | 'hide' | 'show' | 'move' | 'label' | 'swap'
  /** For `style`: what it sets; `plain` clears every style first. */
  style?: SceneStyle & { plain?: boolean }
  /** For `move`: where to. */
  place?: Exclude<ScenePlace, { type: 'auto' }>
  label?: string
}

export type SceneNode = SceneShape | SceneGroup | SceneRepeat | SceneChange

/** What a `[Heading]` line says beyond its words: how long it plays, and what it carries on. */
export interface SceneStage {
  /** The stage it builds on: the one before it unless `from` names another (0 is the start). */
  from: number
  /** Seconds it plays for; the player's own pace when left out. */
  seconds?: number
}

export interface SceneVisual {
  kind: 'scene'
  caption?: string
  xRange?: [number, number]
  yRange?: [number, number]
  params: GraphParam[]
  lets: Array<{ name: string; fn: Fn }>
  /** The `[Heading]` of each step after the first; empty when the scene does not step. */
  steps: string[]
  /** One per step, in step order. */
  stages: SceneStage[]
  nodes: SceneNode[]
}

export const SCENE_PARAM_LIMIT = 3
export const SCENE_LET_LIMIT = 8
export const SCENE_DEPTH_LIMIT = 4
export const SCENE_REPEAT_LIMIT = 40
/** Drawn shapes in all, after every repeat is unrolled. */
export const SCENE_SHAPE_LIMIT = 160
/** Diagrams held as elements of one scene. */
export const SCENE_COMPONENT_LIMIT = 4
/** Elements placed automatically, declared or named by an edge only. */
export const SCENE_AUTO_LIMIT = 24
const PLOT_SAMPLES = 240
/** Edges drawn in all. */
export const SCENE_EDGE_LIMIT = 60
/** Units between an element and the one placed beside it, unless `by` says otherwise. */
const BESIDE_GAP = 1
/** The same beside something with an extent (an array, a circle, a diagram), from its outline. */
const BESIDE_OUTLINE_GAP = 0.7
/** Room under an indexed array for its numbers. */
const INDEX_ROOM = 0.5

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

const SHAPE_WORDS = [
  'point',
  'line',
  'arrow',
  'polygon',
  'circle',
  'rect',
  'text',
  'node',
  'box',
  'array'
] as const

/** Words a line starts with that are never an element's name. */
const KEYWORDS = new Set<string>([
  ...SHAPE_WORDS,
  'plot',
  'let',
  'group',
  'repeat',
  'hide',
  'show',
  'move',
  'label',
  'swap',
  'button',
  'caption',
  'auto',
  'from'
])

const NAME = '[A-Za-z][A-Za-z0-9_]*'
const NAME_ONLY = new RegExp(`^${NAME}$`)

function isElementName(word: string): boolean {
  return NAME_ONLY.test(word) && !KEYWORDS.has(word.toLowerCase())
}

/** `A[1][2]`, `A[ 1, 2 ]` and `A[:, 1:3]` as the one form the readers below know. */
function tidyReferences(line: string): string {
  const colon = line.search(/:(\s|$)/)
  const head = colon < 0 ? line : line.slice(0, colon)
  const tidied = head.replace(/([A-Za-z0-9_])((?:\[[^\][]*\])+)/g, (_, before, index: string) => {
    const parts = index
      .slice(1, -1)
      .split(/\]\[|,/)
      .map((part) => part.replace(/\s+/g, ''))
      .map((part) => (part === ':' ? '*' : part.replace(/^(.+):(.+)$/, '$1..($2)-1')))
    return `${before}[${parts.join(',')}]`
  })
  return colon < 0 ? tidied : tidied + line.slice(colon)
}

const REFERENCE = `${NAME}(?:\\[[^\\]]+\\])?`

/** `A`, `A[2]`, `A[1..3]`, `M[1,2]`, `M[*,2]`; null when it is not one. */
function readReference(text: string, scope: Scope): SceneRef | null {
  const match = new RegExp(`^(${NAME})(?:\\[([^\\]]+)\\])?$`).exec(text.trim())
  if (!match || !isElementName(match[1])) return null
  if (match[2] === undefined) return { name: match[1] }
  const parts = match[2].split(',')
  if (parts.length > 2) return null
  const index: SceneIndex[] = []
  for (const part of parts) {
    const span = /^(.+)\.\.(.+)$/.exec(part)
    if (part === '*') index.push({ type: 'all' })
    else if (span) {
      const from = expression(span[1], scope)
      const to = expression(span[2], scope)
      if (!from || !to) return null
      index.push({ type: 'span', from, to })
    } else {
      const at = expression(part, scope)
      if (!at) return null
      index.push({ type: 'one', at })
    }
  }
  return { name: match[1], index }
}

/** `right of A`, `left of A by 2`, `above A`, `below A by k`; null when it is not one. */
function readBeside(text: string, scope: Scope): Extract<ScenePlace, { type: 'beside' }> | null {
  const match = new RegExp(
    `^(right of|left of|above|below)\\s+(${REFERENCE})(?:\\s+by\\s+(.+))?$`,
    'i'
  ).exec(text.trim())
  const of = match ? readReference(match[2], scope) : null
  if (!match || !of) return null
  const side = match[1].toLowerCase().replace(' of', '') as SceneSide
  if (match[3] === undefined) return { type: 'beside', side, of }
  const by = expression(match[3], scope)
  return by ? { type: 'beside', side, of, by } : null
}

/**
 * `node (x, y)`, `node right of A`, or `node` alone (placed automatically), each with style
 * words and `: label` after.
 */
function readElement(
  word: 'node' | 'box',
  rest: string,
  scope: Scope,
  step: number
): SceneShape | null {
  const colon = rest.search(/:(\s|$)/)
  const head = colon < 0 ? rest : rest.slice(0, colon)
  const label = colon < 0 ? undefined : plainLabel(rest.slice(colon + 1)) || undefined
  const labelled = label ? { label } : {}
  const args = splitArguments(head)
  if (!args) return null
  if (args.groups.length === 1) {
    const at = pair(args.groups[0], scope)
    const style = readStyle(args.words)
    if (!at || !style) return null
    return { type: word, place: { type: 'at', at }, step, ...style, ...labelled }
  }
  if (args.groups.length > 1) return null
  // No bracket: style words, perhaps after a placement beside another element.
  const words = args.words
  let trailing = 0
  while (trailing < words.length && readStyle([words[words.length - 1 - trailing]])) {
    trailing += 1
  }
  const lead = words.slice(0, words.length - trailing).join(' ')
  const style = readStyle(words.slice(words.length - trailing)) ?? {}
  const place: ScenePlace | null = lead === '' ? { type: 'auto' } : readBeside(lead, scope)
  return place ? { type: word, place, step, ...style, ...labelled } : null
}

/** The cells of one row: split at `|`, or at spaces when it has none; `_` is an empty one. */
export function readArrayRow(text: string): string[] {
  const parts = text.includes('|') ? text.split('|') : text.trim().split(/\s+/)
  return parts.map((part) => plainLabel(part)).map((part) => (part === '_' ? '' : part))
}

/**
 * `array (x, y): 5 2 8 1`, `array below A indexed: 1 2 / 3 4`, or `array: …` placed under the
 * array before it. Its rows may instead follow on lines of their own, indented.
 */
function readArray(
  rest: string,
  scope: Scope,
  step: number
): Extract<SceneShape, { type: 'array' }> | null {
  const colon = rest.search(/:(\s|$)/)
  if (colon < 0) return null
  const words = rest.slice(0, colon).trim().split(/\s+/)
  const indexed = words.some((word) => word.toLowerCase() === 'indexed')
  const element = readElement(
    'box',
    words.filter((word) => word.toLowerCase() !== 'indexed').join(' '),
    scope,
    step
  )
  if (element?.type !== 'box') return null
  const cells = rest.slice(colon + 1).trim()
  return {
    step,
    place: element.place,
    ...(element.tone ? { tone: element.tone } : {}),
    ...(element.dashed ? { dashed: true } : {}),
    ...(element.filled ? { filled: true } : {}),
    type: 'array',
    rows: cells === '' ? [] : cells.split(/\s+\/\s+/).map(readArrayRow),
    ...(indexed ? { indexed } : {})
  }
}

/** One shape line, or null when it does not read (yet). */
function readShape(word: string, rest: string, scope: Scope, step: number): SceneShape | null {
  if (word === 'node' || word === 'box') return readElement(word, rest, scope, step)
  if (word === 'array') return readArray(rest, scope, step)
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

const EDGE_LINK = /\s*(<-+>|↔|-+>|→|<-+|←|--+|—)\s*/

/**
 * `A -> B: label`, a chain (`A -> B -> C`, whose label belongs to its last edge), style words
 * after the last name. `B <- A` is the forward edge it means. Null when the line is not one.
 */
function readEdges(
  text: string,
  scope: Scope,
  step: number
): Array<Extract<SceneShape, { type: 'edge' }>> | null {
  const colon = text.search(/:(\s|$)/)
  const label = colon < 0 ? undefined : plainLabel(text.slice(colon + 1)) || undefined
  const parts = (colon < 0 ? text : text.slice(0, colon)).split(EDGE_LINK)
  if (parts.length < 3) return null
  const names = parts.filter((_, index) => index % 2 === 0).map((part) => part.trim())
  const lastWords = names[names.length - 1].split(/\s+/)
  names[names.length - 1] = lastWords[0]
  const style = readStyle(lastWords.slice(1))
  const refs = names.map((name) => readReference(name, scope))
  if (!style || !refs.every((ref): ref is SceneRef => ref !== null)) return null
  const edges: Array<Extract<SceneShape, { type: 'edge' }>> = []
  for (let index = 1; index < names.length; index += 1) {
    const link = parts[index * 2 - 1]
    const both = link === '↔' || (link.startsWith('<') && link.endsWith('>'))
    const backward = !both && (link.startsWith('<') || link === '←')
    const direction: SceneEdgeDirection = both
      ? 'both'
      : backward || link.endsWith('>') || link === '→'
        ? 'forward'
        : 'none'
    const [from, to] = backward ? [refs[index], refs[index - 1]] : [refs[index - 1], refs[index]]
    edges.push({
      type: 'edge',
      from,
      to,
      direction,
      step,
      ...style,
      ...(label && index === names.length - 1 ? { label } : {})
    })
  }
  return edges
}

/** `A, B[1,2], A -> B` → what they name, or null when any is not a name. */
function readTargets(text: string, scope: Scope): SceneRef[] | null {
  const refs = text
    // A comma inside brackets belongs to an index.
    .split(/,(?![^[]*\])/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part): SceneRef | null => {
      const [from, link, to, ...more] = part.split(EDGE_LINK)
      if (!link) return readReference(part, scope)
      const ends = [readReference(from, scope), readReference(to, scope)]
      const backward = link === '←' || (link.startsWith('<') && !link.endsWith('>'))
      const [one, other] = backward ? ends.reverse() : ends
      return one && other && more.length === 0 ? { ...one, link: other } : null
    })
  return refs.length > 0 && refs.every((ref): ref is SceneRef => ref !== null) ? refs : null
}

/** `filled blue`, `plain` or `plain red`, as a change writes a look; null for any other words. */
function readRestyle(text: string): (SceneStyle & { plain?: boolean }) | null {
  const words = text.trim().split(/\s+/)
  const plain = words.some((w) => w.toLowerCase() === 'plain')
  const style = readStyle(words.filter((w) => w.toLowerCase() !== 'plain'))
  return style ? { ...style, ...(plain ? { plain: true } : {}) } : null
}

/** A change line in a stage, or null when the line is not one. */
function readChange(
  word: string,
  rest: string,
  text: string,
  scope: Scope,
  step: number
): SceneChange | null {
  if (word === 'hide' || word === 'show') {
    const targets = readTargets(rest, scope)
    return targets ? { type: 'change', step, targets, action: word } : null
  }
  if (word === 'swap') {
    const targets = readTargets(rest.replace(/\s+(and|with)\s+/i, ', '), scope)
    return targets?.length === 2 ? { type: 'change', step, targets, action: 'swap' } : null
  }
  if (word === 'move') {
    const head = new RegExp(`^\\s*(${REFERENCE})\\s*(?:to\\s+)?(.*)$`).exec(rest)
    const target = head ? readReference(head[1], scope) : null
    if (!head || !target) return null
    const beside = readBeside(head[2], scope)
    if (beside) return { type: 'change', step, targets: [target], action: 'move', place: beside }
    const args = splitArguments(head[2])
    const at =
      args && args.groups.length === 1 && args.words.length === 0
        ? pair(args.groups[0], scope)
        : null
    return at
      ? { type: 'change', step, targets: [target], action: 'move', place: { type: 'at', at } }
      : null
  }
  if (word === 'label') {
    const head = /^([^:]+):\s*(.*)$/.exec(rest)
    const targets = head ? readTargets(head[1], scope) : null
    if (!head || targets?.length !== 1) return null
    return { type: 'change', step, targets, action: 'label', label: plainLabel(head[2]) }
  }
  // `A, B: filled blue` or `A: plain`.
  const restyle = /^([^:]+):\s*(.+)$/.exec(text)
  const targets = restyle ? readTargets(restyle[1], scope) : null
  if (!restyle || !targets) return null
  const style = readRestyle(restyle[2])
  return style ? { type: 'change', step, targets, action: 'style', style } : null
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

/** `kind (x, y, w, h): caption`: a diagram placed as an element, its lines to follow. */
function readComponent(
  word: string,
  rest: string,
  scope: Scope,
  step: number
): Extract<SceneShape, { type: 'component' }> | null {
  const args = splitArguments(rest)
  if (!args || args.words.length > 0 || args.groups.length !== 1) return null
  const fns = numbers(args.groups[0], 4, scope)
  if (!fns) return null
  const [x, y, w, h] = fns
  return {
    type: 'component',
    kind: word,
    at: { x, y },
    w,
    h,
    source: '',
    step,
    ...(args.label ? { label: args.label } : {})
  }
}

/**
 * `[What happens]`, optionally followed by a duration (`2s`) and the stage it carries on from
 * (`from start`, `from <an earlier heading>`), in either order.
 */
function readHeading(text: string, steps: string[]): { heading: string; stage: SceneStage } | null {
  const index = steps.length + 1
  const stage: SceneStage = { from: index - 1 }
  const short = /^\[(.+?)\]\s*(.*)$/.exec(text)
  if (short) {
    let rest = short[2].trim()
    for (let round = 0; round < 3 && rest !== ''; round += 1) {
      const seconds = /^(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\b\s*(.*)$/i.exec(rest)
      if (seconds) {
        stage.seconds = Math.min(30, Math.max(0.3, Number(seconds[1])))
        rest = seconds[2].trim()
        continue
      }
      const from = /^from\s+(.+?)(?:\s+(\d+(?:\.\d+)?\s*s(?:ec(?:onds?)?)?))?$/i.exec(rest)
      if (from) {
        const target = plainLabel(from[1].replace(/^\[|\]$/g, '')).toLowerCase()
        const known = steps.findIndex((step) => step.toLowerCase() === target)
        stage.from =
          target === 'start' || target === 'root' ? 0 : known >= 0 ? known + 1 : index - 1
        rest = from[2] ?? ''
        continue
      }
      break
    }
    if (rest === '') return { heading: plainLabel(short[1]), stage }
  }
  // A heading with brackets of its own (`[Compare a[0] and a[1]]`) is the whole line.
  const whole = /^\[(.+)\]$/.exec(text)
  return whole ? { heading: plainLabel(whole[1]), stage: { from: index - 1 } } : null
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

/** The lines with their shared indentation taken off, so a component keeps its own levels. */
function dedent(body: string[]): string {
  if (body.length === 0) return ''
  const cut = Math.min(...body.map(indentOf))
  return body.map((line) => line.replace(/\t/g, '  ').slice(cut)).join('\n')
}

/**
 * Lines that do not read are skipped with what is indented under them, so a line still
 * streaming, a misspelt word or a container past the depth limit costs nothing more.
 * `isComponentKind` says which words name a diagram that may sit in the scene as an element.
 */
export function parseScene(
  source: string,
  isComponentKind: (word: string) => boolean = () => false
): SceneVisual | null {
  const scene: SceneVisual = {
    kind: 'scene',
    params: [],
    lets: [],
    steps: [],
    stages: [],
    nodes: []
  }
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
  let components = 0
  let open: {
    indent: number
    shape: Extract<SceneShape, { type: 'component' | 'array' }>
    body: string[]
  } | null = null
  const close = (): void => {
    if (open?.shape.type === 'component') open.shape.source = dedent(open.body)
    else if (open?.shape.type === 'array') open.shape.rows = open.body.map(readArrayRow)
    open = null
  }
  for (const line of all) {
    const indent = indentOf(line)
    if (open && indent > open.indent) {
      open.body.push(line)
      continue
    }
    close()
    if (skipUnder !== null && indent > skipUnder) continue
    skipUnder = null
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
    const frame = stack[stack.length - 1]
    const written = line.trim()
    const text = tidyReferences(written)
    const heading = readHeading(written, scene.steps)
    if (heading) {
      scene.steps.push(heading.heading)
      scene.stages.push(heading.stage)
      step = scene.steps.length
      continue
    }
    if (parseParam(written)) continue
    if (/^auto$/i.test(text)) continue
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
    // `A = …`: the same line, with a name.
    const named = new RegExp(`^(${NAME})\\s*=\\s*(.+)$`).exec(text)
    const name = named && isElementName(named[1]) ? named[1] : undefined
    const body = name && named ? named[2].trim() : text
    const head = /^([a-z]+)\b(.*)$/i.exec(body)
    const word = head?.[1].toLowerCase()
    const rest = head?.[2] ?? ''
    if (!name && (word === 'group' || word === 'repeat')) {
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
    if (word && head && isComponentKind(word) && !/^\s*[:]/.test(rest)) {
      const component =
        components < SCENE_COMPONENT_LIMIT ? readComponent(word, rest, frame.scope, step) : null
      if (!component) {
        skipUnder = indent
        continue
      }
      components += 1
      if (name) component.name = name
      frame.children.push(component)
      open = { indent, shape: component, body: [] }
      continue
    }
    if (word && (word === 'plot' || (SHAPE_WORDS as readonly string[]).includes(word))) {
      const shape = readShape(word, rest, frame.scope, step)
      if (shape) {
        if (name) shape.name = name
        frame.children.push(shape)
        if (shape.type === 'array' && shape.rows.length === 0) open = { indent, shape, body: [] }
      } else skipUnder = indent
      continue
    }
    if (!name && word && ['hide', 'show', 'move', 'label', 'swap'].includes(word)) {
      const change = readChange(word, rest, text, frame.scope, step)
      if (change) frame.children.push(change)
      else skipUnder = indent
      continue
    }
    const edges = readEdges(body, frame.scope, step)
    if (edges) {
      if (name && edges.length === 1) edges[0].name = name
      frame.children.push(...edges)
      continue
    }
    const change = name ? null : readChange('', '', text, frame.scope, step)
    if (change) frame.children.push(change)
    else skipUnder = indent
  }
  close()
  // A heading after the last line (still streaming) is not a step yet.
  const lastStep = highestStep(scene.nodes)
  scene.steps = scene.steps.slice(0, lastStep)
  scene.stages = scene.stages.slice(0, lastStep)
  return scene.nodes.some((node) => node.type !== 'change') ? scene : null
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

/** The steps a stage shows: itself and every stage it carries on from, back to the start. */
export function stageChain(scene: SceneVisual, stage: number): Set<number> {
  const chain = new Set<number>([0])
  let at = Math.min(stage, scene.steps.length)
  while (at > 0 && !chain.has(at)) {
    chain.add(at)
    const from = scene.stages[at - 1]?.from ?? at - 1
    at = from < at ? from : at - 1
  }
  return chain
}

/* ---- Drawing ---- */

/** The outline an edge stops at, so its head is not hidden under what it points to. */
export type SceneEnd =
  | { type: 'node' }
  | { type: 'box'; label: string }
  | { type: 'circle'; r: number }
  /** `under` is the room its numbers take below it, for an arrow to keep clear of. */
  | { type: 'rect'; w: number; h: number; under?: number }
  /** A cell, for an arrow to its own array's next cell: it runs from inside one into the other. */
  | { type: 'inside'; r: number }
  | { type: 'point' }

/** A shape in the scene's own coordinates, every expression worked out. */
export type DrawnShape = {
  /** The same for one shape at every stage and slider value, so its motion can be followed. */
  id: string
  step: number
  style: SceneStyle
  label?: string
  name?: string
  /** Shown dimmed: not reached at the stage drawn. */
  ahead?: boolean
  /** Placed or changed at the stage drawn. */
  current?: boolean
} & (
  | { type: 'dot'; at: [number, number] }
  | { type: 'path'; points: Array<[number, number]>; closed: boolean; arrow: boolean }
  | { type: 'circle'; at: [number, number]; r: number }
  | { type: 'text'; at: [number, number] }
  | { type: 'node'; at: [number, number] }
  | { type: 'box'; at: [number, number] }
  /** One cell of an array, round its centre; its label is its value, drawn inside. */
  | { type: 'cell'; at: [number, number]; w: number; h: number }
  /** A whole array, round its centre: its name beside it and, when `indexed`, its numbers. */
  | {
      type: 'array'
      at: [number, number]
      w: number
      h: number
      columns: number
      rows: number
      indexed: boolean
    }
  | {
      type: 'edge'
      from: [number, number]
      to: [number, number]
      fromEnd: SceneEnd
      toEnd: SceneEnd
      direction: SceneEdgeDirection
      /** How far it bows aside, as a share of its length, when another joins the same two. */
      bend: number
    }
  | {
      type: 'component'
      /** Its lower-left corner. */
      at: [number, number]
      w: number
      h: number
      kind: string
      source: string
    }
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

/** A node or box whose place is worked out after the walk: beside another, or by the layout. */
interface Pending {
  index: number
  place: Exclude<ScenePlace, { type: 'at' }>
  vars: Vars
}

/** An array's cells by row, as indices into the drawn shapes, and how wide each one is. */
interface DrawnArray {
  index: number
  columns: number
  rows: number
  cellWidth: number
  cells: number[][]
}

const cellName = (array: string, row: number, column: number): string =>
  `${array}[${row},${column}]`

/** One unit, or more when an array's values are long: about a quarter of a unit a letter. */
function cellWidthOf(rows: string[][]): number {
  const longest = Math.max(1, ...rows.flat().map((text) => text.length))
  return Math.min(4, Math.max(1, longest * 0.24 + 0.35))
}

/**
 * Where auto-placed elements go, in units: down in layers when every edge among them points
 * one way and none loops back (a tree, a DAG), as mermaid draws; otherwise a force layout.
 */
function layoutAuto(
  count: number,
  edges: Array<LayoutEdge & { directed: boolean }>,
  box: { x: [number, number]; y: [number, number] }
): Array<[number, number]> {
  // The view is fitted over every slider position and stage, so the same layout is asked for
  // many times; it depends only on these.
  const key = JSON.stringify([count, edges, box])
  const known = autoLayouts.get(key)
  if (known) return known
  const places = computeAuto(count, edges, box)
  if (autoLayouts.size > 64) autoLayouts.clear()
  autoLayouts.set(key, places)
  return places
}

const autoLayouts = new Map<string, Array<[number, number]>>()

function computeAuto(
  count: number,
  edges: Array<LayoutEdge & { directed: boolean }>,
  box: { x: [number, number]; y: [number, number] }
): Array<[number, number]> {
  if (count === 0) return []
  const width = box.x[1] - box.x[0]
  const height = box.y[1] - box.y[0]
  const links = edges.filter((edge) => edge.from !== edge.to)
  const layered = links.length > 0 && links.every((edge) => edge.directed)
  if (layered) {
    // Longest path from a source; a cycle never settles, so it falls back to the force layout.
    const rank = new Array<number>(count).fill(0)
    let settled = false
    for (let round = 0; round <= count && !settled; round += 1) {
      settled = true
      for (const { from, to } of links) {
        if (rank[to] < rank[from] + 1) {
          rank[to] = rank[from] + 1
          settled = false
        }
      }
    }
    if (settled) {
      const layers: number[][] = []
      rank.forEach((r, index) => (layers[r] ??= []).push(index))
      // One sweep down: each node sits under the mean place of what points to it, one apart.
      const order = new Array<number>(count).fill(0)
      layers.forEach((layer, depth) => {
        const wanted = new Map<number, number>()
        layer.forEach((index, at) => {
          const parents = links
            .filter((edge) => edge.to === index && rank[edge.from] < depth)
            .map((edge) => order[edge.from])
          wanted.set(
            index,
            depth > 0 && parents.length
              ? parents.reduce((sum, value) => sum + value, 0) / parents.length
              : at - (layer.length - 1) / 2
          )
        })
        const want = (index: number): number => wanted.get(index) ?? 0
        layer.sort((a, b) => want(a) - want(b) || a - b)
        let previous = -Infinity
        const placed = layer.map((index) => (previous = Math.max(want(index), previous + 1)))
        // Pushed apart, the layer keeps the middle it wanted.
        const shift =
          layer.reduce((sum, index, at) => sum + want(index) - placed[at], 0) / layer.length
        layer.forEach((index, at) => (order[index] = placed[at] + shift))
      })
      const low = Math.min(...order)
      const high = Math.max(...order)
      const gapX = high > low ? Math.min(2, width / (high - low)) : 0
      const gapY = layers.length > 1 ? Math.min(1.6, height / (layers.length - 1)) : 0
      const midX = (box.x[0] + box.x[1]) / 2
      const top = (box.y[0] + box.y[1]) / 2 + (gapY * (layers.length - 1)) / 2
      const centre = (low + high) / 2
      return rank.map((r, index) => [midX + (order[index] - centre) * gapX, top - r * gapY])
    }
  }
  const points = layoutNetwork(count, links, {
    width,
    height,
    padX: Math.min(0.5, width / 6),
    padY: Math.min(0.4, height / 6),
    gapX: 1.2,
    gapY: 0.7
  })
  // The layout's y points down; the scene's points up.
  return points.map((point) => [box.x[0] + point.x, box.y[1] - point.y])
}

/** The part of the plane auto-placed elements share: the view where given, else room for them. */
function autoBox(scene: SceneVisual, count: number): { x: [number, number]; y: [number, number] } {
  const side = Math.max(2, Math.ceil(Math.sqrt(count)) * 1.6)
  const x = scene.xRange ?? [0, side * 1.4]
  const y = scene.yRange ?? [0, side]
  const inset = (range: [number, number]): [number, number] => {
    const pad = (range[1] - range[0]) * 0.1
    return [range[0] + pad, range[1] - pad]
  }
  return { x: inset(x), y: inset(y) }
}

/**
 * Every shape at these slider values, unrolled and moved into the scene's coordinates. `plotX`
 * is the span a `plot` without its own runs over. A shape whose numbers come out undefined is
 * left out, so a slider can take one out of the picture.
 *
 * With `stage`, the scene is drawn as that stage shows it: its changes, and those of the stages
 * it carries on from, are applied; a shape placed in a later stage is `ahead`; one placed in a
 * stage it does not carry on from is left out. Without it, every shape is drawn as written.
 */
export function drawScene(
  scene: SceneVisual,
  sliders: Vars,
  plotX: [number, number] = [-5, 5],
  stage?: number
): DrawnShape[] {
  const drawn: DrawnShape[] = []
  const pending: Pending[] = []
  const drawnEdges: Array<{ edge: Extract<SceneShape, { type: 'edge' }>; vars: Vars }> = []
  const changes: Array<{ change: SceneChange; vars: Vars }> = []
  const arrays = new Map<string, DrawnArray>()
  /** The same by the array shape's own place in `drawn`, for those without a name too. */
  const arrayAt = new Map<number, DrawnArray>()
  /** Each named element's centre and outline, by name; the last of a name wins. */
  const ends = new Map<string, { index: number; at: [number, number]; end: SceneEnd }>()
  const values = sceneValues(scene, sliders)
  const walk = (nodes: SceneNode[], m: Matrix, vars: Vars): void => {
    for (const node of nodes) {
      if (drawn.length >= SCENE_SHAPE_LIMIT) return
      if (node.type === 'change') {
        changes.push({ change: node, vars })
        continue
      }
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
      const base = {
        id: `s${drawn.length}`,
        step: node.step,
        style,
        ...(node.name ? { name: node.name } : {})
      }
      const at = (p: ScenePair): [number, number] | null => {
        const x = p.x(NaN, vars)
        const y = p.y(NaN, vars)
        return finite(x, y) ? apply(m, x, y) : null
      }
      const remember = (centre: [number, number], end: SceneEnd): void => {
        if (node.name) ends.set(node.name, { index: drawn.length - 1, at: centre, end })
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
          remember(point, { type: 'point' })
          break
        }
        case 'node':
        case 'box': {
          const label = node.label ?? (node.type === 'node' ? node.name : undefined)
          const shape = { ...base, type: node.type, at: [NaN, NaN] as [number, number] }
          if (node.place.type === 'at') {
            const point = at(node.place.at)
            if (!point) break
            shape.at = point
          }
          drawn.push({ ...shape, ...(label ? { label } : {}) })
          const end: SceneEnd =
            node.type === 'node' ? { type: 'node' } : { type: 'box', label: label ?? '' }
          if (node.place.type !== 'at') {
            pending.push({ index: drawn.length - 1, place: node.place, vars })
          }
          remember(shape.at, end)
          break
        }
        case 'array': {
          const columns = Math.max(0, ...node.rows.map((row) => row.length))
          const rows = node.rows.length
          if (columns === 0 || drawn.length + columns * rows + 1 > SCENE_SHAPE_LIMIT) break
          const cellWidth = cellWidthOf(node.rows)
          const [w, h] = [columns * cellWidth, rows]
          // Its point is its first cell's centre, so the cell of index i stands i cells along.
          const first = node.place.type === 'at' ? at(node.place.at) : null
          if (node.place.type === 'at' && !first) break
          const centre: [number, number] = first
            ? [first[0] + (w - cellWidth) / 2, first[1] - (h - 1) / 2]
            : [NaN, NaN]
          const index = drawn.length
          drawn.push({
            ...base,
            style: {},
            type: 'array',
            at: centre,
            w,
            h,
            columns,
            rows,
            indexed: node.indexed === true,
            ...(node.name ? { label: node.name } : {})
          })
          remember(centre, { type: 'rect', w, h })
          const cells = Array.from({ length: rows }, (_, row) =>
            Array.from({ length: columns }, (_, column) => {
              const label = node.rows[row][column] ?? ''
              const name = node.name && cellName(node.name, row, column)
              const place: [number, number] = [
                centre[0] + (column - (columns - 1) / 2) * cellWidth,
                centre[1] + (rows - 1) / 2 - row
              ]
              drawn.push({
                id: `s${drawn.length}`,
                step: node.step,
                style,
                type: 'cell',
                at: place,
                w: cellWidth,
                h: 1,
                ...(name ? { name } : {}),
                ...(label ? { label } : {})
              })
              if (name) {
                ends.set(name, {
                  index: drawn.length - 1,
                  at: place,
                  end: {
                    type: 'rect',
                    w: cellWidth,
                    h: 1,
                    ...(node.indexed && row === rows - 1 ? { under: INDEX_ROOM } : {})
                  }
                })
              }
              return drawn.length - 1
            })
          )
          const array = { index, columns, rows, cellWidth, cells }
          arrayAt.set(index, array)
          if (node.name) arrays.set(node.name, array)
          if (node.place.type !== 'at') pending.push({ index, place: node.place, vars })
          break
        }
        case 'edge':
          drawnEdges.push({ edge: node, vars })
          break
        case 'component': {
          const corner = at(node.at)
          const w = node.w(NaN, vars)
          const h = node.h(NaN, vars)
          if (!corner || !finite(w, h) || w <= 0 || h <= 0) break
          drawn.push({
            ...base,
            type: 'component',
            at: corner,
            w,
            h,
            kind: node.kind,
            source: node.source,
            ...(node.label ? { label: node.label } : {})
          })
          remember([corner[0] + w / 2, corner[1] + h / 2], { type: 'rect', w, h })
          break
        }
        case 'path': {
          const points = node.points.map(at)
          if (points.some((point) => point === null)) break
          const placed = points as Array<[number, number]>
          drawn.push({
            ...base,
            type: 'path',
            points: placed,
            closed: node.closed,
            arrow: node.arrow,
            ...(node.label ? { label: node.label } : {})
          })
          const sum = placed.reduce<[number, number]>(
            (acc, [x, y]) => [acc[0] + x, acc[1] + y],
            [0, 0]
          )
          remember([sum[0] / placed.length, sum[1] / placed.length], { type: 'point' })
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
          remember(centre, { type: 'circle', r })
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
          remember(apply(m, x + w / 2, y + h / 2), { type: 'rect', w: Math.abs(w), h: Math.abs(h) })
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
  walk(scene.nodes, IDENTITY, values)

  const chain = stage === undefined ? null : stageChain(scene, stage)
  const inChain = (step: number): boolean => chain === null || chain.has(step)
  // Without a stage only the lines before any `[Heading]` have changed anything.
  const applied = changes.filter(({ change }) =>
    chain === null ? change.step === 0 : chain.has(change.step)
  )
  applied.sort((a, b) => a.change.step - b.change.step)

  /** The names a reference stands for: the element's own, or those of an array's cells. */
  const namesOf = (ref: SceneRef, vars: Vars): string[] => {
    const array = arrays.get(ref.name)
    if (!ref.index) return [ref.name]
    if (!array) return []
    const numbersIn = (part: SceneIndex, count: number): number[] => {
      const all = Array.from({ length: count }, (_, at) => at)
      if (part.type === 'all') return all
      const from = Math.round(part.type === 'one' ? part.at(NaN, vars) : part.from(NaN, vars))
      const to = part.type === 'one' ? from : Math.round(part.to(NaN, vars))
      return all.filter((at) => at >= from && at <= to)
    }
    const every: SceneIndex = { type: 'all' }
    // One number counts along a single row; in a matrix it is a whole row, as in code.
    const [row, column] =
      ref.index.length === 2
        ? ref.index
        : array.rows === 1
          ? [every, ref.index[0]]
          : [ref.index[0], every]
    return numbersIn(row, array.rows).flatMap((r) =>
      numbersIn(column, array.columns).map((c) => cellName(ref.name, r, c))
    )
  }

  // A name only an edge mentions is a node, placed automatically, from that edge's stage on.
  const edges = drawnEdges.flatMap(({ edge, vars }) => {
    const [starts, stops] = [namesOf(edge.from, vars), namesOf(edge.to, vars)]
    if (starts.length === 0 || stops.length === 0) return []
    return [{ ...edge, from: starts[0], to: stops[0], starts, stops }]
  })
  type Edge = (typeof edges)[number]
  const joins = (edge: Edge, one: string, other: string, either: boolean): boolean =>
    (edge.from === one && edge.to === other) || (either && edge.from === other && edge.to === one)
  /** The edge of an earlier stage that this one writes again: the same edge, with its new look. */
  const again = edges.map((edge, at) => {
    const first = edges.findIndex(
      (other) =>
        other.step < edge.step &&
        other.direction === edge.direction &&
        joins(other, edge.from, edge.to, edge.direction !== 'forward')
    )
    return !edge.name && first >= 0 && first < at ? first : null
  })
  for (const edge of edges) {
    for (const name of [edge.from, edge.to]) {
      if (ends.has(name) || drawn.length >= SCENE_SHAPE_LIMIT) continue
      drawn.push({
        id: `s${drawn.length}`,
        step: edge.step,
        style: {},
        name,
        label: name,
        type: 'node',
        at: [NaN, NaN]
      })
      ends.set(name, { index: drawn.length - 1, at: [NaN, NaN], end: { type: 'node' } })
      pending.push({ index: drawn.length - 1, place: { type: 'auto' }, vars: values })
    }
  }
  /** Puts a shape's centre at a point, whole: a shape with an extent is carried there. */
  const setCentre = (index: number, point: [number, number]): void => {
    const shape = drawn[index]
    const known = shape.name ? ends.get(shape.name) : undefined
    if (shape.type === 'path') {
      const from = known?.index === index ? known.at : point
      const [dx, dy] = [point[0] - from[0], point[1] - from[1]]
      if (finite(dx, dy)) shape.points = shape.points.map(([px, py]) => [px + dx, py + dy])
    } else if (shape.type === 'component') {
      shape.at = [point[0] - shape.w / 2, point[1] - shape.h / 2]
    } else if (shape.type !== 'edge') {
      shape.at = point
    }
    if (shape.name && known?.index === index) ends.set(shape.name, { ...known, at: point })
    const array = arrayAt.get(index)
    array?.cells.forEach((row, r) =>
      row.forEach((cell, c) =>
        setCentre(cell, [
          point[0] + (c - (array.columns - 1) / 2) * array.cellWidth,
          point[1] + (array.rows - 1) / 2 - r
        ])
      )
    )
  }
  /** Half an element's width and height, 0 for what is drawn at a fixed size on screen. */
  const halfOf = (end: SceneEnd | undefined): [number, number] =>
    end?.type === 'rect' ? [end.w / 2, end.h / 2] : end?.type === 'circle' ? [end.r, end.r] : [0, 0]
  const endOf = (index: number): SceneEnd | undefined => {
    const shape = drawn[index]
    return shape.type === 'array' ? { type: 'rect', w: shape.w, h: shape.h } : undefined
  }
  /** Where an element beside another goes, or null while the other has no place yet. */
  const placeBeside = (
    index: number,
    place: Extract<ScenePlace, { type: 'beside' }>,
    vars: Vars
  ): [number, number] | null => {
    const name = namesOf(place.of, vars)[0]
    const other = name === undefined ? undefined : ends.get(name)
    if (!other || !finite(...other.at)) return null
    const [otherX, otherY] = halfOf(other.end)
    const own = arrayAt.get(index)
    const [ownX, ownY] = halfOf(endOf(index))
    const outlined = otherX > 0 && !own
    const by = place.by ? place.by(NaN, vars) : outlined ? BESIDE_OUTLINE_GAP : BESIDE_GAP
    if (!finite(by)) return null
    const [x, y] = other.at
    // Over or under one cell, an array starts there; beside anything else it is centred on it.
    const across = own && place.of.index ? x + (own.columns * own.cellWidth - own.cellWidth) / 2 : x
    const numbered = drawn[arrays.get(place.of.name)?.index ?? -1]
    const under = numbered?.type === 'array' && numbered.indexed ? INDEX_ROOM : 0
    const mine = drawn[index]
    const above = mine.type === 'array' && mine.indexed ? INDEX_ROOM : 0
    switch (place.side) {
      case 'right':
        return [x + otherX + by + ownX, y]
      case 'left':
        return [x - otherX - by - ownX, y]
      case 'above':
        return [across, y + otherY + above + by + ownY]
      case 'below':
        return [across, y - otherY - under - by - ownY]
    }
  }
  // A move puts an element at a point of the plane or beside another, whatever placed it
  // before; its last one counts.
  const moves = new Map<number, { place: NonNullable<SceneChange['place']>; vars: Vars }>()
  for (const { change, vars } of applied) {
    if (change.action !== 'move' || !change.place) continue
    // Sent beside what is not there, it stays where it stood.
    if (change.place.type === 'beside') {
      const beside = namesOf(change.place.of, vars)[0]
      if (beside === undefined || !ends.has(beside)) continue
    }
    for (const target of change.targets) {
      for (const name of namesOf(target, vars)) {
        const known = ends.get(name)
        if (known) moves.set(known.index, { place: change.place, vars })
      }
    }
  }
  const moved = new Set<number>()
  for (const [index, { place, vars }] of moves) {
    if (place.type !== 'at') continue
    const x = place.at.x(NaN, vars)
    const y = place.at.y(NaN, vars)
    if (!finite(x, y)) continue
    const array = arrayAt.get(index)
    setCentre(
      index,
      array ? [x + ((array.columns - 1) * array.cellWidth) / 2, y - (array.rows - 1) / 2] : [x, y]
    )
    moved.add(index)
  }
  // Auto-placed elements first, laid out with the edges among them. One moved in a stage still
  // takes its slot, so the others stand where they stood before the move.
  const autos = pending
    .filter((item) => item.place.type === 'auto' && !arrayAt.has(item.index))
    .slice(0, SCENE_AUTO_LIMIT)
  const box = autoBox(scene, autos.length)
  if (autos.length > 0) {
    const slot = new Map(autos.map((item, at) => [drawn[item.index].name ?? `#${item.index}`, at]))
    const autoEdges = edges.flatMap((edge) => {
      const from = slot.get(edge.from)
      const to = slot.get(edge.to)
      return from === undefined || to === undefined
        ? []
        : [{ from, to, directed: edge.direction === 'forward' }]
    })
    const places = layoutAuto(autos.length, autoEdges, box)
    autos.forEach((item, at) => {
      if (!moved.has(item.index)) setCentre(item.index, places[at])
    })
  }
  // Arrays without a place are stacked, each under the one before it, below any such nodes.
  let floor = autos.length > 0 ? box.y[0] - BESIDE_GAP : box.y[1]
  for (const item of pending) {
    const shape = drawn[item.index]
    if (item.place.type !== 'auto' || shape.type !== 'array') continue
    if (!moved.has(item.index)) {
      setCentre(item.index, [(box.x[0] + box.x[1]) / 2, floor - shape.h / 2])
    }
    floor -= shape.h + BESIDE_GAP + (shape.indexed ? INDEX_ROOM : 0)
  }
  // Then elements beside others, as often as a chain of them needs: those written so, unless a
  // move took them elsewhere, and those a move put there.
  let left = [
    ...pending.flatMap(({ index, place, vars }) =>
      place.type === 'beside' && !moves.has(index) ? [{ index, place, vars }] : []
    ),
    ...[...moves].flatMap(([index, { place, vars }]) =>
      place.type === 'beside' ? [{ index, place, vars }] : []
    )
  ]
  // Until its own place is known, nothing may stand beside where an element was before a move.
  const before = new Map<string, NonNullable<ReturnType<typeof ends.get>>>()
  for (const { index } of left) {
    const shape = drawn[index]
    const known = shape.name ? ends.get(shape.name) : undefined
    if (!known || !shape.name || shape.type === 'path') continue
    before.set(shape.name, known)
    ends.set(shape.name, { ...known, at: [NaN, NaN] })
  }
  for (let round = 0; round < 8 && left.length > 0; round += 1) {
    left = left.filter(({ index, place, vars }) => {
      const point = placeBeside(index, place, vars)
      if (point) setCentre(index, point)
      return point === null
    })
  }
  // Two sent beside each other have no place to start from: they stay where they stood.
  for (const { index } of left) {
    const name = drawn[index].name
    const known = name === undefined ? undefined : before.get(name)
    if (name !== undefined && known) ends.set(name, known)
  }

  // Changes other than moves, stage by stage, and what each stage shows.
  const hidden = new Set<number>()
  const touched = new Set<number>()
  /** What a change is made to: an array's own name stands for its cells too. */
  const changedBy = (ref: SceneRef, vars: Vars): number[] => {
    if (ref.link) return []
    const own = namesOf(ref, vars).flatMap((name) => ends.get(name)?.index ?? [])
    const array = ref.index ? undefined : arrays.get(ref.name)
    return array ? [...own, ...array.cells.flat()] : own
  }
  /** Two elements change places; a cell's index then names what now stands there. */
  const swap = (one: string, two: string): void => {
    const [a, b] = [ends.get(one), ends.get(two)]
    if (!a || !b || a.index === b.index) return
    const cells = drawn[a.index].type === 'cell' && drawn[b.index].type === 'cell'
    setCentre(a.index, b.at)
    setCentre(b.index, a.at)
    if (!cells) return
    ends.set(one, { ...a, index: b.index })
    ends.set(two, { ...b, index: a.index })
    drawn[a.index].name = two
    drawn[b.index].name = one
  }
  for (const { change, vars } of applied) {
    if (change.action === 'swap') {
      const [one, two] = change.targets.map((target) => namesOf(target, vars)[0])
      if (one === undefined || two === undefined) continue
      swap(one, two)
      if (change.step === stage) {
        for (const name of [one, two]) touched.add(ends.get(name)?.index ?? -1)
      }
      continue
    }
    for (const target of change.targets) {
      for (const index of changedBy(target, vars)) {
        const shape = drawn[index]
        if (change.step === stage) touched.add(index)
        if (change.action === 'hide') hidden.add(index)
        else if (change.action === 'show') hidden.delete(index)
        else if (change.action === 'label') {
          // An array's label is its name, not what its cells hold.
          if (shape.type === 'cell' && !target.index) continue
          if (change.label) shape.label = change.label
          else delete shape.label
        } else if (change.action === 'style' && change.style && shape.type !== 'array') {
          const { plain, ...style } = change.style
          shape.style = { ...(plain ? {} : shape.style), ...style }
        }
      }
    }
  }
  // Edges take their changes too: by name, by their ends, or by being written again.
  const edgeStates = edges.map((edge) => ({
    style: {
      ...(edge.tone ? { tone: edge.tone } : {}),
      ...(edge.dashed ? { dashed: true } : {})
    } as SceneStyle,
    label: edge.label,
    hidden: false,
    touched: false
  }))
  const restyle = (at: number, { plain, ...style }: SceneStyle & { plain?: boolean }): void => {
    edgeStates[at].style = { ...(plain ? {} : edgeStates[at].style), ...style }
  }
  /** The edges a change is made to. One of a later stage is not there yet to be changed. */
  const edgesMeant = (ref: SceneRef, vars: Vars, step: number): number[] => {
    if (ref.link) {
      const [one, other] = [namesOf(ref, vars)[0], namesOf(ref.link, vars)[0]]
      const joining = (from: string, to: string): number[] =>
        edges.flatMap((edge, at) => (edge.step <= step && joins(edge, from, to, false) ? [at] : []))
      const written = joining(one, other)
      return written.length > 0 ? written : joining(other, one)
    }
    if (ref.index || ends.has(ref.name)) return []
    const at = edges.map((edge) => edge.name).lastIndexOf(ref.name)
    return at < 0 ? [] : [at]
  }
  const writtenAgain = (step: number): void => {
    edges.forEach((edge, at) => {
      const first = again[at]
      if (edge.step !== step || first === null || !inChain(edges[first].step)) return
      const state = edgeStates[first]
      // `A -> B: red` restyles, as `A: red` does.
      const words = edge.label ? readRestyle(edge.label) : null
      restyle(first, { ...edgeStates[at].style, ...(words ?? {}) })
      if (edge.label && !words) state.label = edge.label
      state.hidden = false
      if (step === stage) state.touched = true
    })
  }
  for (const step of [
    ...new Set([...applied.map(({ change }) => change.step), ...(chain ?? [])])
  ].sort((a, b) => a - b)) {
    for (const { change, vars } of applied) {
      if (change.step !== step) continue
      for (const at of change.targets.flatMap((target) => edgesMeant(target, vars, step))) {
        const state = edgeStates[at]
        if (step === stage) state.touched = true
        if (change.action === 'hide') state.hidden = true
        else if (change.action === 'show') state.hidden = false
        else if (change.action === 'label') state.label = change.label || undefined
        else if (change.action === 'style' && change.style) restyle(at, change.style)
      }
    }
    writtenAgain(step)
  }

  const first = firstSceneStep(scene)
  /** Whether what a stage adds is there in the one shown, still to come, or not on the way to it. */
  const ownOf = (step: number): 'shown' | 'ahead' | 'gone' =>
    stage === undefined || inChain(step) ? 'shown' : step > stage ? 'ahead' : 'gone'
  const shown = (index: number): 'shown' | 'ahead' | 'gone' => {
    const shape = drawn[index]
    if (hidden.has(index)) return 'gone'
    if (shape.type !== 'path' && shape.type !== 'edge' && !finite(...shape.at)) return 'gone'
    return ownOf(shape.step)
  }
  const result: DrawnShape[] = []
  drawn.forEach((shape, index) => {
    const state = shown(index)
    if (state === 'gone') return
    const current =
      stage !== undefined && ((shape.step === stage && stage > first) || touched.has(index))
    result.push({
      ...shape,
      ...(state === 'ahead' ? { ahead: true } : {}),
      ...(current ? { current: true } : {})
    })
  })

  // Edges last, between the centres their ends ended up at; a pair joined twice bows apart.
  const pairs = new Map<string, number>()
  const cellAt = /^(.*)\[(\d+),(\d+)\]$/
  /** Of a run of cells, the one nearest the other end: an edge does not cross its own cells. */
  const nearest = (names: string[], others: string[]): string => {
    const [x, y] = ends.get(others[Math.floor((others.length - 1) / 2)])?.at ?? [0, 0]
    const far = (name: string): number => {
      const at = ends.get(name)?.at ?? [Infinity, Infinity]
      return Math.hypot(at[0] - x, at[1] - y)
    }
    return names.reduce((best, name) => (far(name) < far(best) - 1e-9 ? name : best), names[0])
  }
  for (const [at, written] of edges.slice(0, SCENE_EDGE_LIMIT).entries()) {
    const edge = {
      ...written,
      from: nearest(written.starts, written.stops),
      to: nearest(written.stops, written.starts)
    }
    const from = ends.get(edge.from)
    const to = ends.get(edge.to)
    if (!from || !to || edge.from === edge.to) continue
    const fromState = shown(from.index)
    const toState = shown(to.index)
    const state = edgeStates[at]
    if (fromState === 'gone' || toState === 'gone' || state.hidden) continue
    const earlier = again[at]
    // Drawn already, by the line that wrote it first.
    if (earlier !== null && ownOf(edges[earlier].step) !== 'gone') continue
    const own = ownOf(edge.step)
    if (own === 'gone') continue
    const key = [edge.from, edge.to].sort().join('\u0000')
    const count = pairs.get(key) ?? 0
    pairs.set(key, count + 1)
    let bend = count === 0 ? 0 : (count % 2 === 1 ? 1 : -1) * 0.18 * Math.ceil(count / 2)
    let [fromEnd, toEnd] = [from.end, to.end]
    // Between two cells of one array a straight arrow would run over the cells between them. In
    // a row or a column it leaps over them; to a cell that touches, it runs from one into the other.
    const [a, b] = [cellAt.exec(edge.from), cellAt.exec(edge.to)]
    if (a && b && a[1] === b[1]) {
      const [down, across] = [Number(b[2]) - Number(a[2]), Number(b[3]) - Number(a[3])]
      const single = arrays.get(a[1])?.rows === 1
      if (!single && Math.max(Math.abs(down), Math.abs(across)) === 1) {
        fromEnd = { type: 'inside', r: 0.26 }
        toEnd = fromEnd
      } else if (down === 0 || across === 0) {
        // Over a row, to the right of a column, whichever way it points; a second one the other way.
        const side = (down === 0 ? across > 0 : down > 0) ? -1 : 1
        const far = Math.max(Math.abs(down), Math.abs(across))
        bend = side * (count % 2 === 0 ? 1 : -1) * Math.max(0.5, 1.5 / far)
      }
    }
    const ahead = own === 'ahead' || fromState === 'ahead' || toState === 'ahead'
    const current = stage !== undefined && ((edge.step === stage && stage > first) || state.touched)
    result.push({
      id: `e${at}`,
      type: 'edge',
      step: edge.step,
      style: state.style,
      from: from.at,
      to: to.at,
      fromEnd,
      toEnd,
      direction: edge.direction,
      bend,
      ...(edge.name ? { name: edge.name } : {}),
      ...(state.label ? { label: state.label } : {}),
      ...(ahead ? { ahead: true } : {}),
      ...(current ? { current: true } : {})
    })
  }
  return result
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

/** The points a shape reaches, for fitting the view. */
function reach(shape: DrawnShape): Array<[number, number]> {
  switch (shape.type) {
    case 'path':
      return shape.points
    case 'circle': {
      const [cx, cy] = shape.at
      return [
        [cx - shape.r, cy - shape.r],
        [cx + shape.r, cy + shape.r]
      ]
    }
    case 'edge': {
      const [[x1, y1], [x2, y2]] = [shape.from, shape.to]
      // One leaping over an array's cells reaches past both its ends.
      if (Math.abs(shape.bend) < 0.5) return [shape.from, shape.to]
      const bow = shape.bend / 2
      return [
        shape.from,
        shape.to,
        [(x1 + x2) / 2 + (y2 - y1) * bow, (y1 + y2) / 2 - (x2 - x1) * bow]
      ]
    }
    case 'component':
      return [shape.at, [shape.at[0] + shape.w, shape.at[1] + shape.h]]
    case 'cell':
      return []
    case 'array': {
      const [x, y] = shape.at
      return [
        [x - shape.w / 2, y - shape.h / 2 - (shape.indexed ? INDEX_ROOM : 0)],
        [x + shape.w / 2, y + shape.h / 2]
      ]
    }
    case 'node':
    case 'box': {
      // Drawn at a fixed size on screen: some room round the centre, so it is not cut off.
      const [x, y] = shape.at
      const half = shape.type === 'box' ? 0.5 : 0.3
      return [
        [x - half, y - 0.3],
        [x + half, y + 0.3]
      ]
    }
    default:
      return [shape.at]
  }
}

/**
 * The part of the plane shown: the `x:` and `y:` lines where given, otherwise fitted around
 * every shape at every slider's ends and at every stage, so the view stands still while a
 * slider plays or the stages step.
 */
export function sceneView(scene: SceneVisual): { x: [number, number]; y: [number, number] } {
  const corners = parameterCorners(scene.params)
  const stages =
    scene.steps.length > 0
      ? Array.from({ length: scene.steps.length + 1 }, (_, i) => i)
      : [undefined]
  const everywhere = (visual: SceneVisual, plotX?: [number, number]): DrawnShape[] =>
    corners.flatMap((vars) => stages.flatMap((stage) => drawScene(visual, vars, plotX, stage)))
  const withoutPlots: SceneVisual = { ...scene, nodes: withoutPlotNodes(scene.nodes) }
  const fixed = everywhere(withoutPlots).flatMap(reach)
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

/* ---- Between two stages ---- */

type Point = [number, number]

const between = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t
]

/** What places a shape: its points, whichever way its kind keeps them. */
function anchors(shape: DrawnShape): Point[] {
  if (shape.type === 'path') return shape.points
  if (shape.type === 'edge') return [shape.from, shape.to]
  return [shape.at]
}

/** How far a shape's middle is from where it stands in `other`, or null when it did not move. */
export function shapeShift(shape: DrawnShape, other: DrawnShape | undefined): Point | null {
  if (!other || other.type !== shape.type) return null
  const [to, from] = [anchors(shape), anchors(other)]
  if (to.length !== from.length) return null
  const sum = to.reduce<Point>(
    (acc, [x, y], at) => [acc[0] + x - from[at][0], acc[1] + y - from[at][1]],
    [0, 0]
  )
  const still = to.every(
    ([x, y], at) => Math.abs(x - from[at][0]) < 1e-9 && Math.abs(y - from[at][1]) < 1e-9
  )
  return still || !finite(...sum) ? null : [sum[0] / to.length, sum[1] / to.length]
}

/** The shape on its way from where it stood in `other`: `t` 0 is there, 1 its own place. */
export function shapeBetween(
  shape: DrawnShape,
  other: DrawnShape | undefined,
  t: number
): DrawnShape {
  if (!other || !shapeShift(shape, other)) return shape
  const from = anchors(other)
  if (shape.type === 'path') {
    return { ...shape, points: shape.points.map((point, at) => between(from[at], point, t)) }
  }
  if (shape.type === 'edge') {
    return { ...shape, from: between(from[0], shape.from, t), to: between(from[1], shape.to, t) }
  }
  return { ...shape, at: between(from[0], shape.at, t) }
}

/** A picture on its way to the stage `to`: from another stage, or from where it was when sent on. */
export interface Glide {
  from: number | Glide
  to: number
  /** How far it is, from 0 to 1. */
  along: number
}

/** The shapes a glide starts from; `draw` gives those of a stage. */
export function glideStart(
  from: Glide['from'],
  draw: (stage: number) => DrawnShape[]
): Map<string, DrawnShape> {
  if (typeof from === 'number') return new Map(draw(from).map((shape) => [shape.id, shape]))
  const before = glideStart(from.from, draw)
  return new Map(
    draw(from.to).map((shape) => [shape.id, shapeBetween(shape, before.get(shape.id), from.along)])
  )
}
