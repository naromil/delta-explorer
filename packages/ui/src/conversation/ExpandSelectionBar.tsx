import { useLayoutEffect, useRef, useState } from 'react'

export interface ExpandSelectionBarState {
  /** Horizontal centre and top edge of the selection. */
  x: number
  y: number
  /** Bottom edge, used when there is no room above the selection. */
  bottom: number
  /**
   * Opens the expand field on the selection (T84: every expand goes through it, and Enter on it
   * blank is the plain one). Absent when the selection cannot become an expansion.
   */
  onExpand?: () => void
  /** Opens the Transform field on the selection (T90): an answer's text, rewritten in place. */
  onTransform?: () => void
  /** Toggles a highlight; `highlighted` says the selection is inside one already. */
  onHighlight?: () => void
  highlighted?: boolean
  /** Links the selected text to another card (the canvas). */
  onLink?: () => void
}

const BAR_GAP = 6

/**
 * Floats over a selection in an answer, so expanding takes one click and no right-click.
 * Expand opens the expand field; there are no preset questions (T84). Transform (T90) opens the
 * same field asking how to rewrite the selection.
 */
function ExpandSelectionBar({
  state
}: {
  state: ExpandSelectionBarState | null
}): React.JSX.Element | null {
  const barRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const bar = barRef.current
    if (!state || !bar) {
      setPosition(null)
      return
    }
    const rect = bar.getBoundingClientRect()
    const above = state.y - rect.height - BAR_GAP
    setPosition({
      left: Math.max(8, Math.min(state.x - rect.width / 2, window.innerWidth - rect.width - 8)),
      top: above >= 8 ? above : state.bottom + BAR_GAP
    })
  }, [state])

  if (!state) return null
  const { onExpand, onTransform, onHighlight, onLink } = state

  return (
    <div
      ref={barRef}
      className="expand-selection-bar"
      role="toolbar"
      aria-label="Selection actions"
      style={position ?? { left: state.x, top: state.y, visibility: 'hidden' }}
      // Clicking the bar must not clear the selection it acts on.
      onMouseDown={(e) => e.preventDefault()}
    >
      {onExpand ? (
        <button
          type="button"
          className="expand-intent expand-intent--primary"
          title="Ask about it, or press Enter to define or explain it  (Ctrl+E)"
          onClick={onExpand}
        >
          Expand
        </button>
      ) : null}
      {onTransform ? (
        <button
          type="button"
          className="expand-intent"
          title="Rewrite it in place by an instruction, or press Enter to simplify it  (Ctrl+T)"
          onClick={onTransform}
        >
          Transform
        </button>
      ) : null}
      {onHighlight ? (
        <button
          type="button"
          className={`expand-intent${state.highlighted ? ' is-active' : ''}`}
          title={
            state.highlighted
              ? 'Remove the highlight  (Ctrl+H)'
              : 'Mark as important, with a note of your own if you like  (Ctrl+H)'
          }
          aria-pressed={state.highlighted ?? false}
          onClick={onHighlight}
        >
          {state.highlighted ? 'Unhighlight' : 'Highlight'}
        </button>
      ) : null}
      {onLink ? (
        <button
          type="button"
          className="expand-intent"
          title="Send this passage as context to another card or the composer  (Ctrl+L)"
          onClick={onLink}
        >
          Link…
        </button>
      ) : null}
    </div>
  )
}

export default ExpandSelectionBar
