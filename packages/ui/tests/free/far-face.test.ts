import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CanvasCard, CanvasMessageCard } from '@delta/core/canvas'
import { FAR_ZOOM } from '@delta/core/canvas'
import type { CanvasCardActions } from '../../src/canvas/free/CanvasCardView'
import CanvasCardView from '../../src/canvas/free/CanvasCardView'
import {
  FAR_FADE_BAND,
  TITLE_FONT,
  cardsToTitle,
  farFade,
  titleFontSize
} from '../../src/canvas/free/far-face'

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

describe('the title size (T80)', () => {
  const title = 'word '.repeat(70).trim()

  it('fills a bigger card with bigger text, within its bounds', () => {
    const small = titleFontSize(300, 200, title)
    const big = titleFontSize(700, 500, title)
    expect(big).toBeGreaterThan(small)
    expect(titleFontSize(60, 40, title)).toBe(TITLE_FONT.min)
    expect(titleFontSize(3000, 3000, 'Short.')).toBe(TITLE_FONT.max)
  })

  it('leaves the title room in the card at that size', () => {
    const [w, h] = [480, 320]
    const size = titleFontSize(w, h, title)
    const pad = 0.6 * size
    const perLine = Math.floor((w - 2 * pad) / (0.5 * size))
    const lines = Math.floor((h - 2 * pad) / (1.3 * size))
    expect(perLine * lines).toBeGreaterThanOrEqual(title.length)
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

  function render(extra: Partial<{ title: string; status: 'done' | 'streaming' }>): string {
    return renderToStaticMarkup(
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
        onRefit: () => {},
        pulsing: false,
        dimmed: false,
        selected: false,
        onPath: false,
        continued: false,
        pulseTermId: null,
        ...extra
      })
    )
  }

  function face(extra: Partial<{ title: string; status: 'done' | 'streaming' }>): string {
    return /<div class="canvas-card-lod[^>]*>[^<]*<\/div>/.exec(render(extra))?.[0] ?? ''
  }

  it('is the title, sized to the card, once the answer has one', () => {
    const html = face({ title: 'Entropy counts the ways a state can be arranged.' })
    expect(html).toContain('class="canvas-card-lod is-title"')
    expect(html).toContain('--face-h:400px')
    expect(html).toMatch(/--face-fit:\d+(\.\d)?px/)
    expect(html).toContain('>Entropy counts the ways a state can be arranged.<')
  })

  it('is the question without a title, and not fitted while the answer is being written', () => {
    expect(face({})).toBe('<div class="canvas-card-lod">What is entropy?</div>')
    expect(face({ title: 'Old.', status: 'streaming' })).toBe(
      '<div class="canvas-card-lod">Old.</div>'
    )
  })

  // T83: the title bar names the answer, and the question opens the body.
  it('puts the title in the title bar and the question at the top of the body', () => {
    const titled = render({ title: 'Entropy as counted arrangements' })
    expect(titled).toContain(
      '<span title="Entropy as counted arrangements">Entropy as counted arrangements</span>'
    )
    expect(titled).toContain('<p class="canvas-card-question"><span>What is entropy?</span></p>')
    const plain = render({})
    expect(plain).toContain('<span title="What is entropy?">What is entropy?</span>')
    // From the start (T98), so nothing in the body moves when the title comes.
    expect(plain).toContain('canvas-card-question')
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
    expect(cardsToTitle(cards, far, screen, done)).toEqual(['on'])
  })

  it('waits while zoomed in, and skips summed-up, unfinished and blank answers', () => {
    expect(cardsToTitle(cards, { x: 0, y: 0, zoom: 1 }, screen, done)).toEqual([])
    expect(cardsToTitle(cards, far, { width: 0, height: 0 }, done)).toEqual([])
    for (const face of [
      { answer: 'An answer.', status: 'done' as const, title: 'Said.' },
      { answer: 'Half an', status: 'streaming' as const },
      { answer: 'Failed.', status: 'failed' as const },
      { answer: '  ', status: 'done' as const }
    ]) {
      expect(cardsToTitle(cards, far, screen, () => face)).toEqual([])
    }
  })

  it('counts a card partly on screen, and the plane offset', () => {
    const panned = { x: -4800, y: 0, zoom: 0.4 }
    // At 40% the screen covers plane x 12000..14500, so only a card there is picked.
    expect(cardsToTitle([at('edge', 11700), at('gone', 0)], panned, screen, done)).toEqual(['edge'])
  })
})
