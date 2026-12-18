/**
 * Markdown source helpers shared by the renderer and the selection mapper.
 * Pure: parser + tree surgery, no React and no DOM access.
 */
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type {
  ExpansionNode,
  ExpansionRange,
  GuidanceKind,
  GuidanceMark,
  TextHighlight
} from '@delta/core/rich-text'
import { activeExpansion, isSameRange, isStrictlyInside } from '@delta/core/rich-text'
import { VISUAL_BLOCK_SYNTAX } from '@delta/core/prompts'

export const SOURCED_TEXT = 'sourcedText'
export const EXPANSION_NODE = 'expansion'

export interface MarkdownPosition {
  start: { line: number; column: number; offset?: number }
  end: { line: number; column: number; offset?: number }
}

export interface MarkdownNode {
  type: string
  value?: string
  id?: number
  src?: number
  /** A sourced text fragment inside a highlight. */
  highlighted?: boolean
  /**
   * A sourced text fragment (or inline code) inside an open guidance mark: the mark's start and
   * kind, and whether it is the mark's first or last piece, where its outline closes.
   */
  guidance?: { start: number; kind: GuidanceKind; first?: boolean; last?: boolean }
  lang?: string | null
  /** An expansion node's source range, for a code block that places it among its own pieces. */
  range?: ExpansionRange
  position?: MarkdownPosition
  children?: MarkdownNode[]
}

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

function offsetAt(position: MarkdownPosition | undefined, side: 'start' | 'end'): number | null {
  const offset = position?.[side].offset
  return typeof offset === 'number' ? offset : null
}

function walk(node: MarkdownNode, visit: (node: MarkdownNode) => void): void {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function textNode(value: string, startOffset: number, endOffset: number): MarkdownNode {
  return {
    type: 'text',
    value,
    position: {
      start: { line: 1, column: 1, offset: startOffset },
      end: { line: 1, column: 1, offset: endOffset }
    }
  }
}

/* ---- Math delimiters ----
 * Models write math as `$…$`, `$$…$$`, `\(…\)` or `\[…\]`. remark-math only knows the
 * dollar forms, and every expansion anchor is an absolute source offset, so the bracket
 * forms are rewritten to `$$` *in place*: both delimiters are two characters long, so no
 * offset moves.
 */

const INLINE_BRACKET_MATH = /(?<!\\)\\\(((?:(?!\n[ \t]*\n)[\s\S])+?)\\\)/g
/** One line, or the delimiters alone on their own lines (the only shapes `$$` can express). */
const DISPLAY_BRACKET_MATH =
  /^[ \t>]*(?<!\\)\\\[(?:[^\n]+?|[ \t]*\n(?:(?![ \t>]*\n)[\s\S])*?\n[ \t>]*)\\\][ \t]*$/gm

function codeRanges(tree: MarkdownNode): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  walk(tree, (node) => {
    if (node.type !== 'code' && node.type !== 'inlineCode') return
    const start = offsetAt(node.position, 'start')
    const end = offsetAt(node.position, 'end')
    if (start !== null && end !== null) ranges.push([start, end])
  })
  return ranges
}

function normalizeBracketMath(source: string): string {
  if (!source.includes('\\(') && !source.includes('\\[')) return source

  // Code keeps its backslashes: `\(` in a regex example is not math.
  const code = codeRanges(processor.parse(source) as unknown as MarkdownNode)
  const inCode = (offset: number): boolean =>
    code.some(([start, end]) => start <= offset && offset < end)
  const chars = source.split('')

  const rewrite = (open: number, close: number): void => {
    if (inCode(open) || inCode(close)) return
    chars[open] = chars[open + 1] = chars[close] = chars[close + 1] = '$'
  }
  for (const match of source.matchAll(INLINE_BRACKET_MATH)) {
    rewrite(match.index, match.index + match[0].length - 2)
  }
  for (const match of source.matchAll(DISPLAY_BRACKET_MATH)) {
    const open = match.index + match[0].indexOf('\\[')
    rewrite(open, match.index + match[0].lastIndexOf('\\]'))
  }
  return chars.join('')
}

/**
 * A prose dollar amount is not math. Pandoc's rule: the opening `$` is followed by a
 * non-space, the closing `$` follows a non-space and is not followed by a digit. That
 * keeps `$x^2$` while refusing "$5 and $10" and "$5-$10".
 */
function isProseDollarSpan(source: string, start: number, end: number): boolean {
  if (source[start] !== '$' || source[start + 1] === '$') return false
  return /\s/.test(source[start + 1]) || /\s/.test(source[end - 2]) || /\d/.test(source[end] ?? '')
}

