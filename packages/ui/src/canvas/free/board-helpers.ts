const MINIMAP_STORAGE_KEY = 'delta-canvas-minimap'

/** What only the free board needs beside the boards' shared `../board-helpers`. */

/** A resize handle's corner as the stylesheet names it (`data-corner`). */
export type CornerName = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

export function cornerName(corner: { x: number; y: number }): CornerName {
  return `${corner.y < 0 ? 'top' : 'bottom'}-${corner.x < 0 ? 'left' : 'right'}`
}

export function readMinimapPreference(): boolean {
  try {
    return localStorage.getItem(MINIMAP_STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveMinimapPreference(open: boolean): void {
  try {
    localStorage.setItem(MINIMAP_STORAGE_KEY, open ? 'on' : 'off')
  } catch {
    /* A forgotten preference costs nothing. */
  }
}
