/**
 * A card's face far out (T80, *Critique on Sensecape*): zooming out, the answer fades into a
 * face that covers the card, the answer's 40–80-word summary when the guidance pass gave one,
 * else its question. The fade runs over a band of zooms centred on `FAR_ZOOM` instead of
 * switching there ("now it is very raw and rigid").
 */
import type { CanvasCard, CanvasViewport } from '@delta/core/canvas'
import { FAR_ZOOM } from '@delta/core/canvas'
import type { CanvasCardContent } from './card-content'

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

/** Summary text sizes, in plane pixels: small enough for a narrow card, never a headline. */
export const SUMMARY_FONT = { min: 10, max: 32 } as const
/** Line height and padding of the face, in ems (`.canvas-card-lod.is-summary`). */
const SUMMARY_LINE = 1.3
const SUMMARY_PAD = 0.6
/** An average character's width in ems, and the share of each line words fill when wrapping. */
const CHAR_WIDTH = 0.5
const LINE_FILL = 0.8

/**
 * The font size, in plane pixels, at which `summary` about fills a `w` × `h` card, so the whole
 * summary shows ("fit the text to the card") rather than the six lines a question gets. CSS
 * keeps it legible on screen, clamping the lines that then fit.
 */
export function summaryFontSize(w: number, h: number, summary: string): number {
  const chars = Math.max(1, summary.length)
  let size: number = SUMMARY_FONT.max
  // The padding is in ems, so the room depends on the size: a few rounds settle it.
  for (let round = 0; round < 4; round++) {
    const width = Math.max(1, w - 2 * SUMMARY_PAD * size)
    const height = Math.max(1, h - 2 * SUMMARY_PAD * size)
    size = Math.sqrt((width * height * LINE_FILL) / (chars * CHAR_WIDTH * SUMMARY_LINE))
    size = Math.min(SUMMARY_FONT.max, Math.max(SUMMARY_FONT.min, size))
  }
  return Math.floor(size * 10) / 10
}

/**
 * The cards to sum up now (#157): with faces showing (`farFade` above 0), every open message or
 * expansion card on screen whose finished answer has no summary yet. Off screen, collapsed,
 * streaming, failed or blank cards wait; so does everything while the canvas is zoomed in.
 */
export function cardsToSummarize(
  cards: readonly CanvasCard[],
  viewport: CanvasViewport,
  screen: { width: number; height: number },
  content: (card: CanvasCard) => Pick<CanvasCardContent, 'answer' | 'status' | 'summary'>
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
      return face.status === 'done' && !face.summary && face.answer.trim() !== ''
    })
    .map((card) => card.id)
}