/** Turns prose dollar spans back into text, merged so selections can still span them. */
function demoteProseDollars(node: MarkdownNode, source: string): void {
  if (!node.children) return
  const children: MarkdownNode[] = []
  for (const original of node.children) {
    let child = original
    const start = offsetAt(child.position, 'start')
    const end = offsetAt(child.position, 'end')
    if (
      child.type === 'inlineMath' &&
      start !== null &&
      end !== null &&
      isProseDollarSpan(source, start, end)
    ) {
      child = textNode(source.slice(start, end), start, end)
    }

    const previous = children[children.length - 1]
    if (
      child.type === 'text' &&
      previous?.type === 'text' &&
      start !== null &&
      end !== null &&
      offsetAt(previous.position, 'end') === start
    ) {
      children[children.length - 1] = textNode(
        (previous.value ?? '') + (child.value ?? ''),
        offsetAt(previous.position, 'start') ?? start,
        end
      )
      continue
    }
    demoteProseDollars(child, source)
    children.push(child)
  }
  node.children = children
}

export function parseMarkdown(source: string): MarkdownNode {
  const tree = processor.parse(normalizeBracketMath(source)) as unknown as MarkdownNode
  demoteProseDollars(tree, source)
  return tree
}

/** `$$x$$` and `\[x\]` written on one line parse as inline math but are meant as display. */
export function isDisplayMath(source: string, node: MarkdownNode): boolean {
  const start = offsetAt(node.position, 'start')
  if (start === null) return false
  const delimiter = source.slice(start, start + 2)
  return delimiter === '$$' || delimiter === '\\['
}

/* ---- Code text ----
 * A fenced code block shows its source verbatim, so its text can be targeted like a paragraph's
 * (the user, T65): `withCodeText` gives such a block one text child at the offsets of its
 * content. A block in a diagram language is drawn, not shown, and a block whose content is not
 * its source slice (indented inside a list or quote) cannot map offsets: both keep no children
 * and stay whole targets.
 */

/** Where a fenced block's content starts in `source`: after its opening fence line. */
export function codeContentStart(node: MarkdownNode, source: string): number | null {
  const start = offsetAt(node.position, 'start')
  if (start === null) return null
  const next = source.indexOf('\n', start) + 1
  return next > 0 ? next : null
}

function codeTextNode(node: MarkdownNode, source: string): MarkdownNode | null {
  const language = node.lang?.split(/\s+/)[0]
  if (language !== undefined && Object.hasOwn(VISUAL_BLOCK_SYNTAX, language)) return null
  const value = node.value ?? ''
  const contentStart = codeContentStart(node, source)
  if (contentStart === null || value === '') return null
  if (source.slice(contentStart, contentStart + value.length) !== value) return null
  return textNode(value, contentStart, contentStart + value.length)
}

function withCodeText(tree: MarkdownNode, source: string): MarkdownNode {
  walk(tree, (node) => {
    if (node.type !== 'code') return
    const text = codeTextNode(node, source)
    if (text) node.children = [text]
  })
  return tree
}

/** The tree expansions and marks are anchored in: `parseMarkdown` with code blocks' text. */
function parseAnchorable(source: string): MarkdownNode {
  const known = parsedTrees.get(source)
  // Put back as the newest, so the answers last read are the ones kept.
  if (known) parsedTrees.delete(source)
  const tree = known ?? withCodeText(parseMarkdown(source), source)
  parsedTrees.set(source, tree)
  if (parsedTrees.size > PARSED_TREE_LIMIT) {
    parsedTrees.delete(parsedTrees.keys().next().value as string)
  }
  return tree
}

/**
 * Parsing is most of what drawing an answer costs, and the canvas draws the same answers again at
 * every switch between branches (T104). Kept as parsed: what changes a tree takes a copy.
 */
const PARSED_TREE_LIMIT = 200
const parsedTrees = new Map<string, MarkdownNode>()

/* ---- Anchoring ----
 * An expansion replaces its range with one inline element, so a range must be
 * something that can be lifted out of the tree whole: part of one text node, a
 * run of siblings in one phrasing parent, or one code block or formula. Inside a code
 * block, part of one line is text; a range over several lines takes the whole block.
 */

/** Rendered without `data-src` text and only ever targeted as a whole. */
const ATOMS = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'image'])
const INLINE_WRAPPERS = new Set(['strong', 'emphasis', 'delete', 'link', 'linkReference'])
const PHRASING_PARENTS = new Set(['paragraph', 'heading', 'tableCell', ...INLINE_WRAPPERS])

