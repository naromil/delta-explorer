import { useEffect, useState } from 'react'

/** The parts of the app that are switched off until the user turns them on in Settings. */
export interface Features {
  chat: boolean
  lookup: boolean
}

const CHANGED_EVENT = 'delta-features-changed'

/** Off until the stored settings say otherwise: Chat, the linear board, is where people start. */
export const DEFAULT_FEATURES: Features = { chat: false, lookup: false }

/** Tells every `useFeatures` in this window that a toggle was switched. */
export function announceFeatures(patch: Partial<Features>): void {
  window.dispatchEvent(new CustomEvent<Partial<Features>>(CHANGED_EVENT, { detail: patch }))
}

export function featuresOf(settings: { chatEnabled?: boolean; lookupEnabled?: boolean }): Features {
  return {
    chat: settings.chatEnabled ?? DEFAULT_FEATURES.chat,
    lookup: settings.lookupEnabled ?? DEFAULT_FEATURES.lookup
  }
}

/** The stored features, followed live as the Settings toggles change them. */
export function useFeatures(): Features {
  const [features, setFeatures] = useState<Features>(DEFAULT_FEATURES)

  useEffect(() => {
    let cancelled = false
    let announced = false
    const onChanged = (e: Event): void => {
      announced = true
      const patch = (e as CustomEvent<Partial<Features>>).detail
      setFeatures((now) => ({ ...now, ...patch }))
    }
    window.addEventListener(CHANGED_EVENT, onChanged)
    window.api
      .loadSettings()
      .then((settings) => {
        if (!cancelled && !announced) setFeatures(featuresOf(settings))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      window.removeEventListener(CHANGED_EVENT, onChanged)
    }
  }, [])

  return features
}
