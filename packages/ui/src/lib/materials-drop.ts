import { useCallback } from 'react'
import type { DragEvent } from 'react'
import type { MaterialRef } from '@delta/core/materials'
import { useUiHost } from '../host'

/*
 * Drag files or folders onto a canvas or the chat box and they belong to that conversation:
 * the host keeps where they are and returns an item per drop, which the conversation shows as a
 * chip and its requests name (T73, reworked by T77); a short plain text file comes back copied
 * (T147). Several at once is fine; each becomes its own item. Pictures belong to the question being
 * written instead, on a surface that takes them.
 */

/** Whether a drag carries files from outside the page, as opposed to text or a card. */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files')
}

/**
 * The answer a drag over the board gives its source. Nothing is copied, so a link is the truth,
 * but a source that does not offer one (a file manager offering copy and move only) then refuses
 * the drop and shows "not allowed" (#179: Dolphin under XWayland): copy is asked instead. Never
 * move, which would tell the source to delete its file; with only that offered, no drop.
 */
export function dropEffectFor(allowed: string): 'link' | 'copy' | null {
  const all = allowed === 'all' || allowed === 'uninitialized' || allowed === ''
  if (all || /link/i.test(allowed)) return 'link'
  if (/copy/i.test(allowed)) return 'copy'
  return null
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
  /** Files that came another way, such as pasted ones (T117), taken as a drop at `point`. */
  onFiles: (files: File[], point: DropPoint, joining?: boolean) => void
}

/** What the browser calls a picture on the clipboard that is no file. */
const CLIPBOARD_PICTURE = /^image\.\w+$/

/**
 * The files a paste carries: those copied in a file manager, or an image (T117: "I can't paste
 * them either"). None when it carries text: a spreadsheet or a word processor puts a picture of what
 * was copied beside it, and the text is what was copied. A file manager's text only names its files.
 */
export function pastedFiles(event: Pick<ClipboardEvent, 'clipboardData'>): File[] {
  const files = Array.from(event.clipboardData?.files ?? [])
  const [picture] = files
  if (files.length !== 1 || !CLIPBOARD_PICTURE.test(picture.name)) return files
  const text = event.clipboardData?.getData('text/plain').trim() ?? ''
  return text === '' || text.endsWith(picture.name) ? files : []
}

/** The pictures among dropped or pasted files, and the rest. */
export function splitPictures(files: readonly File[]): { pictures: File[]; others: File[] } {
  const isPicture = (file: File): boolean => file.type.startsWith('image/')
  return {
    pictures: files.filter(isPicture),
    others: files.filter((file) => !isPicture(file))
  }
}

/** The line a drop reports when some or all of it could not be kept. */
export function dropFailureNotice(errors: readonly string[], kept: number): string | null {
  if (errors.length === 0) return null
  if (kept === 0) return errors[0]
  return `${errors.length} of ${errors.length + kept} could not be read: ${errors[0]}`
}

/**
 * Drop handlers for a surface. `added` hears the items the host kept, in drop order, with the
 * drop's point, and whether they join a question (pictures came with them, or they were dropped on
 * its field) instead of being asked about by themselves; `report` shows a failure where the surface
 * shows notices. `pictures` takes the images of a drop for the question being written; without it
 * they are items like any file.
 */
export function useMaterialsDrop(
  added: (items: MaterialRef[], point: DropPoint, joining: boolean) => void,
  report: (text: string) => void,
  pictures?: (files: File[], point: DropPoint) => void
): MaterialsDropTarget {
  const host = useUiHost()
  const drop = host.dropMaterials
  const enabled = !!drop || !!pictures

  const onDragOver = useCallback(
    (event: DragEvent): void => {
      if (!enabled || !carriesFiles(event.dataTransfer.types)) return
      const effect = dropEffectFor(event.dataTransfer.effectAllowed)
      if (effect === null) return
      event.preventDefault()
      event.dataTransfer.dropEffect = effect
    },
    [enabled]
  )

  const onFiles = useCallback(
    (dropped: File[], point: DropPoint, joining = false): void => {
      const split = pictures ? splitPictures(dropped) : { pictures: [], others: dropped }
      if (split.pictures.length > 0) pictures?.(split.pictures, point)
      if (!drop || split.others.length === 0) return
      void Promise.all(
        split.others.map((file) =>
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
        if (items.length > 0) added(items, point, joining || split.pictures.length > 0)
      })
    },
    [added, drop, pictures, report]
  )

  const onDrop = useCallback(
    (event: DragEvent, files?: File[]): void => {
      if (!enabled || !carriesFiles(event.dataTransfer.types)) return
      event.preventDefault()
      onFiles(files ?? Array.from(event.dataTransfer.files), {
        clientX: event.clientX,
        clientY: event.clientY
      })
    },
    [enabled, onFiles]
  )

  return { enabled, onDragOver, onDrop, onFiles }
}
