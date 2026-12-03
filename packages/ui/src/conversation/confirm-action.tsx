import { createRoot } from 'react-dom/client'
import ConfirmDialog from './ConfirmDialog'
import type { ConfirmRequest } from './ConfirmDialog'

let openDialog: ((confirmed: boolean) => void) | null = null

/**
 * Asks in the themed dialog, over the whole window, and resolves true when the user confirms.
 * In place of `window.confirm` outside the canvas. A second ask answers the first one "no".
 */
export function confirmAction(request: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  openDialog?.(false)
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const finish = (confirmed: boolean): void => {
      if (openDialog !== finish) return
      openDialog = null
      root.unmount()
      host.remove()
      restore?.focus({ preventScroll: true })
      resolve(confirmed)
    }
    openDialog = finish
    root.render(<ConfirmDialog request={request} onDone={finish} page />)
  })
}
