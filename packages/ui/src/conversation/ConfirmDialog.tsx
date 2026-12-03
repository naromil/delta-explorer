import { useEffect, useRef } from 'react'

/** A question asked before an action that cannot simply be taken back. */
export interface ConfirmRequest {
  message: string
  /** A second, quieter line: what else goes with it, or how to take it back. */
  detail?: string
  confirmLabel: string
  resolve: (confirmed: boolean) => void
}

/**
 * The app's one confirmation, in its own look (the browser's `confirm` is not themed).
 * Enter confirms and Esc cancels; while it is open no other key acts. The canvas draws it over
 * the board (`page` off); everywhere else `confirmAction` (confirm-action.tsx) draws it over the
 * whole window.
 */
function ConfirmDialog({
  request,
  onDone,
  page = false
}: {
  request: Omit<ConfirmRequest, 'resolve'>
  onDone: (confirmed: boolean) => void
  page?: boolean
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
      className={page ? 'canvas-confirm-backdrop is-page' : 'canvas-confirm-backdrop'}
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
        aria-describedby={request.detail ? 'canvas-confirm-detail' : undefined}
      >
        <p id="canvas-confirm-message" className="canvas-confirm-message">
          {request.message}
        </p>
        {request.detail ? (
          <p id="canvas-confirm-detail" className="canvas-confirm-detail">
            {request.detail}
          </p>
        ) : null}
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

export default ConfirmDialog
