import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CanvasCard, CanvasMessageCard } from '@delta/core/canvas'
import { FAR_ZOOM } from '@delta/core/canvas'
import type { CanvasCardActions } from '../src/canvas/CanvasCardView'
import CanvasCardView from '../src/canvas/CanvasCardView'
import {
  FAR_FADE_BAND,
  SUMMARY_FONT,
  cardsToSummarize,
  farFade,
  summaryFontSize
} from '../src/canvas/far-face'

describe('the far face fade (T80)', () => {
  it('runs over a band centred on FAR_ZOOM instead of switching there', () => {
    expect((FAR_FADE_BAND.from + FAR_FADE_BAND.to) / 2).toBeCloseTo(FAR_ZOOM)
    expect(farFade(1)).toBe(0)
    expect(farFade(FAR_FADE_BAND.from)).toBe(0)
    expect(farFade(FAR_ZOOM)).toBe(0.5)
    expect(farFade(FAR_FADE_BAND.to)).toBe(1)
    expect(farFade(0.1)).toBe(1)
  })

  it('grows step by step as the plane zooms out, so most frames restyle nothing', () => {
    const fades = Array.from({ length: 101 }, (_, i) => farFade(0.7 - i * 0.004))
    for (let i = 1; i < fades.length; i++) expect(fades[i]).toBeGreaterThanOrEqual(fades[i - 1])
    expect(new Set(fades).size).toBeLessThanOrEqual(21)
  })
})

describe('the summary size (T80)', () => {
  const summary = 'word '.repeat(70).trim()

  it('fills a bigger card with bigger text, within its bounds', () => {
    const small = summaryFontSize(300, 200, summary)
    const big = summaryFontSize(700, 500, summary)
    expect(big).toBeGreaterThan(small)
    expect(summaryFontSize(60, 40, summary)).toBe(SUMMARY_FONT.min)
    expect(summaryFontSize(3000, 3000, 'Short.')).toBe(SUMMARY_FONT.max)
  })

  it('leaves the summary room in the card at that size', () => {
    const [w, h] = [480, 320]
    const size = summaryFontSize(w, h, summary)
    const pad = 0.6 * size
    const perLine = Math.floor((w - 2 * pad) / (0.5 * size))
    const lines = Math.floor((h - 2 * pad) / (1.3 * size))
    expect(perLine * lines).toBeGreaterThanOrEqual(summary.length)
  })
})

describe('a card face', () => {
  // Only the face is read here, so no action is ever called.
  const actions = {} as CanvasCardActions
  const card: CanvasMessageCard = {
    kind: 'message',
    id: 'c1',
    rect: { x: 0, y: 0, w: 600, h: 400 },
    userTurnId: 1,
    turnId: 2
  }

  function face(extra: Partial<{ summary: string; status: 'done' | 'streaming' }>): string {
    const html = renderToStaticMarkup(
      createElement(CanvasCardView, {
        ...actions,
        card,
        rect: card.rect,
        caption: 'What is entropy?',
        answer: 'An answer.',
        expansions: [],
        status: 'done',
        dragging: false,
        handleRight: false,
        handleBottom: false,
        stackLevel: 1,
        resizeCorner: 'bottom-right',
        pulsing: false,
        dimmed: false,
        selected: false,
        onPath: false,
        continued: false,
        pulseTermId: null,
        ...extra
      })
    )
    return /<div class="canvas-card-lod[^>]*>[^<]*<\/div>/.exec(html)?.[0] ?? ''
  }

  it('is the summary, sized to the card, once the answer has one', () => {
    const html = face({ summary: 'Entropy counts the ways a state can be arranged.' })
    expect(html).toContain('class="canvas-card-lod is-summary"')
    expect(html).toContain('--face-h:400px')
    expect(html).toMatch(/--face-fit:\d+(\.\d)?px/)
    expect(html).toContain('>Entropy counts the ways a state can be arranged.<')
  })

  it('is the question without a summary, or while the answer is being written', () => {
    expect(face({})).toBe('<div class="canvas-card-lod">What is entropy?</div>')
    expect(face({ summary: 'Old.', status: 'streaming' })).toContain('>What is entropy?<')
  })
})

describe('summing up older cards on zoom-out (#157)', () => {
  const at = (id: string, x: number, extra: Partial<CanvasMessageCard> = {}): CanvasCard => ({
    kind: 'message',
    id,
    rect: { x, y: 0, w: 400, h: 300 },
    userTurnId: 1,
    turnId: 2,
    ...extra
  })
  const cards = [at('on', 0), at('off', 5000), at('folded', 100, { collapsedFrom: 300 })]
  const screen = { width: 1000, height: 600 }
  const far = { x: 0, y: 0, zoom: FAR_FADE_BAND.to }
  const done = (): { answer: string; status: 'done' } => ({ answer: 'An answer.', status: 'done' })

  it('picks the open answered cards on screen once faces show', () => {
    expect(cardsToSummarize(cards, far, screen, done)).toEqual(['on'])
  })

  it('waits while zoomed in, and skips summed-up, unfinished and blank answers', () => {
    expect(cardsToSummarize(cards, { x: 0, y: 0, zoom: 1 }, screen, done)).toEqual([])
    expect(cardsToSummarize(cards, far, { width: 0, height: 0 }, done)).toEqual([])
    for (const face of [
      { answer: 'An answer.', status: 'done' as const, summary: 'Said.' },
      { answer: 'Half an', status: 'streaming' as const },
      { answer: 'Failed.', status: 'failed' as const },
      { answer: '  ', status: 'done' as const }
    ]) {
      expect(cardsToSummarize(cards, far, screen, () => face)).toEqual([])
    }
  })

  it('counts a card partly on screen, and the plane offset', () => {
    const panned = { x: -4800, y: 0, zoom: 0.4 }
    // At 40% the screen covers plane x 12000..14500, so only a card there is picked.
    expect(cardsToSummarize([at('edge', 11700), at('gone', 0)], panned, screen, done)).toEqual([
      'edge'
    ])
  })
})
