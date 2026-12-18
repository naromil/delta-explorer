/**
 * Markdown renderer for turn content and expansion answers.
 *
 * Pipeline: remark parse (+GFM, math) → splice expansion nodes by source offset →
 * mdast-util-to-hast (custom handlers for expansion + sourced text) →
 * hast-util-to-jsx-runtime with a React component map.
 *
 * Two output modes:
 * - `inline: false` renders real block elements (p, ul, li, pre, table, …).
 * - `inline: true` maps every block construct to a `<span>` with a `md-*`
 *   class, so an expansion answer can live inside the frame `<span>` without
 *   invalid nesting.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { toHast } from 'mdast-util-to-hast'
import type { Handlers } from 'mdast-util-to-hast'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import type { Element, ElementContent, Root as HastRoot } from 'hast'
import type { Root as MdastRoot } from 'mdast'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { isSameRange } from '@delta/core/rich-text'
import { openGuidanceMarks } from '@delta/core/guidance'
import { highlightCode } from '../lib/highlight'
import { renderMath } from '../lib/math'
import { safeHref } from '../lib/safe-url'
import { isVisualLanguage } from '../lib/visuals'
import {
  EXPANSION_NODE,
  SOURCED_TEXT,
  codeContentStart,
  expansionsInside,
  isDisplayMath,
  prepareMarkdownTree
} from '../lib/markdown'
import type { MarkdownNode } from '../lib/markdown'
import VisualBlock from './VisualBlock'
import { guidanceKey, useGuidanceHover } from './useGuidanceHover'
import type { GuidanceRequest } from './useGuidanceHover'

const EXPANSION_ELEMENT = 'expansion-frame'
const NO_MARKS: GuidanceMark[] = []
const MATH_ELEMENT = 'math-formula'

export interface MarkdownActions {
  onFold: (id: number) => void
  onUnfold: (id: number) => void
}

/**
 * `group` is every expansion on the node's range, including the node; `inside` the expansions
 * strictly inside it (T120, only on the boards), with offsets into its `originalText`.
 */
export type RenderExpansion = (
  node: ExpansionNode,
  group: ExpansionNode[],
  inside: ExpansionNode[]
) => React.ReactNode

interface ExpansionEntry {
  node: ExpansionNode
  group: ExpansionNode[]
  inside: ExpansionNode[]
}

interface ExpansionRenderContext extends MarkdownActions {
  nodes: ReadonlyMap<number, ExpansionEntry>
  renderExpansion: RenderExpansion
}

const ExpansionRenderContext = createContext<ExpansionRenderContext | null>(null)

interface ExpansionSlotProps {
  'data-expansion-id'?: number
}

function ExpansionSlot(props: ExpansionSlotProps): React.ReactNode {
  const context = useContext(ExpansionRenderContext)
  if (!context) return null
  const id = props['data-expansion-id']
  const entry = typeof id === 'number' ? context.nodes.get(id) : undefined
  if (!entry) return null
  return context.renderExpansion(entry.node, entry.group, entry.inside)
}

interface InlineElementProps {
  children?: React.ReactNode
  style?: React.CSSProperties
}

function inlineElement(className: string): (props: InlineElementProps) => React.JSX.Element {
  return function InlineElement({ children, style }: InlineElementProps): React.JSX.Element {
    return (
      <span className={className} style={style}>
        {children}
      </span>
    )
  }
}

interface ImageFallbackProps {
  alt?: string
  src?: string
}

/** Images render as their alt text: no remote fetch from the renderer. */
function ImageFallback({ alt, src }: ImageFallbackProps): React.JSX.Element {
  return <span className="md-img">{alt || src || ''}</span>
}

type JsxOptions = Parameters<typeof toJsxRuntime>[1]

interface AnchorProps {
  href?: string
  children?: React.ReactNode
}

/**
 * `target="_blank"` routes the click through `setWindowOpenHandler`, which hands
 * the URL to the system browser, so the app window never navigates. The tooltip
 * always shows the real URL: a model-written title or label must not disguise
 * the destination. Other schemes (`javascript:`, `data:`, `file:`, `mailto:`)
 * degrade to plain text.
 */
