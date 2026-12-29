/**
 * The board's fixed chrome around the plane: the title bar, the view bar, the empty canvas's
 * welcome and the hint line. They hold no state; `CanvasView` owns what they show.
 */
import type { CanvasNotice } from './board-model'
import type { CanvasNoun } from './canvas-state'
import { PASSAGE_PICK_TARGET } from './board-model'

export type CanvasExportState = 'idle' | 'exporting' | 'saved'

export function CanvasTitleBar({
  noun,
  title,
  empty,
  exportState,
  extras,
  onRename,
  onOpenHistory,
  onNew,
  onExport
}: {
  noun: CanvasNoun
  title: string
  /** Nothing on it: New and Export have nothing to act on. */
  empty: boolean
  exportState: CanvasExportState
  extras?: React.ReactNode
  onRename: (title: string) => void
  onOpenHistory: (e: React.MouseEvent) => void
  onNew: () => void
  onExport: () => void
}): React.JSX.Element {
  return (
    <div className="canvas-toolbar canvas-toolbar--title">
      <input
        key={title}
        className="canvas-title"
        aria-label={noun === 'chat' ? 'Chat name' : 'Canvas name'}
        defaultValue={title}
        title={title}
        onBlur={(e) => onRename(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            // Put the name back before blur commits it, and keep the key from the board.
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.value = title
            e.currentTarget.blur()
          }
        }}
      />
      <button
        type="button"
        className="canvas-tool"
        aria-haspopup="menu"
        aria-label="History"
        data-tip="History: every conversation"
        onClick={onOpenHistory}
      >
        ▾
      </button>
      <button
        type="button"
        className="canvas-tool"
        data-tip={`Start a new, empty ${noun}`}
        disabled={empty}
        onClick={onNew}
      >
        New
      </button>
      <button
        type="button"
        className="canvas-tool"
        data-tip={`Save this ${noun} as markdown`}
        disabled={empty || exportState === 'exporting'}
        onClick={onExport}
      >
        {exportState === 'exporting' ? 'Exporting…' : exportState === 'saved' ? 'Saved' : 'Export'}
      </button>
      {extras}
    </div>
  )
}

/**
 * Bottom right: the tree view and the shortcut list. The linear canvas has no zoom of its own;
 * zooming out is the tree view (T89).
 */
export function CanvasViewBar({
  treeOpen,
  helpOpen,
  onToggleTree,
  onToggleHelp
}: {
  treeOpen: boolean
  helpOpen: boolean
  onToggleTree: () => void
  onToggleHelp: () => void
}): React.JSX.Element {
  return (
    <div className="canvas-toolbar canvas-toolbar--zoom" role="toolbar" aria-label="View">
      <button
        type="button"
        className={`canvas-tool${treeOpen ? ' is-toggled' : ''}`}
        aria-pressed={treeOpen}
        data-tip={treeOpen ? 'Back to reading  (+ or Esc)' : 'Tree view: every card  (−)'}
        onClick={onToggleTree}
      >
        Tree
      </button>
      <button
        type="button"
        className={`canvas-tool${helpOpen ? ' is-toggled' : ''}`}
        aria-label="Keyboard shortcuts"
        aria-expanded={helpOpen}
        data-tip="Keyboard and mouse shortcuts  (?)"
        onClick={onToggleHelp}
      >
        ?
      </button>
    </div>
  )
}

export function CanvasEmpty(): React.JSX.Element {
  return (
    <div className="canvas-empty">
      <h2>Ask a question</h2>
      <p>
        Answers follow one another down the page. Select words in an answer and press Ctrl+E to
        expand them beside it.
      </p>
      <ul className="canvas-empty-keys">
        <li>
          Start typing, or press <kbd>Enter</kbd>
        </li>
        <li>
          <kbd>?</kbd> every shortcut
        </li>
      </ul>
    </div>
  )
}

/** One line at the bottom: a notice first, then what a pending pick waits for, then the tool's hint. */
export function CanvasHint({
  message,
  linkingPassage,
  onUndo
}: {
  message: CanvasNotice | null
  linkingPassage: boolean
  onUndo: () => void
}): React.JSX.Element | null {
  if (!linkingPassage && !message) return null
  return (
    <div className="canvas-hint" role="status">
      {message ? (
        <>
          {message.text}
          {message.undoable ? (
            <button type="button" className="canvas-hint-action" onClick={onUndo}>
              Undo
            </button>
          ) : null}
        </>
      ) : (
        PASSAGE_PICK_TARGET
      )}
    </div>
  )
}
