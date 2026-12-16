import type { CanvasCardStatus } from './CanvasCardView'

/** What a focused card can do right now: its E follows its Edit button. */
export interface CardKeyState {
  /** A page card is the text it was opened on: nothing to edit or answer again. */
  answered: boolean
  status: CanvasCardStatus
  collapsed: boolean
}

type CardKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>

/**
 * A focused card's own letter key, read before the board's (`handleCardKeyDown`, then the
 * window's `handleKeyDown`). The caller passes only keys pressed on the card itself, never in a
 * field inside it, so typing never reaches here.
 */
export function cardKeyAction(e: CardKey, card: CardKeyState): 'edit' | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'e') return null
  return card.answered && card.status !== 'streaming' && !card.collapsed ? 'edit' : null
}
