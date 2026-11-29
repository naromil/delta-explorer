import { useEffect, useRef } from 'react'

/** A question the canvas asks before an action that takes other cards along. */
export interface ConfirmRequest {
  message: string
  detail: string
  confirmLabel: string
  resolve: (confirmed: boolean) => void
}

/**
 * The canvas's one confirmation, in the app's own look (the browser's `confirm` is not themed).
 * Enter confirms and Esc cancels; while it is open no other canvas key acts.
 */
function CanvasConfirm({
  request,
  onDone
}: {
  request: ConfirmRequest
  onDone: (confirmed: boolean) => void
}): React.JSX.Element {
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    confirmRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (e: KeyboardEvent): void => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        onDone(false)
      } else if (e.key === 'Enter' && document.activeElement === confirmRef.current) {
        e.preventDefault()
        onDone(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [onDone])

  return (
    <div
      className="canvas-confirm-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        if (e.target === e.currentTarget) onDone(false)
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="canvas-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="canvas-confirm-message"
        aria-describedby="canvas-confirm-detail"
      >
        <p id="canvas-confirm-message" className="canvas-confirm-message">
          {request.message}
        </p>
        <p id="canvas-confirm-detail" className="canvas-confirm-detail">
          {request.detail}
        </p>
        <div className="canvas-confirm-actions">
          <button type="button" className="canvas-confirm-button" onClick={() => onDone(false)}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className="canvas-confirm-button is-danger"
            onClick={() => onDone(true)}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export default CanvasConfirm