export interface AnchoredRange extends ExpansionRange {
  /**
   * `text`: inside one text node, where the rendered text is the source slice.
   * `inline`: covers markdown markers (bold, a link, inline code among words).
   * `atom`: exactly one code block, formula, inline code span or image.
   */
  kind: 'text' | 'inline' | 'atom'
}

function overlappingChildren(node: MarkdownNode, range: ExpansionRange): MarkdownNode[] {
  return (node.children ?? []).filter((child) => {
    const start = offsetAt(child.position, 'start')
    const end = offsetAt(child.position, 'end')
    return start !== null && end !== null && end > range.start && start < range.end
  })
}

/** Whether DOM offsets inside this text node map 1:1 to the source (no escapes, no quote markers). */
function isVerbatimText(node: MarkdownNode, source: string): boolean {
  const start = offsetAt(node.position, 'start') ?? 0
  const end = offsetAt(node.position, 'end') ?? 0
  return source.slice(start, end) === node.value
}

function anchorInRun(
  parent: MarkdownNode,
  run: MarkdownNode[],
  range: ExpansionRange,
  source: string
): AnchoredRange | null {
  if (!PHRASING_PARENTS.has(parent.type)) return null
  const first = run[0]
  const last = run[run.length - 1]
  const firstStart = offsetAt(first.position, 'start') ?? 0
  const lastEnd = offsetAt(last.position, 'end') ?? 0
  if (first.type === 'text' && !isVerbatimText(first, source)) return null
  if (last.type === 'text' && !isVerbatimText(last, source)) return null
  return {
    // An edge inside bold or a link takes in the whole element: it cannot be split.
    start: first.type === 'text' ? Math.max(range.start, firstStart) : firstStart,
    end: last.type === 'text' ? Math.min(range.end, lastEnd) : lastEnd,
    kind: 'inline'
  }
}

function anchorIn(node: MarkdownNode, range: ExpansionRange, source: string): AnchoredRange | null {
  const overlapping = overlappingChildren(node, range)
  if (overlapping.length === 0) return null
  if (overlapping.length > 1) return anchorInRun(node, overlapping, range, source)

  const child = overlapping[0]
  const start = offsetAt(child.position, 'start') ?? 0
  const end = offsetAt(child.position, 'end') ?? 0
  if (child.type === 'text') {
    return { start: Math.max(range.start, start), end: Math.min(range.end, end), kind: 'text' }
  }
  if (child.type === 'code' && child.children && (range.start > start || range.end < end)) {
    const inner = anchorIn(child, range, source)
    if (inner && !source.slice(inner.start, inner.end).includes('\n')) return inner
    return { start, end, kind: 'atom' }
  }
  if (ATOMS.has(child.type)) return { start, end, kind: 'atom' }
  if (INLINE_WRAPPERS.has(child.type) && range.start <= start && range.end >= end) {
    return { start, end, kind: 'inline' }
  }
  return anchorIn(child, range, source)
}

/**
 * The range an expansion would actually take for a selection: edges that fall
 * inside an element that cannot be split widen to cover it. `null` when the
 * selection cannot become one inline element (it crosses a block boundary).
 */
export function anchoredRange(source: string, range: ExpansionRange): AnchoredRange | null {
  if (range.start >= range.end) return null
  return anchorIn(parseAnchorable(source), range, source)
}

/** Blocks a Transform looks inside for the blocks a selection touches; any other is taken whole. */
const TRANSFORM_CONTAINERS = new Set(['list', 'listItem', 'blockquote', 'table'])

/**
 * The passage a Transform (T90) rewrites for a selection, which may cross blocks. Inside one
 * block it is the range an expansion would take; across blocks it widens to the whole blocks it
 * touches (paragraphs, list items, table rows), so the rewritten markdown never starts or ends
 * inside a list marker, a fence or emphasis. `null` when the selection holds no text.
 */
export function transformRange(source: string, range: ExpansionRange): ExpansionRange | null {
  if (range.start >= range.end) return null
  const anchored = anchoredRange(source, range)
  if (anchored) return { start: anchored.start, end: anchored.end }
  let node = parseAnchorable(source)
  for (;;) {
    const overlapping = overlappingChildren(node, range)
    if (overlapping.length === 0) return null
    const first = overlapping[0]
    if (overlapping.length === 1 && TRANSFORM_CONTAINERS.has(first.type)) {
      node = first
      continue
    }
    // Whole blocks: a paragraph that refused an anchor (escapes) is taken whole too.
    const start = offsetAt(first.position, 'start')
    const end = offsetAt(overlapping[overlapping.length - 1].position, 'end')
    return start === null || end === null || start >= end ? null : { start, end }
  }
}

