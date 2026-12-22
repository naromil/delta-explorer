import { useRef } from 'react'
import type { AnswerLength } from '@delta/core/answer-length'
import {
  ANSWER_LENGTH_PRESETS,
  ANSWER_LENGTH_STEPS,
  steppedAnswerLength
} from '@delta/core/answer-length'
import { cardWidthForAnswerLength } from '@delta/core/canvas'

/** Pixels of a card's width to one of its bar's, so the four bars keep the cards' proportions. */
const BAR_SCALE = 40

const nameOf = (length: AnswerLength | undefined): string =>
  length ? ANSWER_LENGTH_PRESETS[length].label : 'Any length'

/**
 * How long a new card's answer is and how wide its card, one choice shown as four bars as wide as
 * the cards they stand for (*Convenient Interaction of Canvas*: "display the states in minimal
 * representation … merge width and length preset into one decision"). Beside a text field, which
 * keeps the focus: Alt+1–3, Alt+0 and Alt+←/→ there do the same.
 */
export function LengthPicker({
  value,
  onChange
}: {
  value: AnswerLength | undefined
  onChange: (length: AnswerLength | undefined) => void
}): React.JSX.Element {
  const groupRef = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={groupRef}
      className="length-picker"
      role="radiogroup"
      aria-label="Length of the answer, and the width of its card"
      onKeyDown={(e) => {
        const direction = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : null
        if (direction === null || e.altKey || e.ctrlKey || e.metaKey) return
        e.preventDefault()
        e.stopPropagation()
        const next = steppedAnswerLength(value, direction)
        onChange(next)
        const at = ANSWER_LENGTH_STEPS.indexOf(next)
        groupRef.current?.querySelectorAll('button')[at]?.focus({ preventScroll: true })
      }}
    >
      <span className="length-picker-name" aria-hidden="true">
        {nameOf(value)}
      </span>
      {ANSWER_LENGTH_STEPS.map((length, i) => {
        const what = length ? ANSWER_LENGTH_PRESETS[length].sentences : 'the model chooses'
        return (
          <button
            key={length ?? 'any'}
            type="button"
            role="radio"
            aria-checked={length === value}
            aria-label={`${nameOf(length)}, ${what}`}
            tabIndex={length === value ? 0 : -1}
            title={`${nameOf(length)}: ${what} (Alt+${length ? i + 1 : 0})`}
            className="length-picker-step"
            // Keeps the focus, and the passage an expand field acts on, where they are.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(length)}
          >
            <span
              className="length-picker-bar"
              style={{ width: cardWidthForAnswerLength(length) / BAR_SCALE }}
            />
          </button>
        )
      })}
    </div>
  )
}