function Anchor({ href, children }: AnchorProps): React.JSX.Element {
  const url = safeHref(href)
  if (!url) return <span className="md-link">{children}</span>
  return (
    <a className="md-link" href={url} title={url} rel="noopener noreferrer" target="_blank">
      {children}
    </a>
  )
}

interface MathFormulaProps {
  'data-tex'?: string
  'data-display'?: string
  'data-atom-start'?: number
  'data-atom-end'?: number
}

function MathFormula(props: MathFormulaProps): React.JSX.Element {
  const tex = props['data-tex'] ?? ''
  const display = props['data-display'] === 'true'
  const html = useMemo(() => renderMath(tex, display), [tex, display])
  return (
    <span
      className={display ? 'md-math md-math-display' : 'md-math'}
      data-atom-start={props['data-atom-start']}
      data-atom-end={props['data-atom-end']}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

interface CodeBlockProps {
  children?: React.ReactNode
  /** The code as written: the block may show expansions inside it, which Copy leaves out. */
  'data-code'?: string
}

/** Block-mode fenced code with its own Copy button, so copying needs no manual selection. */
function CodeBlock({ children, 'data-code': code }: CodeBlockProps): React.JSX.Element {
  const preRef = useRef<HTMLPreElement>(null)
  const timerRef = useRef<number | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = async (): Promise<void> => {
    // mdast-util-to-hast appends one newline to every fenced block.
    const text = code ?? (preRef.current?.textContent ?? '').replace(/\n$/, '')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return
    }
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setCopied(false)
    }, 1500)
  }

  return (
    <div className="md-codeblock">
      <pre ref={preRef}>{children}</pre>
      <button
        type="button"
        className="md-codeblock-copy"
        onClick={() => void handleCopy()}
        aria-label="Copy code"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

/** A fenced block in a diagram language, drawn by `VisualBlock` instead of shown as code. */
const VISUAL_ELEMENT = 'delta-visual'

const INLINE_COMPONENTS: Record<string, React.ComponentType<never>> = {
  [EXPANSION_ELEMENT]: ExpansionSlot as React.ComponentType<never>,
  [MATH_ELEMENT]: MathFormula as React.ComponentType<never>,
  [VISUAL_ELEMENT]: VisualBlock as React.ComponentType<never>,
  p: inlineElement('md-p') as React.ComponentType<never>,
  h1: inlineElement('md-h1') as React.ComponentType<never>,
  h2: inlineElement('md-h2') as React.ComponentType<never>,
  h3: inlineElement('md-h3') as React.ComponentType<never>,
  h4: inlineElement('md-h4') as React.ComponentType<never>,
  h5: inlineElement('md-h5') as React.ComponentType<never>,
  h6: inlineElement('md-h6') as React.ComponentType<never>,
  ul: inlineElement('md-list md-ul') as React.ComponentType<never>,
  ol: inlineElement('md-list md-ol') as React.ComponentType<never>,
  li: inlineElement('md-li') as React.ComponentType<never>,
  blockquote: inlineElement('md-quote') as React.ComponentType<never>,
  pre: inlineElement('md-pre') as React.ComponentType<never>,
  table: inlineElement('md-table') as React.ComponentType<never>,
  thead: inlineElement('md-table-head') as React.ComponentType<never>,
  tbody: inlineElement('md-table-body') as React.ComponentType<never>,
  tfoot: inlineElement('md-table-foot') as React.ComponentType<never>,
  tr: inlineElement('md-row') as React.ComponentType<never>,
  td: inlineElement('md-cell') as React.ComponentType<never>,
  th: inlineElement('md-cell') as React.ComponentType<never>,
  hr: inlineElement('md-hr') as React.ComponentType<never>,
  section: inlineElement('md-section') as React.ComponentType<never>,
  img: ImageFallback as React.ComponentType<never>,
  a: Anchor as React.ComponentType<never>
}

const BLOCK_COMPONENTS: Record<string, React.ComponentType<never>> = {
  [EXPANSION_ELEMENT]: ExpansionSlot as React.ComponentType<never>,
  [MATH_ELEMENT]: MathFormula as React.ComponentType<never>,
  [VISUAL_ELEMENT]: VisualBlock as React.ComponentType<never>,
  pre: CodeBlock as React.ComponentType<never>,
  img: ImageFallback as React.ComponentType<never>,
  a: Anchor as React.ComponentType<never>
}

/**
 * Source range of a code block or formula, read back by the selection mapper:
 * their rendered text does not map to source offsets, so they are targeted whole.
 */
function atomProperties(node: MarkdownNode, anchored: boolean): Record<string, number> {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (!anchored || typeof start !== 'number' || typeof end !== 'number') return {}
  return { 'data-atom-start': start, 'data-atom-end': end }
}

function mathElement(tex: string, display: boolean, atom: Record<string, number>): Element {
  return {
    type: 'element',
    tagName: MATH_ELEMENT,
    properties: { 'data-tex': tex, 'data-display': String(display), ...atom },
    children: []
  }
}

function guidanceClasses(node: MarkdownNode, leaving: number[]): string[] {
  const guidance = node.guidance
  if (!guidance) return []
  return [
    'md-guidance',
    ...(guidance.first ? ['md-guidance-first'] : []),
    ...(guidance.last ? ['md-guidance-last'] : []),
    ...(leaving.includes(guidance.start) ? ['is-leaving'] : [])
  ]
}

function sourcedClasses(node: MarkdownNode, leaving: number[]): string[] {
  return [...(node.highlighted ? ['md-highlight'] : []), ...guidanceClasses(node, leaving)]
}

/**
 * A mark's first piece is a Tab stop, like a term: focus shows its Expand / Silence bar, Enter
 * expands and Delete silences (`useGuidanceHover`), so a mark needs no mouse.
 */
function guidanceProperties(
  node: MarkdownNode,
  guidanceScope: string
): Record<string, string | number> {
  return node.guidance
    ? {
        'data-guidance': guidanceKey(guidanceScope, node.guidance.start),
        'data-guidance-kind': node.guidance.kind,
        ...(node.guidance.first
          ? { role: 'button', tabIndex: 0, ariaKeyShortcuts: 'Enter Delete' }
          : {})
      }
    : {}
}

/** One stretch of a code block's content: sourced text, or an expansion standing in its place. */
interface CodePiece {
  from: number
  to: number
  text?: MarkdownNode
  expansionId?: number
}

function codePieces(node: MarkdownNode): CodePiece[] {
  const pieces: CodePiece[] = []
  for (const child of node.children ?? []) {
    if (child.type === SOURCED_TEXT && child.src !== undefined) {
      pieces.push({ from: child.src, to: child.src + (child.value ?? '').length, text: child })
    } else if (child.type === EXPANSION_NODE && child.range && child.id !== undefined) {
      pieces.push({ from: child.range.start, to: child.range.end, expansionId: child.id })
    }
  }
  return pieces
}

function expansionElement(id: number): Element {
  return {
    type: 'element',
    tagName: EXPANSION_ELEMENT,
    properties: { 'data-expansion-id': id },
    children: []
  }
}

/**
 * Lays a code block's pieces over its highlighted text: each run of text becomes a sourced
 * span (its offset, highlight and guidance mark) inside the token span it belongs to, and an
 * expansion takes the place of its text where that text starts. The highlighter's text is the
 * code itself, so walking it in order keeps the offsets exact.
 */
function overlayCode(
  nodes: ElementContent[],
  pieces: CodePiece[],
  cursor: { at: number },
  sourced: (text: MarkdownNode, from: number, value: string) => Element
): ElementContent[] {
  const out: ElementContent[] = []
  for (const node of nodes) {
    if (node.type === 'element') {
      out.push({ ...node, children: overlayCode(node.children, pieces, cursor, sourced) })
      continue
    }
    if (node.type !== 'text') {
      out.push(node)
      continue
    }
    const from = cursor.at
    const to = from + node.value.length
    cursor.at = to
    let covered = from
    for (const piece of pieces) {
      if (piece.to <= from || piece.from >= to) continue
      if (piece.expansionId !== undefined) {
        if (piece.from >= from) out.push(expansionElement(piece.expansionId))
      } else if (piece.text) {
        const start = Math.max(from, piece.from)
        const end = Math.min(to, piece.to)
        // A piece cut by token spans closes a mark's outline only at its own ends.
        const guidance = piece.text.guidance && {
          ...piece.text.guidance,
          first: piece.text.guidance.first === true && start === piece.from,
          last: piece.text.guidance.last === true && end === piece.to
        }
        const text = guidance ? { ...piece.text, guidance } : piece.text
        out.push(sourced(text, start, node.value.slice(start - from, end - from)))
      }
      covered = Math.max(covered, Math.min(to, piece.to))
    }
    // The newline after the last line belongs to no piece.
    if (covered < to) out.push({ type: 'text', value: node.value.slice(covered - from) })
  }
  return out
}

function createHandlers(
  source: string,
  anchored: boolean,
  guidanceScope: string,
  leaving: number[]
): Handlers {
  const sourcedSpan = (node: MarkdownNode, src: number, value: string): Element => {
    const className = sourcedClasses(node, leaving)
    return {
      type: 'element',
      tagName: 'span',
      properties: {
        ...(anchored ? { 'data-src': src } : {}),
        ...(className.length > 0 ? { className } : {}),
        ...guidanceProperties(node, guidanceScope)
      },
      children: [{ type: 'text', value }]
    }
  }
  return {
    [SOURCED_TEXT]: (_state, node: MarkdownNode) =>
      sourcedSpan(node, node.src ?? 0, node.value ?? ''),
    [EXPANSION_NODE]: (_state, node: MarkdownNode) => ({
      type: 'element',
      tagName: EXPANSION_ELEMENT,
      properties: { 'data-expansion-id': node.id },
      children: []
    }),
    inlineMath: (_state, node: MarkdownNode) =>
      mathElement(node.value ?? '', isDisplayMath(source, node), atomProperties(node, anchored)),
    math: (_state, node: MarkdownNode) =>
      mathElement(node.value ?? '', true, atomProperties(node, anchored)),
    code: (_state, node: MarkdownNode) => {
      const language = node.lang?.split(/\s+/)[0]
      if (isVisualLanguage(language)) {
        return {
          type: 'element',
          tagName: VISUAL_ELEMENT,
          properties: {
            'data-kind': language,
            'data-source': node.value ?? '',
            ...atomProperties(node, anchored)
          },
          children: []
        }
      }
      // Same trailing newline as the default handler; CodeBlock's Copy strips it.
      const highlighted = highlightCode(node.value ? `${node.value}\n` : '', language)
      const contentStart = node.children ? codeContentStart(node, source) : null
      const children =
        contentStart === null
          ? highlighted
          : overlayCode(highlighted, codePieces(node), { at: contentStart }, sourcedSpan)
      return {
        type: 'element',
        tagName: 'pre',
        properties: { 'data-code': node.value ?? '' },
        children: [
          {
            type: 'element',
            tagName: 'code',
            properties: {
              ...(language ? { className: [`language-${language}`] } : {}),
              ...atomProperties(node, anchored)
            },
            children
          }
        ]
      }
    },
    inlineCode: (_state, node: MarkdownNode) => {
      const offset = node.position?.start.offset
      const ticks =
        typeof offset === 'number' ? (source.slice(offset).match(/^`+/) ?? [''])[0].length : 1
      return {
        type: 'element',
        tagName: 'code',
        properties: {
          ...(anchored && typeof offset === 'number' ? { 'data-src': offset + ticks } : {}),
          ...(node.guidance
            ? {
                className: guidanceClasses(node, leaving),
                ...guidanceProperties(node, guidanceScope)
              }
            : {})
        },
        children: [{ type: 'text', value: node.value ?? '' }]
      }
    }
  } as unknown as Handlers
}

function renderMarkdown(
  source: string,
  expansions: ExpansionNode[],
  highlights: TextHighlight[] | undefined,
  marks: GuidanceMark[],
  guidanceScope: string,
  leaving: number[],
  inline: boolean,
  anchored: boolean
): React.ReactNode {
  const tree = prepareMarkdownTree(source, expansions, highlights, marks)
  const hast = toHast(tree as unknown as MdastRoot, {
    handlers: createHandlers(source, anchored, guidanceScope, leaving)
  }) as HastRoot
  const components = inline ? INLINE_COMPONENTS : BLOCK_COMPONENTS
  return toJsxRuntime(hast, {
    ...jsxRuntime,
    components: components as JsxOptions['components']
  } as JsxOptions) as React.ReactNode
}

export interface MarkdownProps extends MarkdownActions {
  source: string
  expansions: ExpansionNode[]
  /** Passages the user marked; offsets into `source`. */
  highlights?: TextHighlight[]
  /** Guidance on passages of `source`; only open ones are drawn, and only with `onGuidance`. */
  marks?: GuidanceMark[]
  onGuidance?: GuidanceRequest
  inline?: boolean
  /**
   * `false` renders display-only text (a folded pill's original): offsets would be
   * relative to that snippet, so no element may look like a selection target.
   */
  anchored?: boolean
  renderExpansion: RenderExpansion
}

function buildNodeEntries(expansions: ExpansionNode[]): Map<number, ExpansionEntry> {
  return new Map(
    expansions.map((node) => [
      node.id,
      {
        node,
        group: expansions.filter((other) => isSameRange(other, node)),
        inside: expansionsInside(node, expansions)
      }
    ])
  )
}

function Markdown({
  source,
  expansions,
  highlights,
  marks,
  onGuidance,
  inline = false,
  anchored = true,
  onFold,
  onUnfold,
  renderExpansion
}: MarkdownProps): React.JSX.Element {
  const guidanceScope = useId()
  // Only whether marks are answered decides what is drawn: a new callback must not redraw the text.
  const guided = onGuidance !== undefined
  const shownMarks = useMemo(
    () =>
      anchored && guided
        ? // An expansion the user opened on the same words already follows the mark.
          openGuidanceMarks(marks).filter(
            (mark) => !expansions.some((node) => node.start < mark.end && mark.start < node.end)
          )
        : NO_MARKS,
    [anchored, guided, marks, expansions]
  )
  const guidance = useGuidanceHover(guidanceScope, shownMarks, onGuidance)
  const context = useMemo<ExpansionRenderContext>(
    () => ({
      nodes: buildNodeEntries(expansions),
      onFold,
      onUnfold,
      renderExpansion
    }),
    [expansions, onFold, onUnfold, renderExpansion]
  )

  const body = useMemo(
    () =>
      renderMarkdown(
        source,
        expansions,
        highlights,
        shownMarks,
        guidanceScope,
        guidance.leavingStarts,
        inline,
        anchored
      ),
    [
      source,
      expansions,
      highlights,
      shownMarks,
      guidanceScope,
      guidance.leavingStarts,
      inline,
      anchored
    ]
  )
  const hover =
    shownMarks.length > 0
      ? {
          onMouseOver: guidance.onMouseOver,
          onMouseLeave: guidance.onMouseLeave,
          onClick: guidance.onClick,
          onFocus: guidance.onFocus,
          onBlur: guidance.onBlur,
          onKeyDown: guidance.onKeyDown
        }
      : {}

  return (
    <ExpansionRenderContext.Provider value={context}>
      {inline ? (
        <span className="markdown-inline" {...hover}>
          {body}
        </span>
      ) : (
        <div className="markdown-body" {...hover}>
          {body}
        </div>
      )}
      {guidance.bar}
    </ExpansionRenderContext.Provider>
  )
}

export default Markdown
