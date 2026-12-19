import { useEffect, useState } from 'react'
import {
  DEFAULT_BOARD_PREFERENCES,
  normalizeBoardPreferences,
  type BoardPreferences
} from '@delta/core/board-preferences'

const CHANGED_EVENT = 'delta-board-preferences-changed'

/** Tells every `useStoredBoardPreferences` in this window that a setting was saved (#183). */
export function announceBoardPreferences(patch: Partial<BoardPreferences>): void {
  window.dispatchEvent(new CustomEvent<Partial<BoardPreferences>>(CHANGED_EVENT, { detail: patch }))
}

/**
 * The boards' preferences as stored (#183), followed live as Settings changes them. Text size and
 * motion are also set on the page's root (`data-card-text`, `data-motion`), where the boards' CSS
 * reads them.
 */
export function useStoredBoardPreferences(): BoardPreferences {
  const [preferences, setPreferences] = useState<BoardPreferences>(DEFAULT_BOARD_PREFERENCES)

  useEffect(() => {
    let cancelled = false
    let announced = false
    const onChanged = (e: Event): void => {
      announced = true
      const patch = (e as CustomEvent<Partial<BoardPreferences>>).detail
      setPreferences((now) => normalizeBoardPreferences({ ...now, ...patch }))
    }
    window.addEventListener(CHANGED_EVENT, onChanged)
    window.api
      .loadSettings()
      .then((settings) => {
        if (!cancelled && !announced) setPreferences(normalizeBoardPreferences(settings))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      window.removeEventListener(CHANGED_EVENT, onChanged)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.cardText = preferences.cardTextSize
    root.dataset.motion = preferences.motion
  }, [preferences.cardTextSize, preferences.motion])

  return preferences
}
