/**
 * Diagrams written as fenced blocks (`flow`, `cycle`, `timeline`, `tree`, `venn`, `matrix`,
 * `graph`, `chart`, `trace`, `network`, `scene`, a drawing of its own (`scene.ts`), and `layout`,
 * which arranges several of them), read line by line so a block still streaming draws what has
 * arrived. The syntax the model is taught lives in `VISUAL_BLOCK_SYNTAX`
 * (`@delta/core/prompts`); keep the two in step.
 *
 * Several of them are scenes that move, and say how declaratively: the order of a flow's
 * lines is the order it plays in, a graph's parameters are sliders, and a chart or trace
 * with `[Heading]` frames is stepped from one to the next.
 */
import type { VisualBlockKind } from '@delta/core/prompts'
import { isVisualLanguage } from '@delta/core/visual-answer'
import type { Fn } from './math-expression'
import { compileExpression } from './math-expression'
import type { GraphParam } from './sliders'
import { parseParam, parseRange, startValues } from './sliders'
import type { SceneVisual } from './scene'
import { parseScene, sceneArranges } from './scene'

export type { GraphParam } from './sliders'
export { startValues } from './sliders'
export { isVisualLanguage } from '@delta/core/visual-answer'

export interface VisualItem {
  title: string
  detail?: string
}

export interface VisualTreeNode extends VisualItem {
  children: VisualTreeNode[]
}

export interface VisualSection {
  heading: string
  items: string[]
}

export interface GraphCurve {
  label: string
  fn: Fn
}

/** Its coordinates may use the graph's parameters, so a point can move along a curve. */
export interface GraphPoint {
  x: Fn
  y: Fn
  label: string
}

export interface Graph {
  kind: 'graph'
  curves: GraphCurve[]
  /** `x = 2`: a vertical line, such as an asymptote. */
  verticals: Array<{ x: Fn; label: string }>
  points: GraphPoint[]
  params: GraphParam[]
  xRange?: [number, number]
  yRange?: [number, number]
}

export interface ChartBar {
  label: string
  value: number
}

/** One state of a chart; a chart with several is stepped through them. */
export interface ChartFrame {
  heading: string
  bars: ChartBar[]
}

export interface TraceCell {
  text: string
  marked: boolean
  /** Written `_`: a cell with nothing in it yet, where an empty text may mean no cell at all. */
  blank?: true
}

/** A matrix of a trace that holds several, `span` cells wide, or the sign between two of them. */
export interface TracePart {
  span: number
  sign?: boolean
}

/** One state of a trace: its rows of cells and what happened to reach it. */
export interface TraceFrame {
  caption: string
  rows: TraceCell[][]
}

/** `forward` is an arrow from `from` to `to`, `both` one each way, `none` a plain line. */
export interface NetworkEdge {
  from: number
  to: number
  direction: 'forward' | 'both' | 'none'
  label?: string
}

export type Visual =
  | Graph
  | { kind: 'network'; nodes: string[]; edges: NetworkEdge[] }
  | { kind: 'chart'; title?: string; frames: ChartFrame[] }
  | { kind: 'trace'; head?: string[]; frames: TraceFrame[]; parts?: TracePart[] }
  | { kind: 'flow' | 'cycle' | 'timeline'; items: VisualItem[] }
  | { kind: 'tree'; roots: VisualTreeNode[] }
  | { kind: 'venn'; sections: VisualSection[] }
  | { kind: 'matrix'; sections: VisualSection[]; x?: [string, string]; y?: [string, string] }
  | LayoutVisual
  | SceneVisual

/** Any diagram but a layout: what a layout arranges. */
export type PanelKind = Exclude<VisualBlockKind, 'layout'>

/** One diagram in a layout, with the lines it was drawn from (null while they draw nothing). */
export interface LayoutPanel {
  type: 'panel'
  kind: PanelKind
  caption?: string
  visual: Visual | null
  source: string
}

