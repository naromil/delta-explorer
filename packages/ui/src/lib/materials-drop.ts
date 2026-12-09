import { useCallback } from 'react'
import type { DragEvent } from 'react'
import { useUiHost } from '../host'
import type { MaterialsDrop } from '../host'

/*
 * Drag a file or a folder onto the canvas or the chat box and the assistant can read it at once:
 * the host points it there, nothing is copied (T73). One at a time, since the assistant reads one
 * file or folder; a new drop replaces the last.
 */

export const DROP_ONE_AT_A_TIME = 'Drop one file or folder at a time.'

/** The line a drop reports, by what the host made of it. */
export function materialsDropNotice(name: string, result: MaterialsDrop): string {
  if (!result.ok) return result.error
  return result.kind === 'folder'
    ? `The assistant can read the folder ${name} now.`
    : `The assistant can read ${name} now. Ask about it.`
}

/** Whether a drag carries files from outside the page, as opposed to text or a card. */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files')
}

export interface MaterialsDropTarget {
  /** False where the host cannot take drops: the handlers then do nothing. */
  enabled: boolean
  onDragOver: (event: DragEvent) => void
  /** Hands the dropped files over; `files` overrides the event's when a caller kept some. */
  onDrop: (event: DragEvent, files?: File[]) => void
}

/** Drop handlers for a surface; `report` shows the outcome where the surface shows notices. */
export function useMaterialsDrop(report: (text: string) => void): MaterialsDropTarget {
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
      if (dropped.length > 1) {
        report(DROP_ONE_AT_A_TIME)
        return
      }
      const [file] = dropped
      drop(file)
        .then((result) => report(materialsDropNotice(file.name, result)))
        .catch(() => report('That file or folder cannot be read.'))
    },
    [drop, report]
  )

  return { enabled: !!drop, onDragOver, onDrop }
}
