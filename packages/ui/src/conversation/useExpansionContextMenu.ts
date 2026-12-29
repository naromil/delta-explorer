import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoardFiles } from '../lib/draft-pictures'
import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import type { Turn } from '@delta/core/conversation'
import type { ExpansionRange, ExpansionTarget } from '@delta/core/rich-text'
import {
  findExpansionInNodes,
  findExpansionInTurns,
  flattenMarkdown,
  isHighlighted,
  isSameRange,
  validateExpansionTarget
} from '@delta/core/rich-text'
import { isTermSelection } from '@delta/core/prompts'
import type { TransformTarget } from '@delta/core/transform'
import { transformLosses } from '@delta/core/transform'
import { useUiHost } from '../host'
import { isEditableTarget } from '../lib/editable'
import { anchoredRange, isAnchoredRange, transformRange } from '../lib/markdown'
import type { ContextMenuItem, ContextMenuState } from './ContextMenu'
import type { ExpandPromptState, ExpandUnder, TypedExpansion } from './ExpandPrompt'
import { useKept } from '../lib/kept'
import type { ExpandSelectionBarState } from './ExpandSelectionBar'
import type { FramePopupAt } from './ExpansionFrame'
import { confirmAction } from './confirm-action'
import { useBoardPreferences } from '../lib/board-preferences'
import type { ExpandOutcome } from './expand-outcome'

export type { ExpansionTarget }

/** Toggles a highlight on `range` of a turn's content, or of an expansion's answer. */
export type HighlightRequest = (
  turnId: number,
  range: ExpansionRange,
  parentExpansionId?: number
) => void

/** How a Transform went; when nothing was changed, why, for the notice. */
/** `notice`: something to say although it worked, such as what the model's tools did (T121). */
export type TransformOutcome = { ok: true; notice?: string } | { ok: false; reason: string }

/**
 * Rewrites `passage`, standing at `target`, by `instruction` (blank simplifies) (T90). Settles
 * once the new text is in place or the request failed.
 */
export type TransformHandler = (
  target: TransformTarget,
  passage: string,
  instruction: string
) => Promise<TransformOutcome>

/** What the selected text is, for linking it elsewhere (the canvas). */
export interface SelectedPassage {
  turnId: number
  /** The expansion whose answer holds the passage; absent for a turn's own content. */
  parentExpansionId?: number
  text: string
  /** Where the selection ends on screen. */
  x: number
  y: number
}

export type ExpandRequest = (
  turnId: number,
  target: ExpansionTarget,
  prompt?: string,
  attachments?: ImageAttachment[],
  answerLength?: AnswerLength,
  under?: ExpandUnder
) => ExpandOutcome

interface SourceAnchor {
  offset: number
  frameId: number | null
  /** The point was inside a board term and moved to its edge (T120). */
  term?: boolean
}

interface SourceSelection {
  start: number
  end: number
  frameId: number | null
  /** An edge was moved to a term's edge, so the rendered text is not the source slice. */
  term?: boolean
}

interface PendingSelection {
  turnId: number
  /** Cloned at menu-open so submit can re-resolve if the DOM is still alive. */
  range: Range | null
  selection: string
  /** Fallback computed at menu-open (used when the Range was detached). */
  target: ExpansionTarget | null
}

interface UseExpansionContextMenuOptions {
  turns: Turn[]
  onExpand: ExpandRequest
  onUnfold: (id: number) => void
  onRetryExpansion?: (id: number) => void
  onEditExpansion?: (id: number, prompt: string) => void
  onDismissExpansion?: (id: number) => void
  /** The prompt can attach images: only where the composer can. */
  allowImages?: boolean
  /** Why the questions here take no pictures after all, asked as one is added. */
  imagesRefused?: () => string | null
  /** The board that also takes the files of its fields (T147). */
  boardFiles?: BoardFiles
  /** Which turns hold expandable text; answers by default, and a canvas adds its pages. */
  canExpandTurn?: (turn: Turn) => boolean
  /** Offers Highlight on the selection bar. */
  onHighlight?: HighlightRequest
  /** Offers Transform on the selection bar and Ctrl/Cmd+T, on answers only (T90). */
  onTransform?: TransformHandler
  /** Offers Link on the selection bar. */
  onLinkSelection?: (passage: SelectedPassage) => void
  /**
   * A selection may hold terms already expanded (T120): the boards draw a term inside the term
   * that holds it. The chat's inline frames replace their words, so it leaves this off.
   */
  nestExpansions?: boolean
  /** The length the expand field starts with (T87: the canvas's, from its expansion width). */
  defaultAnswerLength?: AnswerLength
  /**
   * Where the field stands on the board, as the card it will become; without it, or a passage it
   * cannot place, the field floats over the passage.
   */
  standUnder?: (passage: Range | null) => ExpandUnder | undefined
  /** The conversation whose half-written questions, standing on the board, are kept while it is away. */
  keepFor?: string
}

/** A new expansion's question, begun and not sent: all it takes to stand under its passage again. */
interface KeptExpansion {
  turnId: number
  target: ExpansionTarget
  selection: string
  at: FramePopupAt
  under: ExpandUnder
  typed: TypedExpansion
}

const isAnswer = (turn: Turn): boolean => turn.role === 'assistant'

/** A selection in an answer, with what it would expand if the user asks. */
interface LiveSelection {
  turnId: number
  range: Range
  text: string
  /** Source offsets of the selection as made, before any widening for an expansion. */
  anchors: SourceSelection | null
  resolved: TargetResult
}

const FRAME_SELECTOR = '[data-expansion-id]'
const ATOM_SELECTOR = '[data-atom-start]'
/** A board term (T120): its words have no per-character mapping, so an edge in it is its edge. */
const TERM_SELECTOR = '[data-term-start]'
const PILL_SELECTOR = '.queried[data-expansion-id]'
const OVERLAY_SELECTOR = '.expand-selection-bar, #expandPrompt, .canvas-expand-draft, #ctxMenu'
/** What one selection may reach across: a message of the chat, or a card. */
const SELECTION_HOME = '[data-canvas-card], [data-turn-id]'
const NOTICE_TIMEOUT_MS = 4000
const ANSWER_PREVIEW_LENGTH = 70

