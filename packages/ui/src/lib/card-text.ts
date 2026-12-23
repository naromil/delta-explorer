import type { CardText } from '@delta/core/card-words'
import { DEFAULT_CARD_TEXT } from '@delta/core/card-words'

/** Ordinary English with spaces, so the average matches what an answer's lines hold. */
const SAMPLE =
  'When a conversation grows past the limit, the oldest messages are usually dropped first, ' +
  'which is why a long chat can appear to forget what was said at the beginning of it.'

const measured = new Map<string, number>()

/**
 * The text cards are set in now: the size chosen in Settings (`--card-text`, `--card-line`) in the
 * font this platform really uses, measured once for each.
 */
export function cardText(): CardText {
  const root = getComputedStyle(document.documentElement)
  const size = root.getPropertyValue('--card-text').trim() || '14px'
  const lineHeight =
    parseFloat(root.getPropertyValue('--card-line')) || DEFAULT_CARD_TEXT.lineHeight
  const font = `${size} ${getComputedStyle(document.body).fontFamily}`
  let charWidth = measured.get(font)
  if (charWidth === undefined) {
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return { ...DEFAULT_CARD_TEXT, lineHeight }
    context.font = font
    charWidth = context.measureText(SAMPLE).width / SAMPLE.length
    measured.set(font, charWidth)
  }
  return { charWidth, lineHeight }
}
