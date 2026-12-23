import { describe, expect, it } from 'vitest'
import type { LabelObstacle, LabelRequest } from '../src/lib/scene-labels'
import {
  labelBox,
  labelsExtent,
  placeLabels,
  segmentInBox,
  settleLabels
} from '../src/lib/scene-labels'

const bounds = { width: 400, height: 200 }

function request(spots: LabelRequest['spots']): LabelRequest {
  return { width: 40, ascent: 9, descent: 3, spots, margin: 0 }
}

describe('segmentInBox', () => {
  const box = { x: 0, y: 0, w: 10, h: 10 }
  it('measures the part of a segment inside the box', () => {
    expect(segmentInBox([-5, 5], [15, 5], box)).toBeCloseTo(10)
    expect(segmentInBox([5, 5], [5, 20], box)).toBeCloseTo(5)
  })
  it('is zero for a segment that misses', () => {
    expect(segmentInBox([-5, 15], [15, 15], box)).toBe(0)
    expect(segmentInBox([20, 0], [30, 10], box)).toBe(0)
  })
})

describe('placeLabels', () => {
  it('keeps the first spot when nothing is in the way', () => {
    const spots = [
      { at: [100, 100] as [number, number], anchor: 'middle' as const, cost: 0 },
      { at: [100, 150] as [number, number], anchor: 'middle' as const, cost: 2 }
    ]
    expect(placeLabels([request(spots)], [], bounds).spots[0]).toBe(spots[0])
  })

  it('moves off a line that crosses the first spot', () => {
    const line: LabelObstacle = { type: 'segment', a: [0, 96], b: [400, 96] }
    const spots = [
      { at: [100, 100] as [number, number], anchor: 'middle' as const, cost: 0 },
      { at: [100, 120] as [number, number], anchor: 'middle' as const, cost: 2 }
    ]
    expect(placeLabels([request(spots)], [line], bounds).spots[0]).toBe(spots[1])
  })

  it('keeps a second label off the first', () => {
    const at = { at: [100, 100] as [number, number], anchor: 'middle' as const, cost: 0 }
    const aside = { at: [100, 130] as [number, number], anchor: 'middle' as const, cost: 3 }
    const [first, second] = placeLabels([request([at]), request([at, aside])], [], bounds).spots
    expect(first).toBe(at)
    expect(second).toBe(aside)
  })

  it('prefers a spot inside the plane', () => {
    const outside = { at: [-30, 100] as [number, number], anchor: 'middle' as const, cost: 0 }
    const inside = { at: [30, 100] as [number, number], anchor: 'middle' as const, cost: 4 }
    expect(placeLabels([request([outside, inside])], [], bounds).spots[0]).toBe(inside)
  })

  it('stays nearer its own line than another', () => {
    // Two parallel lines; the label of the lower one must not sit just under the upper one.
    const upper: LabelObstacle = { type: 'segment', a: [0, 50], b: [400, 50], owner: 0 }
    const lower: LabelObstacle = { type: 'segment', a: [0, 80], b: [400, 80], owner: 1 }
    const underUpper = { at: [100, 64] as [number, number], anchor: 'middle' as const, cost: 0 }
    const underLower = { at: [100, 94] as [number, number], anchor: 'middle' as const, cost: 1 }
    const label = { ...request([underUpper, underLower]), owner: 1, margin: 4 }
    expect(placeLabels([label], [upper, lower], bounds).spots[0]).toBe(underLower)
  })

  it('grows the plane to hold a label past its edge', () => {
    const r = request([])
    const spot = { at: [-10, 100] as [number, number], anchor: 'start' as const, cost: 0 }
    const extent = labelsExtent([r], [spot], bounds)
    expect(extent.x).toBe(-12)
    expect(extent.width).toBe(412)
  })

  it('places nothing for a label without spots', () => {
    expect(placeLabels([request([])], [], bounds).spots).toEqual([null])
  })

  it('anchors the box as the text is anchored', () => {
    const r = request([])
    expect(labelBox(r, { at: [100, 50], anchor: 'start', cost: 0 }).x).toBe(100)
    expect(labelBox(r, { at: [100, 50], anchor: 'middle', cost: 0 }).x).toBe(80)
    expect(labelBox(r, { at: [100, 50], anchor: 'end', cost: 0 }).x).toBe(60)
    expect(labelBox(r, { at: [100, 50], anchor: 'end', cost: 0 }).y).toBe(41)
  })
})

describe('settleLabels', () => {
  const beside = (x: number, y: number): LabelRequest =>
    request([
      { at: [x + 6, y - 6], anchor: 'start', cost: 0 },
      { at: [x + 6, y + 13], anchor: 'start', cost: 3 },
      { at: [x - 6, y - 6], anchor: 'end', cost: 3 }
    ])

  it('keeps labels on one spot from being printed over each other', () => {
    const frame = { requests: [beside(100, 100), beside(100, 100)], obstacles: [] }
    expect(settleLabels([frame], bounds)).toEqual([0, 1])
  })

  it('gives one side for the whole motion, though only one moment needs it', () => {
    const apart = { requests: [beside(100, 100), beside(300, 100)], obstacles: [] }
    const together = { requests: [beside(100, 100), beside(100, 100)], obstacles: [] }
    expect(settleLabels([apart], bounds)).toEqual([0, 0])
    expect(settleLabels([apart, together, apart], bounds)).toEqual([0, 1])
  })

  it('passes over a label that is out of sight, and an empty picture', () => {
    const frame = { requests: [null, beside(100, 100)], obstacles: [] }
    expect(settleLabels([frame], bounds)).toEqual([0, 0])
    expect(settleLabels([], bounds)).toEqual([])
  })
})
