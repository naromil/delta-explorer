import { useMemo } from 'react'

type Take = (files: File[]) => void

/**
 * Carries pictures dropped or pasted on a board into its composer (T147), which may only be opening:
 * they wait for it then.
 */
export interface DraftPictures {
  /** False when no composer is open to take them: the board opens one, and it gets them. */
  give: (files: File[]) => boolean
  /** The composer on the board takes them from here on; null once it is gone. */
  receive: (take: Take | null) => void
}

export function createDraftPictures(): DraftPictures {
  let open: Take | null = null
  let waiting: File[] = []
  return {
    give(files) {
      if (open) {
        open(files)
        return true
      }
      waiting = files
      return false
    },
    receive(take) {
      open = take
      if (!take || waiting.length === 0) return
      const files = waiting
      waiting = []
      take(files)
    }
  }
}

export function useDraftPictures(): DraftPictures {
  return useMemo(() => createDraftPictures(), [])
}
