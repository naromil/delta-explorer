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

function pick(style: CSSStyleDeclaration): { flex: string; height: string; overflowY: string } {
  return { flex: style.flex, height: style.height, overflowY: style.overflowY }
}

/**
 * Measures the height at which a card's body will not scroll, at a given width, in world
 * pixels; null when the card shows no answer to measure. Squeezed to nothing, a body's scroll
 * height is what the browser itself will compare against its room: margins escaping the text
 * and formulas taller than their line count, which no box around the text includes. It is
 * rounded, so the extra pixel covers the fraction it loses. The card is put back as it was
 * before anything paints, so its size still eases to the one chosen.
 */
export function cardHeightAt(
  surface: HTMLElement,
  id: string
): ((width: number) => number | null) | null {
  const item = surface.querySelector<HTMLElement>(`[data-canvas-card="${id}"]`)
  const card = item?.querySelector<HTMLElement>('.canvas-card-surface')
  const body = card?.querySelector<HTMLElement>('.canvas-card-body')
  if (!item || !card || !body || !body.querySelector('.message-content')) return null
  return (width) => {
    const saved = {
      width: item.style.width,
      textWidth: item.style.getPropertyValue('--card-width'),
      transition: item.style.transition,
      ...pick(body.style)
    }
    // A card eases its size, which would leave the trial width unapplied when it is read.
    item.style.transition = 'none'
    item.style.width = `${width}px`
    item.style.setProperty('--card-width', `${width}px`)
    // The caption may wrap differently at this width.
    const chrome = card.offsetHeight - body.offsetHeight
    body.style.flex = 'none'
    body.style.height = '0'
    body.style.overflowY = 'hidden'
    const horizontalScrollbar = body.offsetHeight - body.clientHeight
    const needed = chrome + horizontalScrollbar + body.scrollHeight + 1
    item.style.width = saved.width
    item.style.setProperty('--card-width', saved.textWidth)
    body.style.flex = saved.flex
    body.style.height = saved.height
    body.style.overflowY = saved.overflowY
    // Laid out at its own width again before easing returns, so nothing eases from the trial.
    void item.offsetWidth
    item.style.transition = saved.transition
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
      ? `${others} will be deleted too. Ctrl+Z brings them back while this canvas stays open.`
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
