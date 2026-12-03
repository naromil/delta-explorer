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
 * Enter confirms and Esc cancels; Tab moves between its two buttons and no other key acts. The canvas draws it over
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
  const dialogRef = useRef<HTMLDivElement>(null)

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
      } else if (e.key === 'Tab') {
        // Focus stays on the dialog's buttons: past them, Enter would press a button behind it.
        e.preventDefault()
        const buttons = [...(dialogRef.current?.querySelectorAll('button') ?? [])]
        const at = buttons.findIndex((button) => button === document.activeElement)
        const next = at < 0 ? confirmRef.current : buttons[(at + 1) % buttons.length]
        next?.focus({ preventScroll: true })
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
        ref={dialogRef}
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
