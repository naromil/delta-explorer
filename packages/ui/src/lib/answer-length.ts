import type { AnswerLength } from '@delta/core/answer-length'
import { answerLengthFromKey, steppedAnswerLength } from '@delta/core/answer-length'

/** What the length keys do, for tooltips and the shortcut lists. */
export const ANSWER_LENGTH_KEYS_HINT =
  'Answer length: Alt+1 brief, Alt+2 standard, Alt+3 detailed, Alt+0 none'

/** The same where the length sizes the card too, and Alt+←/→ steps through the four. */
export const CARD_LENGTH_KEYS_HINT =
  'Length and width: Alt+1 brief, Alt+2 standard, Alt+3 detailed, Alt+0 any; Alt+← or Alt+→ for the next'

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

/**
 * Handles Alt+←/→ (with Shift too, the width keys of a finished card) where the length sizes the
 * card: the next of the four. Returns whether the key was one of them.
 */
export function handleLengthStepKey(
  e: React.KeyboardEvent,
  length: AnswerLength | undefined,
  set: (length: AnswerLength | undefined) => void
): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey) return false
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false
  e.preventDefault()
  e.stopPropagation()
  set(steppedAnswerLength(length, e.key === 'ArrowRight' ? 1 : -1))
  return true
}