/** `row`, `column` or `grid N`: diagrams and further arrangements, in order. */
export interface LayoutGroup {
  type: 'group'
  arrange: 'row' | 'column' | 'grid'
  /** Columns of a grid (2 to 4); 1 otherwise. */
  columns: number
  caption?: string
  children: LayoutNode[]
}

export type LayoutNode = LayoutPanel | LayoutGroup

/**
 * Several diagrams arranged in rows, columns and grids (review #90, step 1). A `scene` block that
 * arranges is read as one of these, so the scene language (step 2) takes layouts in as a subset.
 */
export interface LayoutVisual {
  kind: 'layout'
  caption?: string
  root: LayoutGroup
}

/** Markdown the model slipped in anyway: emphasis and code marks, and a leading list marker. */
function plain(text: string): string {
  return text
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `Title: detail`; a colon must be followed by a space, so `10:30` stays a title. */
export function splitItem(line: string): VisualItem | null {
  const text = plain(line)
  if (text === '') return null
  const match = /^(.+?):\s+(.+)$/.exec(text)
  if (!match) return { title: text.replace(/:$/, '') }
  return { title: match[1].trim(), detail: match[2].trim() }
}

function lines(source: string): string[] {
  return source.split(/\r?\n/).filter((line) => line.trim() !== '')
}

function parseItems(source: string): VisualItem[] {
  return lines(source).flatMap((line) => splitItem(line) ?? [])
}

function indentOf(line: string): number {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? ''
  return lead.replace(/\t/g, '  ').length
}

/** Nodes nest by indentation; a deeper line belongs to the nearest shallower one above it. */
function parseTree(source: string): VisualTreeNode[] {
  const roots: VisualTreeNode[] = []
  const stack: Array<{ indent: number; node: VisualTreeNode }> = []
  for (const line of lines(source)) {
    const item = splitItem(line)
    if (!item) continue
    const node: VisualTreeNode = { ...item, children: [] }
    const indent = indentOf(line)
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.node.children.push(node)
    else roots.push(node)
    stack.push({ indent, node })
  }
  return roots
}

function axis(value: string): [string, string] | undefined {
  const [low, high] = value.split('|').map((part) => plain(part))
  return low && high ? [low, high] : undefined
}

function parseSections(source: string): {
  sections: VisualSection[]
  x?: [string, string]
  y?: [string, string]
} {
  const sections: VisualSection[] = []
  let x: [string, string] | undefined
  let y: [string, string] | undefined
  for (const line of lines(source)) {
    const heading = /^\s*\[(.+)\]\s*$/.exec(line)
    const axisLine = /^\s*([xy])\s*:\s*(.+\|.+)$/i.exec(line)
    if (heading) {
      sections.push({ heading: plain(heading[1]), items: [] })
    } else if (axisLine && sections.length === 0) {
      if (axisLine[1].toLowerCase() === 'x') x = axis(axisLine[2])
      else y = axis(axisLine[2])
    } else {
      const text = plain(line)
      if (text === '') continue
      if (sections.length === 0) sections.push({ heading: '', items: [] })
      sections[sections.length - 1].items.push(text)
    }
  }
  return { sections, ...(x ? { x } : {}), ...(y ? { y } : {}) }
}

const GRAPH_CURVE_LIMIT = 4
const GRAPH_PARAM_LIMIT = 3

/**
 * `point: (x, y) label`, split at the comma and the bracket that close the pair rather than
 * the first ones, since a coordinate may be `a*sin(t)`.
 */
function parsePoint(line: string): { x: string; y: string; label: string } | null {
  const open = /^point\s*:\s*\(/i.exec(line)
  if (!open) return null
  let depth = 1
  let comma = -1
  for (let i = open[0].length; i < line.length; i += 1) {
    const char = line[i]
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === ',' && depth === 1 && comma < 0) comma = i
    if (depth > 0) continue
    if (comma < 0) return null
    return {
      x: line.slice(open[0].length, comma),
      y: line.slice(comma + 1, i),
      label: line.slice(i + 1)
    }
  }
  return null
}

/** Lines that do not read are skipped, so a line still streaming in costs nothing. */
function parseGraph(source: string): Graph | null {
  const graph: Graph = { kind: 'graph', curves: [], verticals: [], points: [], params: [] }
  const rest: string[] = []
  // Parameters first: a curve may use one declared on a later line.
  for (const raw of lines(source)) {
    const param = parseParam(raw.trim())
    if (!param) rest.push(raw.trim())
    else if (
      graph.params.length < GRAPH_PARAM_LIMIT &&
      !graph.params.some((known) => known.name === param.name)
    ) {
      graph.params.push(param)
    }
  }
  const names = graph.params.map((param) => param.name)
  const start = startValues(graph.params)
  /** An expression of the parameters alone, which must be a number where they start. */
  const placed = (text: string): Fn | null => {
    const fn = compileExpression(text, names)
    return fn && Number.isFinite(fn(NaN, start)) ? fn : null
  }
  for (const line of rest) {
    const rangeLine = /^([xy])\s*:\s*(.+\|.+)$/i.exec(line)
    const point = parsePoint(line)
    if (rangeLine) {
      const value = parseRange(rangeLine[2])
      if (rangeLine[1].toLowerCase() === 'x') graph.xRange = value
      else graph.yRange = value
    } else if (point) {
      const x = placed(point.x)
      const y = placed(point.y)
      if (x && y) graph.points.push({ x, y, label: plain(point.label) })
    } else {
      const equals = line.lastIndexOf('=')
      const left = equals < 0 ? 'y' : line.slice(0, equals).trim()
      const right = equals < 0 ? line : line.slice(equals + 1).trim()
      if (left.toLowerCase() === 'x') {
        const x = placed(right)
        if (x) graph.verticals.push({ x, label: `x = ${right}` })
        continue
      }
      const fn = compileExpression(right, names)
      if (!fn || graph.curves.length >= GRAPH_CURVE_LIMIT) continue
      graph.curves.push({ label: `${left} = ${right}`, fn })
    }
  }
  return graph.curves.length + graph.points.length + graph.verticals.length > 0 ? graph : null
}

const FRAME_HEADING = /^\s*\[(.+)\]\s*$/

/** `Label: number`; a currency sign (`$1,200`, `-$5`) and an exponent (`1.2e6`) are read too. */
const CHART_BAR = /^(.+):\s*(-)?\s*[$€£¥]?\s*(-?(?:\d[\d,]*)?\.?\d+(?:e[+-]?\d+)?)(.*)$/i
const CHART_NOT_PLAIN = /^\s*(?:[/^]|[×x*]\s*10\b)/i

/** Bars under `[Heading]` lines are frames of one chart; without any, it is a single frame. */
function parseChart(source: string): Visual | null {
  let title: string | undefined
  const frames: ChartFrame[] = []
  for (const line of lines(source)) {
    const titled = /^\s*title\s*:\s*(.+)$/i.exec(line)
    if (titled && frames.length === 0) {
      title = plain(titled[1])
      continue
    }
    const heading = FRAME_HEADING.exec(line)
    if (heading) {
      frames.push({ heading: plain(heading[1]), bars: [] })
      continue
    }
    const bar = CHART_BAR.exec(plain(line))
    // `1/3` or `5 × 10^6` is not the number its first digits spell, so it is left out.
    if (!bar || CHART_NOT_PLAIN.test(bar[4])) continue
    const value = Number(bar[3].replace(/,/g, '')) * (bar[2] ? -1 : 1)
    if (!Number.isFinite(value)) continue
    if (frames.length === 0) frames.push({ heading: '', bars: [] })
    frames[frames.length - 1].bars.push({ label: bar[1].trim(), value })
  }
  const drawn = frames.filter((frame) => frame.bars.length > 0)
  return drawn.length > 0 ? { kind: 'chart', frames: drawn, ...(title ? { title } : {}) } : null
}

function isFencedRow(text: string): boolean {
  return text.length > 1 && text.startsWith('|') && text.endsWith('|')
}

/**
 * Cells split at `|`, or at spaces when the row has none (`5 2 8 1`); a trailing `*` marks
 * the cell. A markdown table's outer pipes and its `---` rule are tolerated.
 */
function parseTraceRow(line: string, markdown = true): TraceCell[] {
  const text = line.replace(/`/g, '').trim()
  // A table rule has pipes and `---`; `- - -` or `| - | - |` is a row of empty cells.
  if (/^[\s|:-]+$/.test(text) && text.includes('|') && text.includes('--')) return []
  // Only a row fenced on both sides is a markdown row; `| R | r` starts with an empty cell.
  const fenced = markdown && isFencedRow(text)
  const parts = text.includes('|')
    ? (fenced ? text.slice(1, -1) : text).split('|').map((part) => part.trim())
    : text.split(/\s+/)
  return parts.map((part) => {
    const marked = /\*+$/.test(part) && part.replace(/\*+$/, '').trim() !== ''
    const value = marked ? part.replace(/\*+$/, '') : part
    const shown = value.replace(/\*\*/g, '').trim()
    return shown === '_' ? { text: '', marked, blank: true } : { text: shown, marked }
  })
}

/** What may stand between two matrices, alone in its cell. */
const TRACE_SIGN = /^(?:[×x·*+\-−=≠≈→⇒⊗∘]|mod\s*\d+)$/
/** One value of a matrix written row by row: a number, a short name or a mark for an empty place. */
const TRACE_VALUE = /^[-−]?(?:\d[\d.,/]*|[A-Za-z]{1,2}\d*|[_?–—…-])\**$/

/**
 * `1* 2 | × | 5* 6 | = | 19 _`: matrices side by side, each packed in one column with a sign in a
 * column of its own between them. Such rows are split into the matrices' own cells, so each value
 * can be marked and each matrix is drawn apart. Null for any other table: every column but the
 * signs' must hold values, the same number in each row, and one of them more than one. The last
 * row may still be streaming in: its last cell may lack values, which are left empty until they
 * come, or the drawing would turn into a plain table and back at every row.
 */
function splitMatrices(frames: TraceFrame[]): { frames: TraceFrame[]; parts: TracePart[] } | null {
  const rows = frames.flatMap((frame) => frame.rows)
  const last = rows[rows.length - 1]
  const width = Math.max(...rows.map((row) => row.length))
  const parts: TracePart[] = []
  const raw = (cell: TraceCell | undefined): string =>
    cell ? `${cell.blank ? '_' : cell.text}${cell.marked ? '*' : ''}` : ''
  for (let column = 0; column < width; column += 1) {
    const texts = rows.map((row) => raw(row[column])).filter((text) => text !== '')
    // Just a `|` so far.
    if (texts.length === 0 && column === width - 1 && last.length === width) break
    if (texts.length === 0) return null
    if (texts.every((text) => TRACE_SIGN.test(text))) {
      parts.push({ span: 1, sign: true })
      continue
    }
    const values = texts.map((text) => text.split(/\s+/))
    const span = values[0].length
    const arriving = last.length === column + 1 && raw(last[column]) !== ''
    const fits = values.every(
      (row, index) =>
        (row.length === span ||
          (arriving && index > 0 && index === values.length - 1 && row.length < span)) &&
        row.every((v) => TRACE_VALUE.test(v))
    )
    if (!fits) return null
    parts.push({ span })
  }
  if (!parts.some((part) => part.sign) || !parts.some((part) => part.span > 1)) return null
  const split = (row: TraceCell[]): TraceCell[] =>
    parts.flatMap((part, column): TraceCell[] => {
      const text = raw(row[column])
      if (part.sign) return [{ text, marked: false }]
      // A shorter matrix has no cells in the rows below it.
      if (text === '') return Array.from({ length: part.span }, () => ({ text: '', marked: false }))
      const values = text.split(/\s+/)
      return Array.from({ length: part.span }, (_, index) => {
        const value = values[index] ?? ''
        const shown = value.replace(/\*+$/, '')
        const marked = /\*$/.test(value)
        return shown === '_' ? { text: '', marked, blank: true } : { text: shown, marked }
      })
    })
  return {
    parts,
    frames: frames.map((frame) => ({ ...frame, rows: frame.rows.map(split) }))
  }
}

/** The frames with a last row that has no `|` read as the first cell of one still streaming in. */
function withLastRowInOneCell(frames: TraceFrame[], written: string[]): TraceFrame[] {
  const line = written[written.length - 1]
  if (line.includes('|') || FRAME_HEADING.test(line)) return frames
  const last = frames[frames.length - 1]
  const cell = { text: line.replace(/`/g, '').trim(), marked: false }
  return [...frames.slice(0, -1), { ...last, rows: [...last.rows.slice(0, -1), [cell]] }]
}

