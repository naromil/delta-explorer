import { useEffect } from 'react'

type UndoKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'target'>

/** A text field keeps its own undo. */
function isTyping(target: EventTarget | null): boolean {
  return (
    typeof HTMLElement !== 'undefined' &&
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

/** Which history step a key asks for, with the canvas's keys: Ctrl/Cmd+Z, Shift for redo, or Y. */
export function undoKeyAction(e: UndoKey): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(e.target)) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && !e.shiftKey) return 'redo'
  return null
}

/**
 * Undo and redo keys for a conversation, as on the canvas, unless focus is in a text field or
 * something on top (a menu, a prompt, a dialog) took the key first.
 */
export function useUndoKeys(undo: () => boolean, redo: () => boolean, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    const handleKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      const action = undoKeyAction(e)
      if (!action) return
      e.preventDefault()
      if (action === 'undo') undo()
      else redo()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [undo, redo, enabled])
}