function frameIdOf(element: Element | null): number | null {
  const frame = element?.closest(FRAME_SELECTOR) as HTMLElement | null
  if (!frame) return null
  const id = Number(frame.dataset.expansionId)
  return Number.isFinite(id) ? id : null
}

/**
 * Maps a DOM text point to an absolute offset in its enclosing markdown source.
 * Every rendered markdown text node is a leaf `[data-src]` element, so the
 * mapping is exact arithmetic — no string search.
 */
/** The outermost board term around `element`: a term inside a term counts as the outer one. */
function outermostTerm(element: Element): Element | null {
  let term = element.closest(TERM_SELECTOR)
  let outer = term?.parentElement?.closest(TERM_SELECTOR) ?? null
  while (outer) {
    term = outer
    outer = term.parentElement?.closest(TERM_SELECTOR) ?? null
  }
  return term
}

function anchorOfText(text: Text, offset: number, prefer: 'start' | 'end'): SourceAnchor | null {
  const host = text.parentElement
  if (!host) return null
  const term = outermostTerm(host)
  if (term) {
    const edge = Number(term.getAttribute(prefer === 'start' ? 'data-term-start' : 'data-term-end'))
    if (!Number.isFinite(edge)) return null
    // The term's own id is the expansion it opens, not the answer its words stand in.
    return { offset: edge, frameId: frameIdOf(term.parentElement), term: true }
  }
  if (!host.hasAttribute('data-src')) {
    // Code blocks and formulas have no per-character mapping: they count as a whole.
    const atom = host.closest(ATOM_SELECTOR)
    if (!atom) return null
    const edge = Number(atom.getAttribute(prefer === 'start' ? 'data-atom-start' : 'data-atom-end'))
    return Number.isFinite(edge) ? { offset: edge, frameId: frameIdOf(atom) } : null
  }
  const base = Number(host.getAttribute('data-src'))
  if (!Number.isFinite(base)) return null
  return { offset: base + offset, frameId: frameIdOf(host) }
}

function firstTextInside(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text
  return document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode() as Text | null
}

function lastTextInside(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  let last: Text | null = null
  let current = walker.nextNode()
  while (current) {
    last = current as Text
    current = walker.nextNode()
  }
  return last
}

function resolveAnchor(node: Node, offset: number, prefer: 'start' | 'end'): SourceAnchor | null {
  if (node.nodeType === Node.TEXT_NODE) return anchorOfText(node as Text, offset, prefer)

  const children = Array.from((node as Element).childNodes)
  if (prefer === 'start') {
    for (const child of children.slice(offset)) {
      const text = firstTextInside(child)
      const anchor = text ? anchorOfText(text, 0, prefer) : null
      if (anchor) return anchor
    }
    return null
  }
  for (const child of children.slice(0, offset).reverse()) {
    const text = lastTextInside(child)
    const anchor = text ? anchorOfText(text, text.length, prefer) : null
    if (anchor) return anchor
  }
  return null
}

function anchorsFromRange(range: Range): SourceSelection | null {
  const start = resolveAnchor(range.startContainer, range.startOffset, 'start')
  const end = resolveAnchor(range.endContainer, range.endOffset, 'end')
  if (!start || !end) return null
  if (start.frameId !== end.frameId) return null
  if (end.offset <= start.offset) return null
  return {
    start: start.offset,
    end: end.offset,
    frameId: start.frameId,
    ...(start.term || end.term ? { term: true } : {})
  }
}

function sourceFor(
  turn: Turn,
  frameId: number | null
): { source: string; siblings: Turn['expansions']; parentExpansionId?: number } | null {
  if (frameId === null) return { source: turn.content, siblings: turn.expansions }
  const parent = findExpansionInNodes(turn.expansions, frameId)
  if (!parent) return null
  return {
    source: parent.node.answer,
    siblings: parent.node.children,
    parentExpansionId: parent.node.id
  }
}

type TargetResult = { ok: true; target: ExpansionTarget } | { ok: false; reason: string }

/**
 * Resolves a DOM selection against the *current* turn state and validates it
 * with the same rules `expand()` enforces, so the menu and the commit cannot
 * disagree. Edges inside an element that cannot be split widen to cover it.
 */
function resolveTarget(
  turn: Turn,
  selection: SourceSelection,
  selectedText: string,
  nest = false
): TargetResult {
  const scope = sourceFor(turn, selection.frameId)
  if (!scope) return { ok: false, reason: 'parent-not-found' }

  const range: ExpansionRange = { start: selection.start, end: selection.end }
  const anchored = anchoredRange(scope.source, range)
  if (!anchored) return { ok: false, reason: 'not-anchored' }

  // Rendered text equals the source only inside one text node. Anywhere else the
  // target was widened or holds markers, so it is checked against its own slice.
  const comparesRendered =
    anchored.kind === 'text' && isSameRange(anchored, range) && !selection.term
  const target: ExpansionTarget = {
    start: anchored.start,
    end: anchored.end,
    selection: comparesRendered ? selectedText : scope.source.slice(anchored.start, anchored.end),
    ...(anchored.kind === 'atom' ? { atomic: true } : {}),
    ...(nest ? { nest: true } : {}),
    ...(scope.parentExpansionId !== undefined ? { parentExpansionId: scope.parentExpansionId } : {})
  }

  const refusal = validateExpansionTarget(scope.source, scope.siblings, target)
  if (refusal !== null) return { ok: false, reason: refusal }
  return { ok: true, target }
}

function refusalMessage(reason: string): string {
  switch (reason) {
    case 'selection-mismatch':
      return 'The text changed while the menu was open. Select it again.'
    case 'overlaps-expansion':
    case 'inside-expansion':
      return 'That range overlaps an existing expansion.'
    case 'cross-block':
      return 'Select text inside one paragraph, list item or heading.'
    case 'blank-selection':
    case 'empty-range':
      return 'Select some text to expand.'
    case 'out-of-bounds':
      return 'The selection is no longer available.'
    case 'parent-not-found':
    case 'turn-not-found':
      return 'That message is no longer on screen.'
    case 'not-anchored':
      return 'Select text inside one paragraph, list item or heading.'
    default:
      return 'The selection cannot be expanded.'
  }
}

