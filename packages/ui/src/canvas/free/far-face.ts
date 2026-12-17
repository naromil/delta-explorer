/**
 * A card's face far out (T80, *Critique on Sensecape*): zooming out, the answer fades into a
 * face that covers the card, the answer's title when it has one (T83, which replaced T80's
 * summary), else its question. The fade runs over a band of zooms centred on `FAR_ZOOM` instead of
 * switching there ("now it is very raw and rigid").
 */
import type { CanvasCard, CanvasViewport } from '@delta/core/canvas'
import { FAR_ZOOM } from '@delta/core/canvas'
import type { CanvasCardContent } from '../card-content'

/** The zooms where the face starts to show and where it has replaced the answer. */
export const FAR_FADE_BAND = { from: FAR_ZOOM + 0.1, to: FAR_ZOOM - 0.1 } as const

/**
 * Steps the fade takes across the band: the plane repaints frame by frame, but every new value
 * restyles each card, so it changes only this often.
 */
const FADE_STEPS = 20

/** How far `zoom` has faded the face in: 0 above the band, 1 below it, in `FADE_STEPS` steps. */
export function farFade(zoom: number): number {
  const { from, to } = FAR_FADE_BAND
  const t = Math.min(1, Math.max(0, (from - zoom) / (from - to)))
  return Math.round(t * FADE_STEPS) / FADE_STEPS
}

/** Where the plane's surface says how far its cards have faded (`data-lod`, `--canvas-far`). */
export function paintFarFade(surface: HTMLElement, fade: number): void {
  surface.style.setProperty('--canvas-far', String(fade))
  if (fade <= 0) surface.removeAttribute('data-lod')
  else surface.setAttribute('data-lod', fade >= 1 ? 'far' : 'fade')
}

/** Title text sizes, in plane pixels: small enough for a narrow card, at most a headline. */
export const TITLE_FONT = { min: 10, max: 32 } as const
/** Line height and padding of the face, in ems (`.canvas-card-lod.is-title`). */
const TITLE_LINE = 1.3
const TITLE_PAD = 0.6
/** An average character's width in ems, and the share of each line words fill when wrapping. */
const CHAR_WIDTH = 0.5
const LINE_FILL = 0.8

/**
 * The font size, in plane pixels, at which `title` about fills a `w` × `h` card, so the whole
 * title shows ("fit the text to the card") rather than the six lines a question gets. CSS
 * keeps it legible on screen, clamping the lines that then fit.
 */
export function titleFontSize(w: number, h: number, title: string): number {
  const chars = Math.max(1, title.length)
  let size: number = TITLE_FONT.max
  // The padding is in ems, so the room depends on the size: a few rounds settle it.
  for (let round = 0; round < 4; round++) {
    const width = Math.max(1, w - 2 * TITLE_PAD * size)
    const height = Math.max(1, h - 2 * TITLE_PAD * size)
    size = Math.sqrt((width * height * LINE_FILL) / (chars * CHAR_WIDTH * TITLE_LINE))
    size = Math.min(TITLE_FONT.max, Math.max(TITLE_FONT.min, size))
  }
  return Math.floor(size * 10) / 10
}

/**
 * The cards to name now (#157): with faces showing (`farFade` above 0), every open message or
 * expansion card on screen whose finished answer has no title yet. Off screen, collapsed,
 * streaming, failed or blank cards wait; so does everything while the canvas is zoomed in.
 */
export function cardsToTitle(
  cards: readonly CanvasCard[],
  viewport: CanvasViewport,
  screen: { width: number; height: number },
  content: (card: CanvasCard) => Pick<CanvasCardContent, 'answer' | 'status' | 'title'>
): string[] {
  if (farFade(viewport.zoom) <= 0 || screen.width <= 0 || screen.height <= 0) return []
  const left = -viewport.x / viewport.zoom
  const top = -viewport.y / viewport.zoom
  const right = left + screen.width / viewport.zoom
  const bottom = top + screen.height / viewport.zoom
  return cards
    .filter((card) => {
      if (card.kind !== 'message' && card.kind !== 'expansion') return false
      if (card.collapsedFrom !== undefined) return false
      const { x, y, w, h } = card.rect
      if (x >= right || x + w <= left || y >= bottom || y + h <= top) return false
      const face = content(card)
      return face.status === 'done' && !face.title && face.answer.trim() !== ''
    })
    .map((card) => card.id)
}
