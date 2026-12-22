import { describe, expect, it } from 'vitest'
import { fitsNoMore } from '../src/canvas/useKeptFit'

describe('fitsNoMore', () => {
  it('fits a card exactly once its title bar changed, a line taller or a line shorter', () => {
    expect(fitsNoMore(723, 721, true)).toBe(true)
    expect(fitsNoMore(703, 721, true)).toBe(true)
    expect(fitsNoMore(721, 721, true)).toBe(false)
  })

  it('only grows for something inside the answer, so stepping back moves no card', () => {
    expect(fitsNoMore(760, 721, false)).toBe(true)
    expect(fitsNoMore(690, 721, false)).toBe(false)
    expect(fitsNoMore(721, 721, false)).toBe(false)
  })
})