/** Each `[What happened]` line starts a frame holding the whole state after it. */
function parseTrace(source: string): Visual | null {
  let head: string[] | undefined
  const frames: TraceFrame[] = []
  // A markdown table is fenced from its first row on. In any other, a row that starts and ends
  // with `|` begins and ends with an empty cell, as one below a shorter matrix does.
  let markdown: boolean | undefined
  const written = lines(source)
  // A heading whose `]` has not arrived is no row of the frame before it.
  if (/^\s*\[[^\]]*$/.test(written[written.length - 1] ?? '')) written.pop()
  for (const line of written) {
    const heading = FRAME_HEADING.exec(line)
    const headLine = /^\s*head\s*:\s*(.+)$/i.exec(line)
    if (heading) {
      frames.push({ caption: plain(heading[1]), rows: [] })
    } else if (headLine && frames.length === 0) {
      head = parseTraceRow(headLine[1]).map((cell) => cell.text)
    } else {
      if (line.includes('|')) markdown ??= isFencedRow(line.trim())
      const row = parseTraceRow(line, markdown)
      if (row.length === 0) continue
      if (frames.length === 0) frames.push({ caption: '', rows: [] })
      frames[frames.length - 1].rows.push(row)
    }
  }
  const drawn = frames.filter((frame) => frame.rows.length > 0)
  if (drawn.length === 0) return null
  return {
    kind: 'trace',
    ...(splitMatrices(drawn) ??
      splitMatrices(withLastRowInOneCell(drawn, written)) ?? { frames: drawn }),
    ...(head ? { head } : {})
  }
}

