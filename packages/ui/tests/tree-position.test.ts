import { describe, expect, it } from 'vitest'
import { TREE_MARGIN, treeViewWithin, zoomedAbout } from '../src/canvas/tree-position'

const SIZE = { width: 1000, height: 800 }

describe('where the tree view stands', () => {
  const large = { x: -2000, y: 0, w: 4000, h: 3000 }

  it('stops with the edge of a large tree a margin inside the view', () => {
    const far = treeViewWithin({ x: 99999, y: -99999, zoom: 1 }, large, SIZE)
    expect(far.x + large.x).toBe(TREE_MARGIN)
    expect(far.y + large.y + large.h).toBe(SIZE.height - TREE_MARGIN)
  })

  it('leaves a view inside the tree alone', () => {
    const view = { x: 300, y: -700, zoom: 1 }
    expect(treeViewWithin(view, large, SIZE)).toEqual(view)
  })

  it('keeps a tree that fits in the middle, whatever was asked', () => {
    const small = { x: -100, y: 50, w: 200, h: 100 }
    const view = treeViewWithin({ x: -5000, y: 5000, zoom: 1 }, small, SIZE)
    expect(view.x).toBe(500)
    expect(view.y + 100).toBe(400)
  })

  it('zooms about the pointer', () => {
    const at = { x: 400, y: 300 }
    const before = { x: 100, y: 60, zoom: 1 }
    const after = zoomedAbout(before, 0.5, at)
    expect((at.x - after.x) / after.zoom).toBe((at.x - before.x) / before.zoom)
    expect((at.y - after.y) / after.zoom).toBe((at.y - before.y) / before.zoom)
  })
})
