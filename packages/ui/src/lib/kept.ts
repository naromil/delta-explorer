import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Questions half written when their board leaves the screen, because the reader opened another view
 * or another conversation: kept in memory, by conversation, and put back when it returns, as the
 * plain chat keeps its composer's draft.
 */
const kept = new Map<string, unknown>()

/** What a mounted board gets back, and how it says what to keep when it goes; null is nothing. */
export interface Kept<T> {
  restored: T | null
  keep: (value: T | null) => void
}

/** The value kept under `key`; a null key keeps nothing. */
export function useKept<T>(key: string | null): Kept<T> {
  const [restored] = useState<T | null>(() =>
    key === null ? null : ((kept.get(key) as T | undefined) ?? null)
  )
  const valueRef = useRef<T | null>(restored)
  const keep = useCallback((value: T | null): void => {
    valueRef.current = value
  }, [])
  useEffect(() => {
    if (key === null) return
    return () => {
      if (valueRef.current === null) kept.delete(key)
      else kept.set(key, valueRef.current)
    }
  }, [key])
  return { restored, keep }
}
