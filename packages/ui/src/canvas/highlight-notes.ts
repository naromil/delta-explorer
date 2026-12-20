/** What the board shares with its cards about notes on highlights (T122); see `HighlightNotes`. */
import { createContext } from 'react'
import type { NoteReply } from '@delta/core/note-replies'

/** A highlight by its scope (a turn, or an expansion's answer inside it) and an offset in it. */
export interface NoteTarget {
  turnId: number
  parentExpansionId?: number
  offset: number
}

export interface HighlightNotesValue {
  /** The open conversation, for each note's id; null while none is stored. */
  conversationId: string | null
  replies: ReadonlyMap<string, NoteReply>
  /** The note being written or read; `fresh` when Highlight just made its highlight. */
  open: (NoteTarget & { fresh?: boolean }) | null
  setOpen: (target: (NoteTarget & { fresh?: boolean }) | null) => void
  save: (target: NoteTarget, note: string | undefined) => void
  markSeen: (id: string) => void
}

export const HighlightNotesContext = createContext<HighlightNotesValue | null>(null)
