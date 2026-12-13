import type { AnswerLength } from '@delta/core/answer-length'
import { answerLengthFromKey } from '@delta/core/answer-length'

/** What the length keys do, for tooltips and the shortcut lists. */
export const ANSWER_LENGTH_KEYS_HINT =
  'Answer length: Alt+1 brief, Alt+2 standard, Alt+3 detailed, Alt+0 none'

/**
 * Handles Alt+0–3 in a text field (T86): sets the length and claims the key, or leaves every other
 * key alone. Returns whether the key was one of them.
 */
export function handleAnswerLengthKey(
  e: React.KeyboardEvent,
  set: (length: AnswerLength | undefined) => void
): boolean {
  const chosen = answerLengthFromKey(e)
  if (chosen === undefined) return false
  e.preventDefault()
  set(chosen ?? undefined)
  return true
}