const NETWORK_NODE_LIMIT = 14
const NETWORK_EDGE_LIMIT = 24
const NETWORK_LINK = /\s*(<-+>|↔|-+>|→|<-+|←|--+|—)\s*/

/** `backward` (`B <- A`) is drawn as the forward link it means (`A -> B`). */
function linkDirection(link: string): NetworkEdge['direction'] | 'backward' {
  if (link === '↔' || (link.startsWith('<') && link.endsWith('>'))) return 'both'
  if (link.startsWith('<') || link === '←') return 'backward'
  return link.endsWith('>') || link === '→' ? 'forward' : 'none'
}

/**
 * `A -> B: label`, one link per line or a chain (`A -> B -> C`), whose label belongs to its
 * last link. A line with no link is a node standing alone. Names match without regard to case.
 */
function parseNetwork(source: string): Visual | null {
  const nodes: string[] = []
  const edges: NetworkEdge[] = []
  const nodeIndex = (name: string): number => {
    const known = nodes.findIndex((node) => node.toLowerCase() === name.toLowerCase())
    if (known >= 0 || nodes.length >= NETWORK_NODE_LIMIT) return known
    return nodes.push(name) - 1
  }
  for (const line of lines(source)) {
    // The label is cut off first, so a dash or arrow inside it is not read as a link.
    const colon = line.search(/:(\s|$)/)
    const label = colon < 0 ? '' : plain(line.slice(colon + 1))
    const parts = (colon < 0 ? line : line.slice(0, colon)).split(NETWORK_LINK)
    const names = parts.filter((_, index) => index % 2 === 0).map((name) => plain(name))
    let from = names[0] ? nodeIndex(names[0]) : -1
    for (let index = 1; index < names.length; index += 1) {
      const to = names[index] ? nodeIndex(names[index]) : -1
      if (from >= 0 && to >= 0 && edges.length < NETWORK_EDGE_LIMIT) {
        const direction = linkDirection(parts[index * 2 - 1])
        const backward = direction === 'backward'
        edges.push({
          from: backward ? to : from,
          to: backward ? from : to,
          direction: backward ? 'forward' : direction,
          ...(label && index === names.length - 1 ? { label } : {})
        })
      }
      from = to
    }
  }
  return nodes.length > 0 ? { kind: 'network', nodes, edges } : null
}

