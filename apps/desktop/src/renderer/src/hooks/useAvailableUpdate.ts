import { useEffect, useState } from 'react'

const CHANGED_EVENT = 'delta-update-check-changed'

/** Tells every `useAvailableUpdate` in this window that the check was switched on or off. */
export function announceUpdateCheckChanged(): void {
  window.dispatchEvent(new Event(CHANGED_EVENT))
}

/**
 * A version newer than this app, or `null`. Asked at the start and whenever the window is come back
 * to, since the app can live in the tray for weeks; main asks GitHub at most once a day.
 */
export function useAvailableUpdate(): string | null {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    let latest = 0
    const ask = (): void => {
      const turn = ++latest
      window.api
        .availableUpdate()
        .then((found) => {
          if (turn === latest) setVersion(found)
        })
        .catch(() => undefined)
    }
    ask()
    window.addEventListener('focus', ask)
    window.addEventListener(CHANGED_EVENT, ask)
    return () => {
      latest = -1
      window.removeEventListener('focus', ask)
      window.removeEventListener(CHANGED_EVENT, ask)
    }
  }, [])

  return version
}
