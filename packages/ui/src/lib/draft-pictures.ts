import { useCallback, useEffect, useMemo, useRef } from 'react'

type Take = (files: File[]) => void

/** One field's place among those that take pictures. */
export interface PictureTaker {
  /** It is the one being written in now. */
  first: () => void
  leave: () => void
}

/**
 * Carries pictures dropped or pasted on a board into the question being written (T147): the
 * composer, the field of an expansion or a card's question being edited, whichever was written in
 * last. With none open they wait for the composer the board opens.
 */
export interface DraftPictures {
  /** False when no field is open to take them: the board opens a composer, and it gets them. */
  give: (files: File[]) => boolean
  /**
   * A field takes them from here on, before those already open; `behind` them when it was put back
   * by itself and nobody has written in it yet.
   */
  receive: (take: Take, behind?: boolean) => PictureTaker
}

export function createDraftPictures(): DraftPictures {
  /** The fields open, the one written in last at the end. */
  let open: Take[] = []
  let waiting: File[] = []
  return {
    give(files) {
      const take = open.at(-1)
      if (take) {
        take(files)
        return true
      }
      waiting = files
      return false
    },
    receive(take, behind = false) {
      const others = (): Take[] => open.filter((item) => item !== take)
      open = behind ? [take, ...open] : [...open, take]
      if (waiting.length > 0) {
        const files = waiting
        waiting = []
        take(files)
      }
      return {
        first: () => {
          if (open.includes(take)) open = [...others(), take]
        },
        leave: () => {
          open = others()
        }
      }
    }
  }
}

export function useDraftPictures(): DraftPictures {
  return useMemo(() => createDraftPictures(), [])
}

/** The board under an expansion's field, for files dropped or pasted on the field itself. */
export interface BoardFiles {
  pictures: DraftPictures
  /**
   * Keeps what is no picture for the whole conversation and gives the pictures back to the field.
   * Absent where the host keeps no files: the field then says it cannot take them.
   */
  take?: (files: File[], point: { clientX: number; clientY: number }) => void
}

/**
 * Lets a field take the board's pictures while it is open (none: a field of no board). The handlers
 * go on its outermost element: writing in it, or dropping on it, makes it the one that gets them.
 */
export function useTakesPictures(
  pictures: DraftPictures | undefined,
  take: Take,
  behind = false
): { onFocusCapture: () => void; onDropCapture: () => void } {
  const takeRef = useRef(take)
  useEffect(() => {
    takeRef.current = take
  }, [take])
  const behindRef = useRef(behind)
  const takerRef = useRef<PictureTaker | null>(null)
  useEffect(() => {
    if (!pictures) return
    const taker = pictures.receive((files) => takeRef.current(files), behindRef.current)
    takerRef.current = taker
    return () => {
      taker.leave()
      takerRef.current = null
    }
  }, [pictures])
  const first = useCallback((): void => takerRef.current?.first(), [])
  return useMemo(() => ({ onFocusCapture: first, onDropCapture: first }), [first])
}