/** A mermaid node's shape brackets, longest first; the words between them are its label. */
const MERMAID_SHAPES: Array<[string, string]> = [
  ['(((', ')))'],
  ['((', '))'],
  ['([', '])'],
  ['[[', ']]'],
  ['[(', ')]'],
  ['{{', '}}'],
  ['[/', '/]'],
  ['[\\', '\\]'],
  ['[/', '\\]'],
  ['[\\', '/]'],
  ['[', ']'],
  ['(', ')'],
  ['{', '}'],
  ['>', ']']
]

// Mermaid's keywords are lower case; `End` or `END` is how mermaid itself says to name a node.
const MERMAID_SKIP = /^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/

/** `A`, `A[Words]`, `A("Words")` …: the id and, when it has one, the label. */
function readMermaidNode(text: string): { id: string; label?: string; rest: string } | null {
  const id = /^\s*([A-Za-z0-9_]+)/.exec(text)
  if (!id) return null
  const rest = text.slice(id[0].length)
  // The longest opening that fits; some share one (`[/` closes as `/]` or `\]`), so the
  // nearest of its closes ends it.
  let best: { open: string; close: string; end: number } | null = null
  let opened: string | null = null
  for (const [open, close] of MERMAID_SHAPES) {
    if (!rest.startsWith(open) || (opened !== null && open !== opened)) continue
    opened = open
    const end = rest.indexOf(close, open.length)
    if (end >= 0 && (best === null || end < best.end)) best = { open, close, end }
  }
  // No opening: a bare id. An opening whose close has not arrived: still streaming.
  if (opened === null) return { id: id[1], rest }
  if (best === null) return null
  const label = plain(
    rest
      .slice(best.open.length, best.end)
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .replace(/<br\s*\/?>/gi, ' ')
  )
  return { id: id[1], ...(label ? { label } : {}), rest: rest.slice(best.end + best.close.length) }
}