async function copyText(text: string): Promise<void> {
  if (text === '') return
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    /* fall through to the selection-based fallback */
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  document.body.removeChild(area)
}

function selectAllInTurn(turnEl: HTMLElement): void {
  const content = turnEl.querySelector('.message-content')
  if (!content) return
  const range = document.createRange()
  range.selectNodeContents(content)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function isSelectable(text: Text): boolean {
  const parent = text.parentElement
  // A tooltip's text (an SVG `<title>`) is in the page too, with nowhere to be selected.
  if (!parent || parent.getClientRects().length === 0) return false
  return getComputedStyle(parent).userSelect !== 'none'
}

/**
 * The text a range really covers. Selecting a paragraph with three clicks ends the range at the
 * start of whatever comes after it, which may be another card: its edges are moved onto the first
 * and last text inside it, past labels and buttons, which no selection takes. A range whose edges already stand in text is returned as it is.
 */
function textRange(range: Range): Range {
  const inText =
    range.startContainer.nodeType === Node.TEXT_NODE &&
    range.endContainer.nodeType === Node.TEXT_NODE &&
    range.endOffset > 0
  if (inText) return range
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT)
  let first: Text | null = null
  let last: Text | null = null
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(node)) {
      if (last) break
      continue
    }
    const from = node === range.startContainer ? range.startOffset : 0
    const to = node === range.endContainer ? range.endOffset : node.length
    if (node.data.slice(from, to).trim() === '' || !isSelectable(node)) continue
    first ??= node
    last = node
  }
  if (!first || !last) return range
  const trimmed = document.createRange()
  trimmed.setStart(first, first === range.startContainer ? range.startOffset : 0)
  trimmed.setEnd(last, last === range.endContainer ? range.endOffset : last.length)
  return trimmed
}

/** The message or card the whole selection stands in, if it stands in one. */
function selectionHome(range: Range): Element | null {
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  return element?.closest(SELECTION_HOME) ?? null
}

/**
 * ←/→ with text selected move the selection's end by a letter (Ctrl: a word), with or without
 * Shift, and Shift+↑/↓ move it by a line. The selection never leaves its card and never closes up,
 * so a key held too long does not turn into switching branches. Returns whether the key was taken.
 */
function moveSelectionEnd(e: KeyboardEvent): boolean {
  if (e.altKey || e.metaKey || isEditableTarget(e.target)) return false
  const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp'
  const across = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
  if (!across && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false
  if (!across && (!e.shiftKey || e.ctrlKey)) return false
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false
  const range = textRange(selection.getRangeAt(0))
  const home = selectionHome(range)
  if (!home || !selection.anchorNode || !selection.focusNode) return false

  const order = document.createRange()
  order.setStart(selection.anchorNode, selection.anchorOffset)
  order.collapse(true)
  const backwards = order.comparePoint(selection.focusNode, selection.focusOffset) < 0
  const start = [range.startContainer, range.startOffset] as const
  const end = [range.endContainer, range.endOffset] as const
  const [anchor, focus] = backwards ? [end, start] : [start, end]
  selection.setBaseAndExtent(...anchor, ...focus)
  selection.modify(
    'extend',
    across ? (back ? 'left' : 'right') : back ? 'backward' : 'forward',
    across ? (e.ctrlKey ? 'word' : 'character') : 'line'
  )
  if (selection.isCollapsed || !home.contains(selection.focusNode)) {
    selection.setBaseAndExtent(...anchor, ...focus)
  }
  return true
}

function selectionBarPosition(range: Range): { x: number; y: number; bottom: number } | null {
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  return { x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom }
}

function readLiveSelection(
  turns: Turn[],
  canExpandTurn: (turn: Turn) => boolean,
  nest: boolean
): LiveSelection | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const selected = selection.getRangeAt(0)
  const range = textRange(selected)
  const text = range === selected ? selection.toString() : range.toString()
  if (text.trim() === '') return null

  const container = range.commonAncestorContainer
  const element =
    container.nodeType === Node.ELEMENT_NODE ? (container as Element) : container.parentElement
  const turnEl = element?.closest('[data-turn-id]') as HTMLElement | null
  if (!turnEl) return null
  const turnId = Number(turnEl.dataset.turnId)
  const turn = turns.find((item) => item.id === turnId)
  if (!turn || !canExpandTurn(turn)) return null

  const anchors = anchorsFromRange(range)
  const resolved: TargetResult = anchors
    ? resolveTarget(turn, anchors, text, nest)
    : { ok: false, reason: 'not-anchored' }
  return { turnId, range, text, anchors, resolved }
}

/** The highlight a selection would toggle, and whether it would remove one. */
function highlightOf(
  turns: Turn[],
  live: LiveSelection
): { range: ExpansionRange; parentExpansionId?: number; highlighted: boolean } | null {
  const turn = turns.find((item) => item.id === live.turnId)
  if (!turn || !live.anchors) return null
  const scope = sourceFor(turn, live.anchors.frameId)
  if (!scope) return null
  const range = { start: live.anchors.start, end: live.anchors.end }
  const highlights =
    scope.parentExpansionId === undefined
      ? turn.highlights
      : findExpansionInNodes(turn.expansions, scope.parentExpansionId)?.node.highlights
  return {
    range,
    ...(scope.parentExpansionId !== undefined
      ? { parentExpansionId: scope.parentExpansionId }
      : {}),
    highlighted: isHighlighted(highlights, range)
  }
}

/** The passage a Transform of the selection would rewrite: answers only, never the user's text. */
function transformOf(
  turns: Turn[],
  live: LiveSelection
): { target: TransformTarget; passage: string } | null {
  const turn = turns.find((item) => item.id === live.turnId)
  if (!turn || turn.role !== 'assistant' || !live.anchors) return null
  const scope = sourceFor(turn, live.anchors.frameId)
  if (!scope) return null
  const range = transformRange(scope.source, live.anchors)
  if (!range) return null
  const passage = scope.source.slice(range.start, range.end)
  if (passage.trim() === '') return null
  return {
    target: {
      turnId: turn.id,
      ...(scope.parentExpansionId !== undefined
        ? { parentExpansionId: scope.parentExpansionId }
        : {}),
      ...range
    },
    passage
  }
}

