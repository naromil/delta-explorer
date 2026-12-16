/**
 * Where the tree view stands: it pans and zooms, but never off the tree. Along each axis a tree
 * that fits stays in the middle, and a larger one stops with its edge a margin inside the view.
 */
import type { CanvasRect, CanvasViewport } from '@delta/core/canvas'

/** Space around the tree inside the view, in screen pixels. */
export const TREE_MARGIN = 64

function along(at: number, start: number, length: number, room: number, zoom: number): number {
  const first = TREE_MARGIN - start * zoom
  const last = room - TREE_MARGIN - (start + length) * zoom
  return last >= first ? (first + last) / 2 : Math.min(first, Math.max(last, at))
}

export function treeViewWithin(
  view: CanvasViewport,
  bounds: CanvasRect,
  size: { width: number; height: number }
): CanvasViewport {
  return {
    x: along(view.x, bounds.x, bounds.w, size.width, view.zoom),
    y: along(view.y, bounds.y, bounds.h, size.height, view.zoom),
    zoom: view.zoom
  }
}

/** Zoomed to `zoom` with the point of the view at `at` held where it is. */
export function zoomedAbout(
  view: CanvasViewport,
  zoom: number,
  at: { x: number; y: number }
): CanvasViewport {
  const k = zoom / view.zoom
  return { x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k, zoom }
}
