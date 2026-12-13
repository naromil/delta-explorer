import type { AnswerLength } from '@delta/core/answer-length'
import { ANSWER_LENGTH_PRESETS } from '@delta/core/answer-length'
import { ANSWER_LENGTH_KEYS_HINT } from '../lib/answer-length'

/**
 * The length chosen for the answer about to be asked, as a chip beside the field; nothing while
 * the model chooses (none). A click clears it, as Alt+0 does.
 */
export function AnswerLengthChip({
  value,
  onClear
}: {
  value: AnswerLength | undefined
  onClear: () => void
}): React.JSX.Element | null {
  if (!value) return null
  const preset = ANSWER_LENGTH_PRESETS[value]
  return (
    <button
      type="button"
      className="answer-length-chip"
      title={`${ANSWER_LENGTH_KEYS_HINT}. Click to let the model choose.`}
      aria-label={`Answer length: ${preset.label}, ${preset.sentences}. Clear`}
      // Keeps the focus, and the selection an expand field acts on, where they are.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
    >
      <span className="answer-length-chip-label">{preset.label}</span>
      <span className="answer-length-chip-detail">{preset.sentences}</span>
      <span aria-hidden="true">×</span>
    </button>
  )
}
