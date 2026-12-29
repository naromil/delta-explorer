import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { CanvasLink } from '@delta/core/canvas'
import { isTyping, ownsKeys } from './board-helpers'
import { pastedFiles } from '../lib/materials-drop'

/**
 * What the canvas does when a key is pressed. Listeners read the newest copy of this. The linear
 * canvas has "at least one keyboard way of doing every operation" (T89): reading moves with ↑/↓
 * and ←/→, and the only zoom is the tree view.
 */
export interface CanvasKeyboardActions {
  /** The Menu key or Shift+F10: the right-click menu of the selection, or of the canvas. */
  openMenu: () => void
  selectedRef: RefObject<ReadonlySet<string>>
  linksRef: RefObject<CanvasLink[]>
  /* Esc works through these in order; null means there is nothing of that kind to cancel. */
  closeHelp: (() => void) | null
  closeTree: (() => void) | null
  cancelPicking: (() => void) | null
  cancelDraft: (() => void) | null
  cancelDrag?: (() => void) | null
  clearSelection: () => void
  /**
   * Esc on a focused card that is still answering stops that answer, as Esc does in chat. It
   * comes after the cancels above. Returns false when the card was not answering.
   */
  stopAnswer?: ((id: string) => boolean) | null
  /** Esc with nothing left to cancel, such as closing the extension's canvas overlay. */
  escapeIdle?: (() => void) | null
  toggleHelp: () => void
  toggleOutline: () => void
  openOutline: () => void
  /** −: out to the tree view; + back to reading. */
  openTree: () => void
  newSession: () => void
  /** T: a note after the main card. */
  addNote: () => void
  /** 0: the main card back in the middle of the view. */
  recentre: () => void
  deleteSelection: () => void
  editLinkLabel: (id: string) => void
  compose: () => void
  /**
   * On a board with no cards, a character that is no shortcut there opens the question field and is
   * typed into it. The field must have the focus when this returns. Null once there are cards.
   */
  startTyping?: (() => void) | null
  /** Ctrl+↑/↓: the card before or after the main card on the thread; Home/End its ends. */
  stepThread: (direction: -1 | 1, far: boolean) => void
  /** ←/→: the older or newer branch at a fork. */
  switchBranch: (direction: -1 | 1) => void
  /** ↑/↓: the view a line up or down, as in most apps (T113); PgUp/PgDn a screen. */
  page: (direction: -1 | 1, by: 'line' | 'screen') => void
  /** 1–9: the main card's first to ninth expansion, down the left side, then down the right (T106, T112). */
  openExpansion: (number: number) => void
  /** Shift+←/→: an expansion to that side of its card, a branch one place along (T97). */
  moveBeside: (direction: -1 | 1) => void
  undo: () => void
  redo: () => void
  /** Alt+Shift+←/→: the selected answer one width narrower or wider (T87). */
  stepWidth: (direction: -1 | 1) => void
  copySelection: () => void
  /** Alt+←/→: back to the card read before, and forward again. */
  travelHistory: (direction: 'back' | 'forward') => void
  pasteText: (text: string) => void
  /** Files pasted from a file manager, or an image: taken as if dropped (T117). */
  pasteFiles: (files: File[]) => void
}

/** Ctrl/Cmd keys. Returns whether the key was the canvas's to take. */
function handleModifierKey(e: KeyboardEvent, actions: CanvasKeyboardActions): boolean {
  const key = e.key.toLowerCase()
  if (key === 'f') {
    actions.openOutline()
    return true
  }
  if (isTyping(e.target)) return false
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    // Arrows alone scroll (T113); with Ctrl they step from card to card, as they used to alone.
    actions.stepThread(e.key === 'ArrowUp' ? -1 : 1, false)
    return true
  }
  if (key === 'z') {
    if (e.shiftKey) actions.redo()
    else actions.undo()
    return true
  }
  if (key === 'y') {
    actions.redo()
    return true
  }
  if (key === 'c' && actions.selectedRef.current.size > 0) {
    // Text selected inside an answer copies as text, as anywhere else.
    if (!(window.getSelection()?.isCollapsed ?? true)) return false
    actions.copySelection()
    return true
  }
  return false
}

function handleEscape(e: KeyboardEvent, actions: CanvasKeyboardActions): void {
  const cancel =
    actions.cancelDrag ??
    actions.closeHelp ??
    actions.closeTree ??
    actions.cancelPicking ??
    actions.cancelDraft
  if (cancel) {
    cancel()
    return
  }
  // The card itself has focus, not a field inside it.
  const cardId = e.target instanceof Element ? e.target.getAttribute?.('data-canvas-card') : null
  if (cardId && actions.stopAnswer?.(cardId)) {
    e.preventDefault()
    return
  }
  const idle = actions.selectedRef.current.size > 0 ? actions.clearSelection : actions.escapeIdle
  idle?.()
}

