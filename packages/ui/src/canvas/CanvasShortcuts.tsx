interface ShortcutGroup {
  title: string
  items: ReadonlyArray<{ keys: string[]; what: string; transform?: true }>
}

const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: 'Reading',
    items: [
      { keys: ['↑', '↓'], what: 'Scroll up and down' },
      { keys: ['Ctrl', '↑ ↓'], what: 'The card before or after the one you read, down the thread' },
      { keys: ['←', '→'], what: 'The older or newer branch where the thread forks' },
      {
        keys: ['Shift', '← →'],
        what: 'Move the focused expansion to that side, or a branch one place along; or drag its title'
      },
      { keys: ['Home', 'End'], what: 'The start or the end of the thread' },
      { keys: ['Click'], what: 'Read a card; a title beside the thread steps into it' },
      {
        keys: ['Ctrl', 'Click'],
        what: 'Open a title where it stands, or close it; on the thread, fold the titles beside a card'
      },
      {
        keys: ['Space'],
        what: 'The same on the focused card: open or close a title, or fold the titles beside a card'
      },
      { keys: ['Click'], what: 'On a dimmed card behind: go back to it' },
      { keys: ['1', '…', '9'], what: 'Read the expansion with that number; B comes back' },
      { keys: ['B'], what: 'Back: from an expansion to its term, or to the previous card' },
      { keys: ['Alt', '←', '→'], what: 'Back and forward through the cards you read' },
      { keys: ['Scroll'], what: 'Move up and down' },
      { keys: ['PgUp', 'PgDn'], what: 'A screen up or down' },
      { keys: ['0'], what: 'The card you read back in the middle' },
      { keys: ['−'], what: 'Tree view: every card; + or Esc comes back' },
      { keys: ['↑', '↓', '←', '→'], what: 'In the tree view: from card to card; Enter reads it' },
      { keys: ['Ctrl', 'Scroll'], what: 'Out to the tree view' },
      { keys: ['Tab'], what: 'Next card, term or button' }
    ]
  },
  {
    title: 'Asking',
    items: [
      {
        keys: ['Enter'],
        what: 'Continue the card you read (a new branch if it has one), or the question begun there'
      },
      { keys: ['Ctrl', 'E'], what: 'Expand the selected words beside the card' },
      { keys: ['←', '→'], what: 'With text selected: move its end; with Ctrl, by a word' },
      { keys: ['N'], what: 'Ask a question in a new session' },
      { keys: ['T'], what: 'Write a note after the card you read' },
      {
        keys: ['E'],
        what: 'Edit the focused question and resend it, as a new branch if cards hang from it or its answer holds highlights; or edit a note'
      },
      {
        keys: ['Ctrl', 'T'],
        what: 'Transform the selected text of an answer: rewrite it in place, or Enter to simplify',
        transform: true
      },
      {
        keys: ['Ctrl', 'H'],
        what: 'Highlight the selected text with a note of your own in the margin; Esc keeps it plain'
      },
      {
        keys: ['Ctrl', 'L'],
        what: 'Send the selected text to another card as context: go to that card, then Enter'
      },
      {
        keys: ['Alt', '1', '2', '3'],
        what: 'While asking: a brief, standard or detailed answer, its card as wide as that needs; Alt+0 lets the model choose'
      },
      { keys: ['Esc'], what: 'Stop the focused answer while it is written' },
      { keys: ['Double-click'], what: 'On empty space: continue the card you read' },
      { keys: ['Alt', '← →'], what: 'While asking: the next shorter or longer of these' },
      { keys: ['Ctrl', 'Click'], what: 'On a dashed guidance mark: silence it' },
      {
        keys: ['Tab', 'Enter', 'Delete'],
        what: 'Reach a guidance mark; Enter expands it, Delete silences it'
      }
    ]
  },
  {
    title: 'The card you read',
    items: [
      {
        keys: ['Alt', 'Shift', '← →'],
        what: 'The next width preset; the height refits'
      },
      { keys: ['Ctrl', 'C'], what: 'Copy as markdown' },
      { keys: ['Ctrl', 'V'], what: 'Paste text as a note after it, or a picture into a question' },
      { keys: ['Delete'], what: 'Delete' },
      { keys: ['Ctrl', 'Z'], what: 'Undo; add Shift to redo' },
      { keys: ['O'], what: 'Outline of every card' },
      { keys: ['Ctrl', 'F'], what: 'Search its cards' },
      { keys: ['Menu'], what: 'The right-click menu of the card; Shift+F10 too' },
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