/** Whether an expansion can sit on exactly this range. */
export function isAnchoredRange(source: string, range: ExpansionRange): boolean {
  const anchored = anchoredRange(source, range)
  return anchored !== null && anchored.start === range.start && anchored.end === range.end
}

/** Whether this slice shows the same with or without markdown rendering. */
export function isPlainMarkdown(text: string): boolean {
  if (!/[*_`$~[\]\\]|^\s*(#|>|\d+[.)]\s|[-+]\s)/m.test(text)) return true
  const [block, ...rest] = parseMarkdown(text).children ?? []
  if (rest.length > 0 || block?.type !== 'paragraph') return false
  const [inner, ...others] = block.children ?? []
  return others.length === 0 && inner?.type === 'text' && inner.value === text
}

function spliceRun(
  children: MarkdownNode[],
  firstIndex: number,
  lastIndex: number,
  expansion: ExpansionNode
): void {
  const first = children[firstIndex]
  const last = children[lastIndex]
  const nodes: MarkdownNode[] = []
  if (first.type === 'text') {
    const start = offsetAt(first.position, 'start') ?? 0
    const before = (first.value ?? '').slice(0, expansion.start - start)
    if (before !== '') nodes.push(textNode(before, start, expansion.start))
  }
  nodes.push({
    type: EXPANSION_NODE,
    id: expansion.id,
    range: { start: expansion.start, end: expansion.end }
  })
  if (last.type === 'text') {
    const start = offsetAt(last.position, 'start') ?? 0
    const end = offsetAt(last.position, 'end') ?? 0
    const after = (last.value ?? '').slice(expansion.end - start)
    if (after !== '') nodes.push(textNode(after, expansion.end, end))
  }
  children.splice(firstIndex, lastIndex - firstIndex + 1, ...nodes)
}

function spliceInChildren(parent: MarkdownNode, expansion: ExpansionNode): boolean {
  const children = parent.children
  if (!children) return false
  const overlapping = overlappingChildren(parent, expansion)
  if (overlapping.length === 0) return false

  const firstIndex = children.indexOf(overlapping[0])
  const lastIndex = children.indexOf(overlapping[overlapping.length - 1])
  const first = overlapping[0]
  const last = overlapping[overlapping.length - 1]
  const start = offsetAt(first.position, 'start') ?? 0
  const end = offsetAt(last.position, 'end') ?? 0

  if (overlapping.length > 1) {
    if (!PHRASING_PARENTS.has(parent.type)) return false
    // An edge may only cut a text node; anything else must lie inside the range.
    if (first.type !== 'text' && start < expansion.start) return false
    if (last.type !== 'text' && end > expansion.end) return false
    if (first.type === 'text' && start > expansion.start) return false
    if (last.type === 'text' && end < expansion.end) return false
    spliceRun(children, firstIndex, lastIndex, expansion)
    return true
  }

  const contains = start <= expansion.start && expansion.end <= end
  if (!contains) return false
  if (first.type === 'text') {
    spliceRun(children, firstIndex, firstIndex, expansion)
    return true
  }
  const isWhole = start === expansion.start && end === expansion.end
  if (isWhole && (ATOMS.has(first.type) || INLINE_WRAPPERS.has(first.type))) {
    spliceRun(children, firstIndex, firstIndex, expansion)
    return true
  }
  return spliceInChildren(first, expansion)
}

/** The decorations a sourced text fragment sits in: highlights and open guidance marks. */
interface Decorations {
  highlights: TextHighlight[]
  marks: GuidanceMark[]
}

function sourcedText(
  value: string,
  src: number,
  inside: (range: ExpansionRange) => boolean,
  mark: GuidanceMark | undefined
): MarkdownNode {
  const range = { start: src, end: src + value.length }
  return {
    type: SOURCED_TEXT,
    value,
    src,
    ...(inside(range) ? { highlighted: true } : {}),
    ...(mark ? { guidance: { start: mark.start, kind: mark.kind } } : {})
  }
}

/**
 * Cuts a text node at highlight and guidance edges. Each piece keeps its own source offset,
 * so the selection mapper reads pieces as it reads whole nodes. Text that is not its source
 * slice (escapes) cannot be cut by offset and is decorated only when wholly inside.
 */
function splitAtDecorations(
  node: MarkdownNode,
  source: string,
  decorations: Decorations
): MarkdownNode[] {
  const value = node.value ?? ''
  const start = offsetAt(node.position, 'start') ?? 0
  const end = offsetAt(node.position, 'end') ?? start + value.length
  const touches = (item: ExpansionRange): boolean => item.end > start && item.start < end
  const highlights = decorations.highlights.filter(touches)
  const marks = decorations.marks.filter(touches)
  const highlighted = (range: ExpansionRange): boolean =>
    highlights.some((item) => item.start <= range.start && range.end <= item.end)
  const markOf = (from: number, to: number): GuidanceMark | undefined =>
    marks.find((item) => item.start <= from && to <= item.end)
  if (highlights.length === 0 && marks.length === 0) {
    return [sourcedText(value, start, () => false, undefined)]
  }
  if (source.slice(start, end) !== value) {
    const whole = { start, end }
    return [sourcedText(value, start, () => highlighted(whole), markOf(start, end))]
  }
  const cuts = new Set([start, end])
  for (const item of [...highlights, ...marks]) {
    if (item.start > start) cuts.add(item.start)
    if (item.end < end) cuts.add(item.end)
  }
  const points = [...cuts].sort((a, b) => a - b)
  return points.slice(0, -1).map((from, index) => {
    const to = points[index + 1]
    return sourcedText(value.slice(from - start, to - start), from, highlighted, markOf(from, to))
  })
}

function markSourceText(node: MarkdownNode, source: string, decorations: Decorations): void {
  if (!node.children) return
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return splitAtDecorations(child, source, decorations)
    if (child.type === 'inlineCode') {
      const from = offsetAt(child.position, 'start')
      const to = offsetAt(child.position, 'end')
      const mark =
        from === null || to === null
          ? undefined
          : decorations.marks.find((item) => item.start <= from && to <= item.end)
      return [mark ? { ...child, guidance: { start: mark.start, kind: mark.kind } } : child]
    }
    markSourceText(child, source, decorations)
    return [child]
  })
}

/**
 * Flags each mark's first and last piece. A mark crossing emphasis or code is several pieces,
 * and only its ends close its outline, so it reads as one passage rather than a row of boxes.
 */
function markGuidanceEdges(tree: MarkdownNode): void {
  const pieces = new Map<number, MarkdownNode[]>()
  walk(tree, (node) => {
    if (!node.guidance) return
    const list = pieces.get(node.guidance.start) ?? []
    list.push(node)
    pieces.set(node.guidance.start, list)
  })
  for (const list of pieces.values()) {
    const first = list[0].guidance
    const last = list[list.length - 1].guidance
    if (first) first.first = true
    if (last) last.last = true
  }
}

/**
 * Several expansions on one range share one place in the text: the active one. A term inside
 * another (T120, the boards) has no place of its own: the term holding it draws it.
 */
export function visibleExpansions(expansions: ExpansionNode[]): ExpansionNode[] {
  const visible: ExpansionNode[] = []
  for (const node of expansions) {
    if (visible.some((other) => isSameRange(other, node))) continue
    if (expansions.some((other) => isStrictlyInside(node, other))) continue
    const active = activeExpansion(expansions.filter((other) => isSameRange(other, node)))
    if (active) visible.push(active)
  }
  return visible.sort((a, b) => a.start - b.start)
}

/**
 * The expansions strictly inside `node`'s range (T120), with offsets into its `originalText`,
 * so a board can draw them inside the term.
 */
export function expansionsInside(node: ExpansionNode, siblings: ExpansionNode[]): ExpansionNode[] {
  return siblings
    .filter((other) => isStrictlyInside(other, node))
    .map((other) => ({ ...other, start: other.start - node.start, end: other.end - node.start }))
}

/**
 * Parses `source` and splices every anchored expansion into the tree as an
 * `expansion` node between split text fragments. Each remaining text node is
 * converted to `sourcedText` nodes carrying their absolute source offsets, cut where
 * a highlight or guidance mark starts or ends.
 */
export function prepareMarkdownTree(
  source: string,
  expansions: ExpansionNode[],
  highlights: TextHighlight[] = [],
  marks: GuidanceMark[] = []
): MarkdownNode {
  const tree = structuredClone(parseAnchorable(source))
  for (const expansion of visibleExpansions(expansions)) spliceInChildren(tree, expansion)
  markSourceText(tree, source, { highlights, marks })
  markGuidanceEdges(tree)
  return tree
}
