import { useCallback } from 'react'
import type { DragEvent } from 'react'
import type { MaterialRef } from '@delta/core/materials'
import { useUiHost } from '../host'

/*
 * Drag files or folders onto a canvas or the chat box and they belong to that conversation:
 * the host keeps where they are (nothing is copied) and returns an item per drop, which the
 * conversation shows as a chip and its requests name (T73, reworked by T77). Several at once is
 * fine; each becomes its own item.
 */

/** Whether a drag carries files from outside the page, as opposed to text or a card. */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files')
}

/** Where a drop happened, in window coordinates, for a surface that places something there. */
export interface DropPoint {
  clientX: number
  clientY: number
}

export interface MaterialsDropTarget {
  /** False where the host cannot take drops: the handlers then do nothing. */
  enabled: boolean
  onDragOver: (event: DragEvent) => void
  /** Hands the dropped files over; `files` overrides the event's when a caller kept some. */
  onDrop: (event: DragEvent, files?: File[]) => void
}

/** The line a drop reports when some or all of it could not be kept. */
export function dropFailureNotice(errors: readonly string[], kept: number): string | null {
  if (errors.length === 0) return null
  if (kept === 0) return errors[0]
  return `${errors.length} of ${errors.length + kept} could not be read: ${errors[0]}`
}

/**
 * Drop handlers for a surface. `added` hears the items the host kept, in drop order, with the
 * drop's point; `report` shows a failure where the surface shows notices.
 */
export function useMaterialsDrop(
  added: (items: MaterialRef[], point: DropPoint) => void,
  report: (text: string) => void
): MaterialsDropTarget {
  const host = useUiHost()
  const drop = host.dropMaterials

  const onDragOver = useCallback(
    (event: DragEvent): void => {
      if (!drop || !carriesFiles(event.dataTransfer.types)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'link'
    },
    [drop]
  )

  const onDrop = useCallback(
    (event: DragEvent, files?: File[]): void => {
      if (!drop || !carriesFiles(event.dataTransfer.types)) return
      event.preventDefault()
      const dropped = files ?? Array.from(event.dataTransfer.files)
      if (dropped.length === 0) return
      const point = { clientX: event.clientX, clientY: event.clientY }
      void Promise.all(
        dropped.map((file) =>
          drop(file).catch((): { ok: false; error: string } => ({
            ok: false,
            error: 'That file or folder cannot be read.'
          }))
        )
      ).then((results) => {
        const items = results.flatMap((result) => (result.ok ? [result.item] : []))
        const errors = results.flatMap((result) => (result.ok ? [] : [result.error]))
        const failure = dropFailureNotice(errors, items.length)
        if (failure) report(failure)
        if (items.length > 0) added(items, point)
      })
    },
    [added, drop, report]
  )

  return { enabled: !!drop, onDragOver, onDrop }
}