/** A link at the start of `text`, with its words, or null when none starts there. */
function readMermaidLink(
  text: string
): { direction: NetworkEdge['direction']; label?: string; rest: string } | null {
  const forms = [
    // `-- words -->`, `== words ==>`, `-. words .->`
    /^\s*(<)?(?:--|==|-\.)\s+(.+?)\s+(?:-{2,}|={2,}|\.-+)([>ox])?\s*/,
    // `-->`, `---`, `==>`, `-.->`, `<-->`, each perhaps with `|words|` after
    /^\s*(<)?(?:-{2,}|={2,}|-\.+-)()([>ox])?\s*(?:\|([^|]*)\|\s*)?/
  ]
  for (const form of forms) {
    const match = form.exec(text)
    if (!match) continue
    const words = plain(match[2] || match[4] || '')
    const head = match[3] === '>' || match[3] === 'o' || match[3] === 'x'
    const direction = match[1] && head ? 'both' : head || match[1] ? 'forward' : 'none'
    return { direction, ...(words ? { label: words } : {}), rest: text.slice(match[0].length) }
  }
  return null
}

/**
 * A mermaid flowchart (#116): `flowchart TD` or `graph LR`, then nodes (`A[Words]`) and links
 * (`A --> B`, `A -->|label| B`, `A -- label --> B`, `---`, `-.->`, `==>`, chains, `A & B --> C`),
 * drawn as a network. Another kind of mermaid diagram draws nothing, so its text shows.
 */
