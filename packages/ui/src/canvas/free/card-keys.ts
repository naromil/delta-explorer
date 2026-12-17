import type { CanvasCardStatus } from '../CanvasCardView'

/** What a focused card can do right now: its E and Shift+R follow its Edit and Regenerate buttons. */
export interface CardKeyState {
  /** A page card is the text it was opened on: nothing to edit or answer again. */
  answered: boolean
  status: CanvasCardStatus
  collapsed: boolean
  editing: boolean
}

export type CardKeyAction = 'edit' | 'regenerate' | 'swallow' | null

type CardKey = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat'>

/**
 * A focused card's own letter keys, read before the board's (`handleCardKeyDown`, then the
 * window's `handleKeyDown`). The caller passes only keys pressed on the card itself, never in a
 * field inside it, so typing never reaches here. `swallow` is Shift+R with nothing to regenerate,
 * or held down: it must not fall through to R (the Answer tool), and a held key regenerates once.
 */
export function cardKeyAction(e: CardKey, card: CardKeyState): CardKeyAction {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  const key = e.key.toLowerCase()
  if (key === 'e') {
    return card.answered && card.status !== 'streaming' && !card.collapsed ? 'edit' : null
  }
  if (key === 'r' && e.shiftKey) {
    if (e.repeat) return 'swallow'
    const ready = card.answered && card.status === 'done' && !card.collapsed && !card.editing
    return ready ? 'regenerate' : 'swallow'
  }
  return null
}
