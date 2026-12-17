import { longestLine } from '@delta/core/canvas'
import type { SquareEdges } from '@delta/core/linear-canvas'

/** DOM and wording helpers for the canvas board; nothing here holds state. */

export function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

/** Keys on these belong to them: Enter presses a button, arrows move a caret or scroll text. */
export function ownsKeys(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'button, a, select, [role="button"], [data-canvas-card], [data-canvas-draft]'
    ) !== null
  )
}

export function canScrollBy(element: Element, dx: number, dy: number): boolean {
  const { scrollTop, scrollHeight, clientHeight, scrollLeft, scrollWidth, clientWidth } = element
  if (dy < 0 && scrollTop > 0) return true
  if (dy > 0 && scrollTop + clientHeight < scrollHeight - 1) return true
  if (dx < 0 && scrollLeft > 0) return true
  return dx > 0 && scrollLeft + clientWidth < scrollWidth - 1
}

/** Chromium leaves Shift+wheel vertical here, and it is a plain mouse's only way sideways. */
export function wheelPanDelta(e: WheelEvent): { deltaX: number; deltaY: number } {
  if (e.shiftKey && e.deltaX === 0) return { deltaX: e.deltaY, deltaY: 0 }
  return { deltaX: e.deltaX, deltaY: e.deltaY }
}

/** A claimed press takes no focus by itself, so whatever held it would otherwise keep it. */
export function releaseFocus(pressed: Element): void {
  const active = document.activeElement
  if (active instanceof HTMLElement && !active.contains(pressed)) active.blur()
}

/** Sets inline styles on an element, and hands back what puts the old ones back. */
function withStyles(el: HTMLElement, styles: Record<string, string>): () => void {
  const saved = Object.keys(styles).map((name) => [name, el.style.getPropertyValue(name)] as const)
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value)
  return () => {
    for (const [name, value] of saved) el.style.setProperty(name, value)
  }
}

/**
 * Measures the height at which a card's body will not scroll, at a given width, in world
 * pixels; null when the card shows no answer to measure. Squeezed to nothing, a body's scroll
 * height is what the browser itself will compare against its room: margins escaping the text
 * and formulas taller than their line count, which no box around the text includes. It is
 * rounded, so the extra pixel covers the fraction it loses.
 *
 * The trial size goes on the surface inside the card, never on the card: a card is measured as it
 * opens from a title, and touching its own size or `transition` then would end its ease before
 * the first frame. Everything is put back before anything paints.
 */
export function cardHeightAt(
  surface: HTMLElement,
  id: string
): ((width: number) => number | null) | null {
  const card = surface.querySelector<HTMLElement>(`[data-canvas-card="${id}"] .canvas-card-surface`)
  const body = card?.querySelector<HTMLElement>('.canvas-card-body')
  if (!card || !body || !body.querySelector('.message-content')) return null
  return (width) => {
    // The caption may wrap differently at this width, so all around the body is measured with it.
    const restoreCard = withStyles(card, {
      width: `${width}px`,
      height: 'auto',
      '--card-width': `${width}px`
    })
    const restoreBody = withStyles(body, { flex: 'none', height: '0', 'overflow-y': 'hidden' })
    const horizontalScrollbar = body.offsetHeight - body.clientHeight
    const chrome = card.offsetHeight - body.offsetHeight
    const needed = chrome + horizontalScrollbar + body.scrollHeight + 1
    restoreBody()
    restoreCard()
    return needed
  }
}

/**
 * The middle of a term on screen. A wrapped term's bounding box can be mostly empty space,
 * so this is the middle of its longest line, which always has text under it.
 */
export function termPoint(term: Element): { x: number; y: number } {
  const box = longestLine([...term.getClientRects()]) ?? term.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

/** Scrolls a card body so `el` sits in its middle, without moving anything around it. */
export function scrollIntoBody(el: Element, scale: number): void {
  const body = el.closest<HTMLElement>('.canvas-card-body')
  if (!body) return
  const offset =
    (el.getBoundingClientRect().top - body.getBoundingClientRect().top) / scale + body.scrollTop
  body.scrollTop = offset - body.clientHeight / 2
}

export function dependentsPhrase(count: number): string {
  return count === 1 ? 'the card that depends on it' : `the ${count} cards that depend on it`
}

/**
 * What the canvas asks before an action takes other cards along: one question, saying how many
 * go and whether Ctrl+Z brings them back, since they may be far off screen.
 */
export function cascadeConfirmation(
  question: string,
  dependents: number,
  undoable: boolean
): { message: string; detail: string } {
  const others = dependents === 1 ? '1 other card' : `${dependents} other cards`
  return {
    message: question,
    detail: undoable
      ? `${others} will be deleted too. Ctrl+Z brings them back while this stays open.`
      : `${others} will be permanently deleted. This cannot be undone.`
  }
}

export function deletedNotice(count: number): string {
  return count === 1 ? 'Deleted.' : `Deleted ${count} items.`
}

/** How much of the board's ground covers a card, by how many layers down it is. */
const LAYER_VEILS = [0, 0.58, 0.76, 0.86]

/**
 * "The layers below are dimmed level by level" (T94): a veil over the card rather than a fade of
 * it, since layers overlap and a see-through card would show the text of the one under it.
 */
/** The classes of a card joined to the one above or below it: its corners there are square. */
export function joinClasses(square: SquareEdges | undefined): string {
  return `${square?.top ? ' is-square-top' : ''}${square?.bottom ? ' is-square-bottom' : ''}`
}

export function layerStyle(behind: number): Record<string, number> {
  if (behind <= 0) return {}
  return { '--layer-veil': LAYER_VEILS[Math.min(behind, LAYER_VEILS.length - 1)] }
}