function parseMermaid(source: string): Visual | null {
  const all = lines(source)
    .map((line) => line.replace(/%%.*$/, '').trim())
    .filter((line) => line !== '')
  const header = /^(?:flowchart|graph)\b[^;]*;?(.*)$/i.exec(all[0] ?? '')
  if (!header) return null
  // `graph LR; A --> B; B --> C`: statements may follow the header on its own line.
  const body = header[1].trim() === '' ? all.slice(1) : [header[1], ...all.slice(1)]
  const ids: string[] = []
  const labels: string[] = []
  const edges: NetworkEdge[] = []
  const nodeIndex = (id: string, label?: string): number => {
    let index = ids.indexOf(id)
    if (index < 0) {
      if (ids.length >= NETWORK_NODE_LIMIT) return -1
      index = ids.push(id) - 1
      labels.push(id)
    }
    if (label) labels[index] = label
    return index
  }
  for (const raw of body) {
    for (const statement of raw.split(';')) {
      let text = statement.trim()
      if (text === '' || MERMAID_SKIP.test(text)) continue
      let before: number[] | null = null
      let pendingLink: { direction: NetworkEdge['direction']; label?: string } | null = null
      while (text.trim() !== '') {
        const group: number[] = []
        for (;;) {
          const node = readMermaidNode(text)
          if (!node) break
          const index = nodeIndex(node.id, node.label)
          if (index >= 0) group.push(index)
          text = node.rest
          const and = /^\s*&\s*/.exec(text)
          if (!and) break
          text = text.slice(and[0].length)
        }
        if (group.length === 0) break
        if (before) {
          for (const from of before) {
            for (const to of group) {
              if (edges.length >= NETWORK_EDGE_LIMIT || !pendingLink) continue
              edges.push({
                from,
                to,
                direction: pendingLink.direction,
                ...(pendingLink.label ? { label: pendingLink.label } : {})
              })
            }
          }
        }
        before = group
        const link = readMermaidLink(text)
        if (!link) break
        pendingLink = link
        text = link.rest
      }
    }
  }
  return ids.length > 0 ? { kind: 'network', nodes: labels, edges } : null
}

export const LAYOUT_PANEL_LIMIT = 6
export const LAYOUT_DEPTH_LIMIT = 3

/** The lines with their shared indentation taken off, so a panel's tree keeps its own levels. */
function dedent(body: string[]): string {
  const filled = body.filter((line) => line.trim() !== '')
  if (filled.length === 0) return ''
  const cut = Math.min(...filled.map(indentOf))
  return filled.map((line) => line.replace(/\t/g, '  ').slice(cut)).join('\n')
}

function isPanelKind(word: string): word is PanelKind {
  return word !== 'layout' && isVisualLanguage(word)
}

/** A diagram a scene may hold as one of its elements: any but a scene or a layout. */
function isComponentKind(word: string): boolean {
  return word !== 'scene' && isPanelKind(word)
}

function withoutEmptyGroups(group: LayoutGroup): LayoutGroup {
  const children = group.children.flatMap((child): LayoutNode[] => {
    if (child.type === 'panel') return [child]
    const kept = withoutEmptyGroups(child)
    return kept.children.length > 0 ? [kept] : []
  })
  return { ...group, children }
}

/**
 * Arrangement lines (`row`, `column`, `grid 2`) hold what is indented under them; a line naming a
 * diagram's kind holds the deeper lines below it as that diagram's own source. Top-level entries
 * stack in a column. A line that is neither is skipped with what is indented under it, so a
 * layout in a layout or a diagram past the limit draws nothing, and a half-streamed line costs
 * nothing.
 */
