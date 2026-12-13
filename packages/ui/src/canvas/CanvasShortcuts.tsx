interface ShortcutGroup {
  title: string
  items: ReadonlyArray<{ keys: string[]; what: string; transform?: true }>
}

const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Tools',
    items: [
      { keys: ['V'], what: 'Select: click, Shift+click, or drag a box around cards' },
      { keys: ['H'], what: 'Hand: drag anywhere to pan' },
      { keys: ['R'], what: 'Answer: draw a rectangle to ask in' },
      { keys: ['T'], what: 'Note: your own text' },
      { keys: ['C'], what: 'Connect: drag from one card to another' },
      { keys: ['F'], what: 'Frame: group a region under a title' }
    ]
  },
  {
    title: 'Asking',
    items: [
      { keys: ['Enter'], what: 'Reply below the focused card, or the newest one' },
      { keys: ['Shift', 'Enter'], what: 'Continue the focused card on its right' },
      { keys: ['A'], what: 'Ask about the selected cards' },
      { keys: ['N'], what: 'Ask a question in a new session' },
      { keys: ['E'], what: 'Edit the focused question and resend, or a note' },
      {
        keys: ['Ctrl', 'T'],
        what: 'Transform the selected text of an answer: rewrite it in place, or Enter to simplify',
        transform: true
      },
      {
        keys: ['Alt', '1', '2', '3'],
        what: 'While asking: a brief, standard or detailed answer; Alt+0 lets the model choose'
      },
      {
        keys: ['Shift', 'R'],
        what: 'Regenerate the focused answer; asks first if later cards would go'
      },
      { keys: ['Esc'], what: 'Stop the focused answer while it is written' },
      { keys: ['Double-click'], what: 'On empty space: ask here. On a title: zoom to it' },
      {
        keys: ['Alt', '↑ ↓ ← →'],
        what: 'While asking: ← → the next width preset, ↑ ↓ the height until the answer sets it'
      },
      { keys: ['Ctrl', 'Click'], what: 'On a dashed guidance mark: silence it' },
      {
        keys: ['Tab', 'Enter', 'Delete'],
        what: 'Reach a guidance mark; Enter expands it, Delete silences it'
      }
    ]
  },
  {
    title: 'Selection',
    items: [
      { keys: ['Ctrl', 'A'], what: 'Select everything' },
      { keys: ['Shift', '↑ ↓ ← →'], what: 'Add the nearest card that way' },
      { keys: ['Ctrl', '↑ ↓ ← →'], what: 'Nudge the selection; Shift for further' },
      {
        keys: ['Alt', 'Shift', '↑ ↓ ← →'],
        what: 'Answers: ← → the next width preset, and the height refits. Notes: resize'
      },
      { keys: ['Ctrl', 'D'], what: 'Duplicate' },
      { keys: ['Ctrl', 'C'], what: 'Copy as markdown' },
      { keys: ['Ctrl', 'V'], what: 'Paste text as a note' },
      { keys: ['Ctrl', 'G'], what: 'Put in a frame' },
      { keys: ['.'], what: 'Collapse to the title, or expand' },
      { keys: ['Delete'], what: 'Delete' },
      { keys: ['Ctrl', 'Z'], what: 'Undo; add Shift to redo' },
      { keys: ['Shift', 'Drag'], what: 'Move a card with all its continuations and expansions' },
      { keys: ['Alt', 'Drag'], what: 'Pull a card and its attached children away from the rest' }
    ]
  },
  {
    title: 'Getting around',
    items: [
      { keys: ['↑', '↓', '←', '→'], what: 'Go to the nearest card that way, or pan' },
      { keys: ['Tab'], what: 'Next card, term or button' },
      { keys: ['B'], what: 'Back: from an expansion to its term, or to the previous card' },
      { keys: ['Alt', '←', '→'], what: 'Back and forward through places you jumped to' },
      { keys: ['O'], what: 'Outline of every card' },
      { keys: ['Ctrl', 'F'], what: 'Search this canvas' },
      { keys: ['M'], what: 'Show or hide the map' },
      { keys: ['PgUp', 'PgDn'], what: 'Scroll the focused card' },
      { keys: ['Z'], what: 'Zoom to the selection' },
      { keys: ['+', '−', '0', '1'], what: 'Zoom in, zoom out, show everything, 100%' },
      { keys: ['Right-drag'], what: 'Pan, anywhere; a plain right click opens the menu' },
      { keys: ['Space'], what: 'Hold and drag to pan' },
      { keys: ['Ctrl', 'Scroll'], what: 'Zoom at the pointer' },
      { keys: ['Scroll'], what: 'Pan up and down' },
      { keys: ['Shift', 'Scroll'], what: 'Pan left and right' },
      { keys: ['Menu'], what: 'The right-click menu of the selection; Shift+F10 too' },
      { keys: ['Esc'], what: 'Cancel, then clear the selection' }
    ]
  }
]

/** The canvas keyboard and mouse map, toggled with `?`; Transform only where the host offers it. */
function CanvasShortcuts({
  onClose,
  transform = false
}: {
  onClose: () => void
  transform?: boolean
}): React.JSX.Element {
  return (
    <section className="canvas-shortcuts" aria-label="Keyboard and mouse shortcuts">
      <header className="canvas-shortcuts-header">
        <h2>Keyboard and mouse</h2>
        <button
          type="button"
          className="canvas-icon-btn canvas-icon-btn--close"
          aria-label="Close"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      {SHORTCUTS.map(({ title, items }) => (
        <div key={title} className="canvas-shortcut-group">
          <h3>{title}</h3>
          <dl>
            {items
              .filter((item) => transform || !item.transform)
              .map(({ keys, what }) => (
                <div key={what} className="canvas-shortcut">
                  <dt>
                    {keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
          </dl>
        </div>
      ))}
      <p className="canvas-shortcuts-note">
        Clicking a link travels along it; the arrow button on an expansion returns to its term.
      </p>
    </section>
  )
}

export default CanvasShortcuts