/** Enter with nothing focused: a selected line is labelled, otherwise it is the composer. */
function handleEnter(actions: CanvasKeyboardActions): void {
  const selected = actions.selectedRef.current
  const only = selected.size === 1 ? [...selected][0] : undefined
  if (only !== undefined && actions.linksRef.current.some((link) => link.id === only)) {
    actions.editLinkLabel(only)
  } else {
    actions.compose()
  }
}

/** The keys that read along the thread, for the board and for a focused card alike. */
export function handleReadingKey(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>,
  actions: Pick<
    CanvasKeyboardActions,
    'stepThread' | 'switchBranch' | 'page' | 'moveBeside' | 'openExpansion'
  >
): boolean {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    actions.page(e.key === 'ArrowUp' ? -1 : 1, 'line')
  } else if (e.key === 'Home' || e.key === 'End') {
    actions.stepThread(e.key === 'Home' ? -1 : 1, true)
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const direction = e.key === 'ArrowLeft' ? -1 : 1
    if (e.shiftKey) actions.moveBeside(direction)
    else actions.switchBranch(direction)
  } else if (e.key === 'PageUp' || e.key === 'PageDown') {
    actions.page(e.key === 'PageUp' ? -1 : 1, 'screen')
  } else if (/^[1-9]$/.test(e.key)) {
    actions.openExpansion(Number(e.key))
  } else {
    return false
  }
  e.preventDefault()
  return true
}

/** The shortcuts that do something on a board with no cards; the others have nothing to act on. */
const EMPTY_BOARD_SHORTCUTS = ['?', 'o', 'n', 't', '-']

/** Whether a key on an empty board begins a question. A menu or dialog over the board keeps its keys. */
function beginsQuestion(e: KeyboardEvent): boolean {
  if (e.key.length !== 1 || e.key === ' ') return false
  if (EMPTY_BOARD_SHORTCUTS.includes(e.key.toLowerCase())) return false
  return !(e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"]'))
}

function handlePlainKey(e: KeyboardEvent, actions: CanvasKeyboardActions): void {
  if (actions.startTyping && beginsQuestion(e)) {
    // Its default is left alone: the character goes into the field that now has the focus.
    actions.startTyping()
    return
  }
  const key = e.key.toLowerCase()
  const hasSelection = actions.selectedRef.current.size > 0
  if (e.key === '?') {
    e.preventDefault()
    actions.toggleHelp()
  } else if (key === 'o') {
    // The outline focuses its search box before this key would finish typing.
    e.preventDefault()
    actions.toggleOutline()
  } else if (key === 'n') {
    e.preventDefault()
    actions.newSession()
  } else if (key === 't') {
    e.preventDefault()
    actions.addNote()
  } else if (e.key === '-') {
    actions.openTree()
  } else if (e.key === '+' || e.key === '=') {
    actions.closeTree?.()
  } else if (e.key === '0') {
    actions.recentre()
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && hasSelection) {
    e.preventDefault()
    actions.deleteSelection()
  } else if (ownsKeys(e.target)) {
    return
  } else if (e.key === 'Enter') {
    e.preventDefault()
    handleEnter(actions)
  } else {
    handleReadingKey(e, actions)
  }
}

export function handleKeyDown(e: KeyboardEvent, actions: CanvasKeyboardActions): void {
  // A key that is part of an IME composition (CJK input) belongs to the field, Escape included.
  if (e.defaultPrevented || e.isComposing) return
  if (e.ctrlKey || e.metaKey) {
    if (!e.altKey && handleModifierKey(e, actions)) e.preventDefault()
    return
  }
  if (e.altKey) {
    if (isTyping(e.target) || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    e.preventDefault()
    const direction = e.key === 'ArrowLeft' ? -1 : 1
    if (e.shiftKey) {
      if (actions.selectedRef.current.size > 0) actions.stepWidth(direction)
    } else {
      actions.travelHistory(direction < 0 ? 'back' : 'forward')
    }
    return
  }
  if (e.key === 'Escape') {
    handleEscape(e, actions)
    return
  }
  if (isTyping(e.target)) return
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    // Handled here, so the browser sends no contextmenu event of its own for the key.
    e.preventDefault()
    actions.openMenu()
    return
  }
  handlePlainKey(e, actions)
}

/** Keys that work anywhere on the board; a focused card's own keys are in `handleCardKeyDown`. */
export function useCanvasKeyboard(actions: CanvasKeyboardActions): void {
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => handleKeyDown(e, actionsRef.current)
    const onPaste = (e: ClipboardEvent): void => {
      // An image a field attached to its question is not one for the conversation too.
      if (e.defaultPrevented) return
      // Files go to the conversation wherever they are pasted, the composer included: a field
      // would take only the text of their names.
      const files = pastedFiles(e)
      if (files.length > 0) {
        e.preventDefault()
        actionsRef.current.pasteFiles(files)
        return
      }
      if (isTyping(e.target)) return
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (text.trim() === '') return
      e.preventDefault()
      actionsRef.current.pasteText(text)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
    }
  }, [])
}
