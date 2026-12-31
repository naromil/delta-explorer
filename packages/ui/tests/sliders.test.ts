import { describe, expect, it } from 'vitest'
import type { Playing } from '../src/lib/sliders'
import { buttonsOnly, hasArrived, playedTo, pressed } from '../src/lib/sliders'

describe('a pressed button', () => {
  it('goes to its other end and stops there', () => {
    const [up] = pressed([], 't', 0, 1000)
    expect(up).toEqual({ name: 't', from: 0, to: 1, since: 1000 })
    expect(playedTo(up, 990)).toBe(0)
    expect(playedTo(up, 1350)).toBeCloseTo(0.5)
    expect(hasArrived(up, 1699)).toBe(false)
    expect(hasArrived(up, 1700)).toBe(true)
    expect(playedTo(up, 5000)).toBe(1)
    expect(pressed([], 't', 1, 0)[0].to).toBe(0)
  })

  it('turns round when pressed on its way, whichever way it was going', () => {
    const up: Playing = { name: 't', from: 0, to: 1, since: 0 }
    expect(pressed([up], 't', 0.2, 200)).toEqual([{ name: 't', from: 0.2, to: 0, since: 200 }])
    const down: Playing = { name: 't', from: 1, to: 0, since: 0 }
    expect(pressed([down], 't', 0.8, 200)).toEqual([{ name: 't', from: 0.8, to: 1, since: 200 }])
  })

  it('leaves another button, and a slider, on its way', () => {
    const others: Playing[] = [
      { name: 's', from: 0, to: 1, since: 0 },
      { name: 'a', from: 0.5, since: 0 }
    ]
    expect(pressed(others, 't', 0, 100)).toEqual([
      ...others,
      { name: 't', from: 0, to: 1, since: 100 }
    ])
    // Taking hold of a slider stops the one playing, never a button's change half way.
    expect(buttonsOnly(others)).toEqual([others[0]])
  })
})

describe('a playing slider', () => {
  it('goes back and forth from where it stood and never arrives', () => {
    const slider: Playing = { name: 'a', from: 0.5, since: 0 }
    expect(playedTo(slider, 1750)).toBeCloseTo(1)
    expect(playedTo(slider, 3500)).toBeCloseTo(0.5)
    expect(playedTo(slider, 5250)).toBeCloseTo(0)
    expect(hasArrived(slider, 1e6)).toBe(false)
  })
})