function parseLayout(source: string): LayoutVisual | null {
  const root: LayoutGroup = { type: 'group', arrange: 'column', columns: 1, children: [] }
  const stack: Array<{ indent: number; group: LayoutGroup; depth: number }> = [
    { indent: -1, group: root, depth: 0 }
  ]
  let caption: string | undefined
  let panels = 0
  let open: { indent: number; panel: LayoutPanel; body: string[] } | null = null
  /** Under a line that names no diagram (a layout in a layout, a code language): skipped. */
  let skipUnder: number | null = null
  const close = (): void => {
    if (!open) return
    open.panel.source = dedent(open.body)
    const visual = parseVisual(open.panel.kind, open.panel.source)
    // A scene that arranges is a layout, and a layout never sits in a layout.
    open.panel.visual = visual?.kind === 'layout' ? null : visual
    open = null
  }
  for (const line of source.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const indent = indentOf(line)
    if (open && indent > open.indent) {
      open.body.push(line)
      continue
    }
    if (skipUnder !== null && indent > skipUnder) continue
    skipUnder = null
    close()
    const text = plain(line)
    const captionLine = /^caption\s*:\s*(.+)$/i.exec(text)
    if (captionLine && caption === undefined && root.children.length === 0 && indent === 0) {
      caption = captionLine[1].trim()
      continue
    }
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack[stack.length - 1]
    const head = /^([a-z]+)(?:\s+(\d+))?\s*(?::\s*(.*))?$/i.exec(text)
    if (!head) continue
    const word = head[1].toLowerCase()
    const label = head[3]?.trim() || undefined
    if (word === 'row' || word === 'column' || word === 'grid') {
      if (parent.depth >= LAYOUT_DEPTH_LIMIT) continue
      const columns = word === 'grid' ? Math.min(4, Math.max(2, Number(head[2] ?? 2))) : 1
      const group: LayoutGroup = {
        type: 'group',
        arrange: word,
        columns,
        ...(label ? { caption: label } : {}),
        children: []
      }
      parent.group.children.push(group)
      stack.push({ indent, group, depth: parent.depth + 1 })
    } else if (isPanelKind(word) && head[2] === undefined && panels < LAYOUT_PANEL_LIMIT) {
      const panel: LayoutPanel = {
        type: 'panel',
        kind: word,
        ...(label ? { caption: label } : {}),
        visual: null,
        source: ''
      }
      parent.group.children.push(panel)
      panels += 1
      open = { indent, panel, body: [] }
    } else {
      skipUnder = indent
    }
  }
  close()
  if (panels === 0) return null
  const kept = withoutEmptyGroups(root)
  const only = kept.children.length === 1 ? kept.children[0] : null
  return {
    kind: 'layout',
    ...(caption ? { caption } : {}),
    root: only?.type === 'group' ? only : kept
  }
}

/** The diagram in `source`, or null when nothing in it can be drawn yet. */
export function parseVisual(kind: VisualBlockKind, source: string): Visual | null {
  if (kind === 'layout') return parseLayout(source)
  // Every layout is a scene too: one that arranges diagrams instead of drawing.
  if (kind === 'scene') {
    return sceneArranges(source, isPanelKind)
      ? parseLayout(source)
      : parseScene(source, isComponentKind)
  }
  if (kind === 'graph') return parseGraph(source)
  if (kind === 'chart') return parseChart(source)
  if (kind === 'trace') return parseTrace(source)
  if (kind === 'network') return parseNetwork(source)
  if (kind === 'mermaid') return parseMermaid(source)
  if (kind === 'tree') {
    const roots = parseTree(source)
    return roots.length > 0 ? { kind, roots } : null
  }
  if (kind === 'venn' || kind === 'matrix') {
    const parsed = parseSections(source)
    if (parsed.sections.length === 0) return null
    if (kind === 'venn') return { kind, sections: parsed.sections.slice(0, 3) }
    return { kind, ...parsed, sections: parsed.sections.slice(0, 4) }
  }
  const items = parseItems(source)
  return items.length > 0 ? { kind, items } : null
}