/** The passage's text as it stands now, to check a Transform still has what it was asked on. */
function passageNow(turns: Turn[], target: TransformTarget): string | null {
  const turn = turns.find((item) => item.id === target.turnId)
  const scope = turn ? sourceFor(turn, target.parentExpansionId ?? null) : null
  return scope ? scope.source.slice(target.start, target.end) : null
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * What a Transform takes with it that the user made, as words for the confirmation; '' when
 * nothing. Guidance marks go without a word: they are the model's, and no card hangs from one.
 */
function lossesText(turns: Turn[], target: TransformTarget): string {
  const { expansions, highlights } = transformLosses(turns, target)
  const parts = [
    ...(expansions > 0 ? [plural(expansions, 'expansion')] : []),
    ...(highlights > 0 ? [plural(highlights, 'highlight')] : [])
  ]
  if (parts.length === 0) return ''
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/** A passage being rewritten, and one its open field is about. */
type PassageTint = 'delta-transform' | 'delta-passage'

/**
 * Tints a passage through the CSS Custom Highlight API, as the find bar does, so React's nodes
 * and their offsets stay as they are. Returns the clean-up.
 */
function paintPassage(range: Range | null, tint: PassageTint): () => void {
  const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined
  if (!range || !registry || typeof Highlight === 'undefined') return () => {}
  let highlight = registry.get(tint)
  if (!highlight) {
    highlight = new Highlight()
    registry.set(tint, highlight)
  }
  highlight.add(range)
  return () => {
    highlight.delete(range)
  }
}

/** Addresses the range of an existing expansion, to ask about it again. */
function targetOfExpansion(turns: Turn[], id: number): PendingSelection | null {
  const location = findExpansionInTurns(turns, id)
  if (!location) return null
  const { node, parent, turn } = location
  const source = parent ? parent.answer : turn.content
  const anchored = anchoredRange(source, node)
  return {
    turnId: turn.id,
    range: null,
    selection: node.originalText,
    target: {
      start: node.start,
      end: node.end,
      selection: node.originalText,
      ...(anchored?.kind === 'atom' ? { atomic: true } : {}),
      ...(parent ? { parentExpansionId: parent.id } : {})
    }
  }
}

function answerLabel(node: Turn['expansions'][number]): string {
  const question = node.prompt?.trim()
  if (question) return question
  return isTermSelection(node.originalText) ? 'Definition' : 'Explanation'
}

function answerDetail(node: Turn['expansions'][number]): string {
  if (node.status === 'error') return node.error ?? 'Failed'
  if (node.answer === '') return 'Thinking…'
  return flattenMarkdown(node.answer).replace(/\s+/g, ' ').trim().slice(0, ANSWER_PREVIEW_LENGTH)
}

const WORD_CHAR = /[\p{L}\p{N}_'’-]/u

/** Where a point lands in the text: `caretRangeFromPoint` (Chromium, newer Firefox) or the standard API. */
function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretRangeFromPoint === 'function') {
    const range = document.caretRangeFromPoint(x, y)
    return range ? { node: range.startContainer, offset: range.startOffset } : null
  }
  const position = document.caretPositionFromPoint?.(x, y)
  return position ? { node: position.offsetNode, offset: position.offset } : null
}

/**
 * The word under a point. Chromium widens a caret with `Range.expand('word')`; where that is
 * missing (Firefox), the word is read from the caret's text node.
 */
function wordRangeAt(x: number, y: number): Range | null {
  const caret = caretAt(x, y)
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return null
  const range = document.createRange()
  range.setStart(caret.node, caret.offset)
  // Range.expand() is Chromium-only and absent from lib.dom.d.ts.
  const expandable = range as unknown as { expand?: (unit: string) => void }
  if (typeof expandable.expand === 'function') {
    try {
      expandable.expand('word')
    } catch {
      /* expand('word') can throw on an empty text node */
    }
    return range
  }
  const text = (caret.node as Text).data
  let start = caret.offset
  let end = caret.offset
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start -= 1
  while (end < text.length && WORD_CHAR.test(text[end])) end += 1
  if (start === end) return null
  range.setStart(caret.node, start)
  range.setEnd(caret.node, end)
  return range
}

export function useExpansionContextMenu(options: UseExpansionContextMenuOptions): {
  ctxMenu: ContextMenuState | null
  expandPrompt: ExpandPromptState | null
  selectionBar: ExpandSelectionBarState | null
  notice: string | null
  handleContextMenu: (e: React.MouseEvent) => void
  regenerateExpansion: (id: number) => void
  editExpansion: (id: number, at: FramePopupAt) => void
  removeExpansion: (id: number) => void
  askAnotherExpansion: (id: number, at: FramePopupAt) => void
  pickExpansionAnswer: (id: number, at: FramePopupAt) => void
  closeContextMenu: () => void
  closeExpandPrompt: () => void
  /** The card asked about left the board: a question begun waits for it, and the field closes. */
  setAsideExpansion: () => void
  /** Puts back a question waiting at a card `shown` accepts, quietly; nothing when there is none. */
  resumeExpansion: (shown: (cardId: string) => boolean) => void
  /** Whether something is typed in the field standing on the board. */
  expansionBegun: () => boolean
  dismissNotice: () => void
} {
  /** What an empty Transform field stands for, set in Settings; '' is the built-in simplify (#183). */
  const { transformDefault } = useBoardPreferences()
  const host = useUiHost()
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null)
  const [expandPrompt, setExpandPrompt] = useState<ExpandPromptState | null>(null)
  const [selectionBar, setSelectionBar] = useState<ExpandSelectionBarState | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { turns, onExpand, onUnfold, onRetryExpansion, onEditExpansion, onDismissExpansion } =
    options
  const {
    allowImages = false,
    imagesRefused,
    boardFiles,
    canExpandTurn = isAnswer,
    onHighlight,
    onTransform,
    onLinkSelection,
    defaultAnswerLength,
    standUnder,
    keepFor,
    nestExpansions = false
  } = options
  const { restored: keptExpansions, keep: keepExpansions } = useKept<readonly KeptExpansion[]>(
    keepFor === undefined ? null : `expansions:${keepFor}`
  )
  /** The question in the field on the board once something is typed in it. */
  const begunRef = useRef<KeptExpansion | null>(null)
  /** Those begun at other cards, or behind another field: at most one a card, the latest last. */
  const waitingRef = useRef<readonly KeptExpansion[]>(keptExpansions ?? [])
  const keepBegun = useCallback(
    (begun: KeptExpansion | null, waiting = waitingRef.current): void => {
      begunRef.current = begun
      waitingRef.current = waiting
      const all = begun ? [...waiting, begun] : waiting
      keepExpansions(all.length > 0 ? all : null)
    },
    [keepExpansions]
  )
  /** The question in the field, if one is begun, joins those waiting. */
  const setAsideBegun = useCallback((): void => {
    const begun = begunRef.current
    if (!begun) return
    const others = waitingRef.current.filter((item) => item.under.cardId !== begun.under.cardId)
    keepBegun(null, [...others, begun])
  }, [keepBegun])

  // Submits happen after the menu opened; read the newest turns, not the
  // closure captured when the menu rendered.
  const turnsRef = useRef(turns)
  const canExpandTurnRef = useRef(canExpandTurn)
  useEffect(() => {
    turnsRef.current = turns
    canExpandTurnRef.current = canExpandTurn
  }, [turns, canExpandTurn])

  const barRangeRef = useRef<Range | null>(null)
  /** Takes the tint off the passage the open field is about. */
  const clearPassageRef = useRef<() => void>(() => {})
  const noticeTimerRef = useRef<number | null>(null)

  /** The field takes the text's focus and its selection with it, so the passage stays tinted. */
  const tintPassage = useCallback((range: Range | null): void => {
    clearPassageRef.current()
    clearPassageRef.current = paintPassage(range, 'delta-passage')
  }, [])
  useEffect(() => () => clearPassageRef.current(), [])

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    }
  }, [])

  const showNotice = useCallback((message: string) => {
    setNotice(message)
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), NOTICE_TIMEOUT_MS)
  }, [])

  const dismissNotice = useCallback(() => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
    setNotice(null)
  }, [])

  /** Asks about `pending`; false when it cannot be asked, which the notice says. */
  const submit = useCallback(
    (
      pending: PendingSelection,
      prompt?: string,
      attachments?: ImageAttachment[],
      answerLength?: AnswerLength,
      under?: ExpandUnder
    ): boolean => {
      const refuse = (reason: string): false => {
        showNotice(refusalMessage(reason))
        return false
      }
      const turn = turnsRef.current.find((item) => item.id === pending.turnId)
      if (!turn) return refuse('turn-not-found')

      let target: ExpansionTarget | null = null
      const range = pending.range
      if (range && range.startContainer.isConnected) {
        const anchors = anchorsFromRange(range)
        // Re-validate against the live source; a detached Range falls back to
        // the snapshot, which is re-validated below.
        if (anchors) {
          const resolved = resolveTarget(turn, anchors, pending.selection, nestExpansions)
          if (!resolved.ok) return refuse(resolved.reason)
          target = resolved.target
        }
      }

      if (!target) target = pending.target
      if (!target) return refuse('selection-mismatch')

      const scope = sourceFor(turn, target.parentExpansionId ?? null)
      if (!scope || !isAnchoredRange(scope.source, target)) return refuse('not-anchored')
      const refusal = validateExpansionTarget(scope.source, scope.siblings, target)
      if (refusal !== null) return refuse(refusal)

      const outcome = onExpand(pending.turnId, target, prompt, attachments, answerLength, under)
      return outcome.ok || refuse(outcome.reason)
    },
    [onExpand, nestExpansions, showNotice]
  )

  /**
   * Opens the field on a passage, or puts back `kept`. A question begun is never dropped for it: to
   * another passage of the same card its words go along, and at another card it waits.
   */
  const openPrompt = useCallback(
    (pending: PendingSelection, at: FramePopupAt, kept?: KeptExpansion, resumed = false) => {
      setSelectionBar(null)
      tintPassage(pending.range)
      const under = kept?.under ?? standUnder?.(pending.range)
      setAsideBegun()
      const taken = kept ?? waitingRef.current.find((item) => item.under.cardId === under?.cardId)
      const { target, turnId, selection } = pending
      const begin = (typed: TypedExpansion): KeptExpansion | null =>
        target && under && (typed.prompt.trim() !== '' || typed.attachments.length > 0)
          ? { turnId, target, selection, at, under, typed }
          : null
      keepBegun(
        taken ? begin(taken.typed) : null,
        waitingRef.current.filter((item) => item !== taken)
      )
      setExpandPrompt({
        x: at.x,
        y: at.y,
        ...(pending.range ? { passage: pending.range } : {}),
        about: selection,
        allowImages,
        imagesRefused,
        ...(boardFiles ? { board: boardFiles } : {}),
        ...(defaultAnswerLength ? { initialAnswerLength: defaultAnswerLength } : {}),
        ...(under ? { under } : {}),
        ...(taken ? { typed: taken.typed } : {}),
        ...(resumed ? { resumed } : {}),
        // Only a question standing on the board is kept; one in the floating field closes anyway.
        ...(under ? { onTyped: (typed) => keepBegun(begin(typed)) } : {}),
        // Enter on the field left blank is the plain define/explain answer (T84).
        onSubmit: (prompt, attachments, answerLength) =>
          submit(pending, prompt.trim() ? prompt : undefined, attachments, answerLength, under)
      })
    },
    [
      allowImages,
      boardFiles,
      imagesRefused,
      defaultAnswerLength,
      keepBegun,
      setAsideBegun,
      standUnder,
      submit,
      tintPassage
    ]
  )

  const setAsideExpansion = useCallback((): void => {
    setAsideBegun()
    tintPassage(null)
    setExpandPrompt(null)
  }, [setAsideBegun, tintPassage])

  const resumeExpansion = useCallback(
    (shown: (cardId: string) => boolean): void => {
      const kept = waitingRef.current.findLast((item) => shown(item.under.cardId))
      if (!kept) return
      const { turnId, target, selection, at } = kept
      openPrompt({ turnId, target, selection, range: null }, at, kept, true)
    },
    [openPrompt]
  )
  const expansionBegun = useCallback((): boolean => begunRef.current !== null, [])

  /** Confirms what goes with the passage, then rewrites it while its text stays tinted. */
  const runTransform = useCallback(
    async (
      target: TransformTarget,
      passage: string,
      instruction: string,
      range: Range | null
    ): Promise<void> => {
      if (!onTransform) return
      const losses = lossesText(turnsRef.current, target)
      if (losses !== '') {
        const confirmed = await confirmAction({
          message: 'Transform this passage?',
          detail: `${losses[0].toUpperCase()}${losses.slice(1)} inside it will be removed. Ctrl+Z brings the passage back with them.`,
          confirmLabel: 'Transform'
        })
        if (!confirmed) return
      }
      if (passageNow(turnsRef.current, target) !== passage) {
        showNotice('The answer changed. Select the passage again.')
        return
      }
      const clear = paintPassage(
        range?.startContainer.isConnected ? range : null,
        'delta-transform'
      )
      try {
        const outcome = await onTransform(target, passage, instruction)
        if (!outcome.ok) showNotice(outcome.reason)
        else if (outcome.notice) showNotice(outcome.notice)
      } finally {
        clear()
      }
    },
    [onTransform, showNotice]
  )

  const openTransform = useCallback(
    (
      transform: { target: TransformTarget; passage: string },
      range: Range | null,
      at: FramePopupAt
    ) => {
      setSelectionBar(null)
      const kept = range ? range.cloneRange() : null
      tintPassage(kept)
      setAsideBegun()
      setExpandPrompt({
        x: at.x,
        y: at.y,
        ...(kept ? { passage: kept } : {}),
        mode: 'transform',
        onSubmit: (instruction) =>
          void runTransform(
            transform.target,
            transform.passage,
            instruction.trim() || transformDefault,
            kept
          )
      })
    },
    [runTransform, setAsideBegun, tintPassage, transformDefault]
  )

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (isEditableTarget(e.target)) return
      e.preventDefault()
      setSelectionBar(null)

      const turnEl = e.currentTarget as HTMLElement
      const turnId = Number(turnEl.dataset.turnId)
      const turn = Number.isFinite(turnId) ? turns.find((item) => item.id === turnId) : undefined
      if (!turn) return

      const at = { x: e.clientX, y: e.clientY }
      const openExpandMenu = (
        pending: PendingSelection,
        target: ExpansionTarget | null,
        hint: string | undefined,
        copied: string
      ): void => {
        setCtxMenu({
          ...at,
          canExpand: target !== null,
          hint,
          onExpand: () => {
            if (target) openPrompt(pending, at)
          },
          onCopy: () => void copyText(copied),
          onSelectAll: () => selectAllInTurn(turnEl)
        })
      }

      const selection = window.getSelection()
      let selectedText = selection?.toString() ?? ''

      if (selectedText.trim() !== '' && selection && selection.rangeCount > 0) {
        // Drop a stale selection left over from a previous interaction.
        if (!selection.getRangeAt(0).intersectsNode(e.target as Node)) {
          selection.removeAllRanges()
          selectedText = ''
        }
      }

      // Questions get Copy / Select All only: they are not text to explore.
      if (!canExpandTurn(turn)) {
        setCtxMenu({
          ...at,
          canExpand: false,
          onExpand: () => {},
          onCopy: () => void copyText(selectedText),
          onSelectAll: () => selectAllInTurn(turnEl)
        })
        return
      }

      // A folded pill holds no anchored text; it stands for its expansion's range,
      // so the menu asks about that range again.
      const pill = (e.target as Element).closest?.(PILL_SELECTOR) as HTMLElement | null
      const pillId = pill ? Number(pill.dataset.expansionId) : NaN
      const pillPending = Number.isFinite(pillId) ? targetOfExpansion(turns, pillId) : null
      if (pillPending) {
        openExpandMenu(
          pillPending,
          pillPending.target,
          undefined,
          flattenMarkdown(pillPending.selection)
        )
        return
      }

      if (selectedText.trim() !== '' && selection && selection.rangeCount > 0) {
        const selected = selection.getRangeAt(0)
        const range = textRange(selected)
        if (range !== selected) selectedText = range.toString()
        const anchors = anchorsFromRange(range)
        const resolved = anchors ? resolveTarget(turn, anchors, selectedText, nestExpansions) : null
        const target = resolved?.ok ? resolved.target : null
        const hint = target
          ? undefined
          : refusalMessage(resolved && !resolved.ok ? resolved.reason : 'not-anchored')
        openExpandMenu(
          { turnId, range: range.cloneRange(), selection: selectedText, target },
          target,
          hint,
          selectedText
        )
        return
      }

      // Single-word right-click: the word under the pointer, as if it were selected.
      const wordRange = wordRangeAt(e.clientX, e.clientY)
      if (wordRange && turnEl.contains(wordRange.startContainer)) {
        const wordText = wordRange.toString()
        if (wordText.trim() !== '') {
          const anchors = anchorsFromRange(wordRange)
          const resolved = anchors ? resolveTarget(turn, anchors, wordText, nestExpansions) : null
          const target = resolved?.ok ? resolved.target : null
          const hint = target
            ? undefined
            : refusalMessage(resolved && !resolved.ok ? resolved.reason : 'not-anchored')

          // Select the word so the menu's Copy/Expand act on what was clicked.
          selection?.removeAllRanges()
          selection?.addRange(wordRange.cloneRange())

          openExpandMenu(
            { turnId, range: wordRange.cloneRange(), selection: wordText, target },
            target,
            hint,
            wordText
          )
          return
        }
      }

      // A formula's glyphs yield no word under the caret, but the formula is a target.
      const atom = (e.target as Element).closest?.(ATOM_SELECTOR)
      if (atom) {
        const atomRange = document.createRange()
        atomRange.selectNodeContents(atom)
        const anchors = anchorsFromRange(atomRange)
        const resolved = anchors ? resolveTarget(turn, anchors, '', nestExpansions) : null
        if (resolved?.ok) {
          openExpandMenu(
            {
              turnId,
              range: atomRange,
              selection: resolved.target.selection ?? '',
              target: resolved.target
            },
            resolved.target,
            undefined,
            resolved.target.selection ?? ''
          )
          return
        }
      }

      // Nothing targeted, but Copy / Select All must still be reachable.
      setCtxMenu({
        ...at,
        canExpand: false,
        onExpand: () => {},
        onCopy: () => void copyText(selectedText),
        onSelectAll: () => selectAllInTurn(turnEl)
      })
    },
    [canExpandTurn, nestExpansions, turns, openPrompt]
  )

  /* ---- Selection bar and shortcuts ---- */

  const pendingFromLive = useCallback((live: LiveSelection): PendingSelection => {
    return {
      turnId: live.turnId,
      range: live.range.cloneRange(),
      selection: live.text,
      target: live.resolved.ok ? live.resolved.target : null
    }
  }, [])

  const closeSelection = useCallback(() => {
    window.getSelection()?.removeAllRanges()
    barRangeRef.current = null
    setSelectionBar(null)
  }, [])

  const refreshSelectionBar = useCallback(() => {
    const live = readLiveSelection(turnsRef.current, canExpandTurnRef.current, nestExpansions)
    const highlight = live && onHighlight ? highlightOf(turnsRef.current, live) : null
    const transform = live && onTransform ? transformOf(turnsRef.current, live) : null
    const linkable = live !== null && live.anchors !== null && onLinkSelection !== undefined
    // A selection across blocks cannot be expanded but can still be transformed, highlighted or linked.
    const useful =
      live !== null && (live.resolved.ok || highlight !== null || transform !== null || linkable)
    const position = live && useful ? selectionBarPosition(live.range) : null
    if (!live || !position) {
      barRangeRef.current = null
      setSelectionBar(null)
      return
    }
    const pending = pendingFromLive(live)
    barRangeRef.current = live.range
    /** Under the passage where it stands now, which may be elsewhere since the bar appeared. */
    const below = (): FramePopupAt => {
      const now = selectionBarPosition(live.range) ?? position
      return { x: now.x, y: now.bottom + 6 }
    }
    const { turnId, text } = live
    const frameId = live.anchors?.frameId ?? null
    setSelectionBar({
      ...position,
      ...(live.resolved.ok
        ? {
            onExpand: () => openPrompt(pending, below())
          }
        : {}),
      ...(transform
        ? {
            onTransform: () => openTransform(transform, live.range, below())
          }
        : {}),
      ...(highlight && onHighlight
        ? {
            highlighted: highlight.highlighted,
            onHighlight: () => {
              onHighlight(turnId, highlight.range, highlight.parentExpansionId)
              closeSelection()
            }
          }
        : {}),
      ...(linkable
        ? {
            onLink: () => {
              onLinkSelection({
                turnId,
                ...(frameId !== null ? { parentExpansionId: frameId } : {}),
                text,
                ...below()
              })
              closeSelection()
            }
          }
        : {})
    })
  }, [
    nestExpansions,
    pendingFromLive,
    openPrompt,
    openTransform,
    onHighlight,
    onTransform,
    onLinkSelection,
    closeSelection
  ])

  useEffect(() => {
    const isOverlay = (target: EventTarget | null): boolean =>
      target instanceof Element && target.closest(OVERLAY_SELECTOR) !== null

    const handleMouseUp = (e: MouseEvent): void => {
      if (e.button !== 0 || isOverlay(e.target)) return
      // The selection settles only after this event finishes.
      window.setTimeout(refreshSelectionBar, 0)
    }

    const handleKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Shift' || e.shiftKey) refreshSelectionBar()
    }

    const handleSelectionChange = (): void => {
      if (window.getSelection()?.isCollapsed ?? true) setSelectionBar(null)
    }

    /** Ctrl/Cmd+E opens the expand field on the selection (T84). Returns whether it acted. */
    const runShortcut = (): boolean => {
      const live = readLiveSelection(turnsRef.current, canExpandTurnRef.current, nestExpansions)
      if (!live) return false
      if (!live.resolved.ok) {
        showNotice(refusalMessage(live.resolved.reason))
        return true
      }
      const position = selectionBarPosition(live.range)
      openPrompt(pendingFromLive(live), { x: position?.x ?? 8, y: (position?.bottom ?? 8) + 6 })
      return true
    }

    /** Ctrl/Cmd+T opens the Transform field on the selection (T90). Returns whether it acted. */
    const runTransformShortcut = (): boolean => {
      if (!onTransform) return false
      const live = readLiveSelection(turnsRef.current, canExpandTurnRef.current, nestExpansions)
      if (!live) return false
      const transform = transformOf(turnsRef.current, live)
      if (!transform) {
        showNotice('Only the text of an answer can be transformed.')
        return true
      }
      const position = selectionBarPosition(live.range)
      openTransform(transform, live.range, {
        x: position?.x ?? 8,
        y: (position?.bottom ?? 8) + 6
      })
      return true
    }

    /** Ctrl/Cmd+H highlights the selection, or removes its highlight (T122). Returns whether it acted. */
    const runHighlightShortcut = (): boolean => {
      if (!onHighlight) return false
      const live = readLiveSelection(turnsRef.current, canExpandTurnRef.current, nestExpansions)
      if (!live) return false
      const highlight = highlightOf(turnsRef.current, live)
      if (!highlight) return false
      onHighlight(live.turnId, highlight.range, highlight.parentExpansionId)
      closeSelection()
      return true
    }

    /** Ctrl/Cmd+L links the selection to another card, where the view has cards. */
    const runLinkShortcut = (): boolean => {
      if (!onLinkSelection) return false
      const live = readLiveSelection(turnsRef.current, canExpandTurnRef.current, nestExpansions)
      if (!live?.anchors) return false
      const position = selectionBarPosition(live.range)
      const { frameId } = live.anchors
      onLinkSelection({
        turnId: live.turnId,
        ...(frameId !== null ? { parentExpansionId: frameId } : {}),
        text: live.text,
        x: position?.x ?? 8,
        y: (position?.bottom ?? 8) + 6
      })
      closeSelection()
      return true
    }

    /** Before the board's own keys: with text selected, the arrows are the selection's. */
    const handleSelectionKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || !moveSelectionEnd(e)) return
      e.preventDefault()
      e.stopPropagation()
      refreshSelectionBar()
    }

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'e' && runShortcut()) e.preventDefault()
      else if (key === 't' && runTransformShortcut()) e.preventDefault()
      else if (key === 'h' && runHighlightShortcut()) e.preventDefault()
      else if (key === 'l' && runLinkShortcut()) e.preventDefault()
    }

    // Where the app takes the key itself (the extension's commands), it reports it instead.
    const stopShortcuts = host.onExpandShortcut?.(() => void runShortcut())

    document.addEventListener('mouseup', handleMouseUp)
    document.addEventListener('keyup', handleKeyUp)
    document.addEventListener('selectionchange', handleSelectionChange)
    window.addEventListener('keydown', handleSelectionKey, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('keyup', handleKeyUp)
      document.removeEventListener('selectionchange', handleSelectionChange)
      window.removeEventListener('keydown', handleSelectionKey, true)
      window.removeEventListener('keydown', handleKeyDown)
      stopShortcuts?.()
    }
  }, [
    host,
    nestExpansions,
    refreshSelectionBar,
    pendingFromLive,
    openPrompt,
    openTransform,
    onTransform,
    onHighlight,
    onLinkSelection,
    closeSelection,
    showNotice
  ])

  // The bar stays on its passage however that moves: the chat scrolls, but the canvas moves its
  // plane, which sends no scroll event, and text above may still be growing.
  const barShown = selectionBar !== null
  useEffect(() => {
    if (!barShown) return
    let frame = 0
    const follow = (): void => {
      const range = barRangeRef.current
      const now = range ? selectionBarPosition(range) : null
      setSelectionBar((prev) => {
        if (!prev || !now) return null
        const still = prev.x === now.x && prev.y === now.y && prev.bottom === now.bottom
        return still ? prev : { ...prev, ...now }
      })
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [barShown])

  /* ---- Frame actions ---- */

  const confirmDroppingNested = useCallback(
    async (
      id: number,
      action: string,
      confirmLabel: string,
      detail = 'The expansions inside this answer will be removed.'
    ): Promise<boolean> => {
      const before = findExpansionInTurns(turnsRef.current, id)
      if (!before || before.node.children.length === 0) return true
      const confirmed = await confirmAction({ message: `${action}?`, detail, confirmLabel })
      // Another conversation may have opened meanwhile, and expansion ids repeat across them.
      const after = findExpansionInTurns(turnsRef.current, id)
      return (
        confirmed &&
        after !== null &&
        after.turn.id === before.turn.id &&
        after.node.start === before.node.start &&
        after.node.end === before.node.end &&
        after.node.originalText === before.node.originalText
      )
    },
    []
  )

  const regenerateExpansion = useCallback(
    (id: number) => {
      void confirmDroppingNested(id, 'Regenerate this answer', 'Regenerate').then((ok) => {
        if (ok) onRetryExpansion?.(id)
      })
    },
    [confirmDroppingNested, onRetryExpansion]
  )

  const editExpansion = useCallback(
    (id: number, at: FramePopupAt) => {
      const node = findExpansionInTurns(turnsRef.current, id)?.node
      if (!node) return
      setSelectionBar(null)
      tintPassage(null)
      setAsideBegun()
      setExpandPrompt({
        x: at.x,
        y: at.y,
        initialPrompt: node.prompt ?? '',
        onSubmit: (prompt) => {
          void confirmDroppingNested(id, 'Replace this answer', 'Replace').then((ok) => {
            if (ok) onEditExpansion?.(id, prompt)
          })
        }
      })
    },
    [confirmDroppingNested, onEditExpansion, setAsideBegun, tintPassage]
  )

  const removeExpansion = useCallback(
    (id: number) => {
      void confirmDroppingNested(
        id,
        'Remove this answer',
        'Remove',
        // As on the canvas: the app's removal is an undo step there and here.
        'The expansions inside this answer will be removed too. Ctrl+Z brings them back while this conversation stays open.'
      ).then((ok) => {
        if (ok) onDismissExpansion?.(id)
      })
    },
    [confirmDroppingNested, onDismissExpansion]
  )

  const askAnotherExpansion = useCallback(
    (id: number, at: FramePopupAt) => {
      const pending = targetOfExpansion(turnsRef.current, id)
      if (pending) openPrompt(pending, at)
    },
    [openPrompt]
  )

  const pickExpansionAnswer = useCallback(
    (id: number, at: FramePopupAt) => {
      const location = findExpansionInTurns(turnsRef.current, id)
      if (!location) return
      const items: ContextMenuItem[] = location.siblings
        .filter((node) => isSameRange(node, location.node))
        .map((node) => ({
          label: answerLabel(node),
          detail: answerDetail(node),
          onSelect: () => onUnfold(node.id)
        }))
      items.push({ label: 'Ask another…', onSelect: () => askAnotherExpansion(id, at) })
      setCtxMenu({ ...at, items })
    },
    [askAnotherExpansion, onUnfold]
  )

  const closeContextMenu = useCallback(() => {
    setCtxMenu(null)
  }, [])

  const closeExpandPrompt = useCallback(() => {
    tintPassage(null)
    setExpandPrompt(null)
    keepBegun(null)
  }, [keepBegun, tintPassage])

  return {
    ctxMenu,
    expandPrompt,
    selectionBar,
    notice,
    handleContextMenu,
    regenerateExpansion,
    editExpansion,
    removeExpansion,
    askAnotherExpansion,
    pickExpansionAnswer,
    closeContextMenu,
    closeExpandPrompt,
    setAsideExpansion,
    resumeExpansion,
    expansionBegun,
    dismissNotice
  }
}
