import { useEffect, useRef } from 'react'
import { viewKeyIndex } from '../hooks/view-keys'

const SHORTCUTS: ReadonlyArray<{ keys: string[]; action: string }> = [
  {
    keys: ['Ctrl/Cmd', 'N'],
    action: 'Start a new chat from any view, or a new canvas on the canvas'
  },
  {
    keys: ['Ctrl/Cmd', '1', '…', '9'],
    action: 'Open the sidebar’s views, counted from the top: 1 is Home, 2 is Chat'
  },
  { keys: ['Ctrl/Cmd', 'K'], action: 'Search conversations' },
  {
    keys: ['Ctrl/Cmd', 'F'],
    action: 'Find in the open conversation, or filter the terms in Explored'
  },
  { keys: ['Ctrl/Cmd', ','], action: 'Open Settings' },
  { keys: ['Ctrl/Cmd', '/'], action: 'Show these shortcuts from any view' },
  {
    keys: ['Alt', '1', '2', '3'],
    action:
      'While asking or expanding: a brief, standard or detailed answer; Alt+0 lets the model choose'
  },
  {
    keys: ['Ctrl/Cmd', 'E'],
    action: 'Expand the selected text: ask about it, or Enter to define or explain'
  },
  {
    keys: ['Ctrl/Cmd', 'T'],
    action: 'Transform the selected text of an answer: say how to rewrite it, or Enter to simplify'
  },
  {
    keys: ['Ctrl/Cmd', 'H'],
    action: 'Highlight the selected text, or remove its highlight; on the board, write a note on it'
  },
  {
    keys: ['Ctrl/Cmd', 'Click'],
    action: 'Silence a guidance mark (a dashed outline in an answer)'
  },
  { keys: ['↑'], action: 'Edit your last message (in an empty chat composer)' },
  { keys: ['Ctrl/Cmd', 'Z'], action: 'Bring back a removed answer; add Shift to remove it again' },
  { keys: ['Esc'], action: 'Stop a response while it is generating' }
]

export function ShortcutList(): React.JSX.Element {
  return (
    <ul className="lookup-guide-shortcuts">
      {SHORTCUTS.map((shortcut) => (
        <li key={shortcut.action}>
          <span className="lookup-guide-shortcut-keys">
            {shortcut.keys.map((key, i) => (
              <kbd key={i} className="kbd">
                {key}
              </kbd>
            ))}
          </span>
          <span>{shortcut.action}</span>
        </li>
      ))}
    </ul>
  )
}

/** `App`'s own Ctrl/Cmd keys, which still reach it while the list is open. */
const APP_KEYS = new Set(['/', 'k', 'n', ','])

interface ShortcutsDialogProps {
  onClose: () => void
}

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const handleKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && APP_KEYS.has(e.key.toLowerCase())) return
      if (viewKeyIndex(e, 9) !== null) return
      // The view underneath (an answer's Stop, the canvas keys) must not act while this is open.
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [onClose])

  return (
    <div className="conversation-search-overlay" onClick={onClose}>
      <div
        className="conversation-search-panel shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="conversation-search-header shortcuts-dialog-header">
          <h2 className="shortcuts-dialog-title">Keyboard shortcuts</h2>
          <button ref={closeRef} className="btn btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="conversation-search-list shortcuts-dialog-body">
          <ShortcutList />
          <p className="shortcuts-dialog-note">
            In Chat and on the Canvas, press <kbd className="kbd">?</kbd> for its own keys.
          </p>
        </div>
      </div>
    </div>
  )
}
