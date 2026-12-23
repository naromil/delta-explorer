import { useState } from 'react'
import { ANSWER_LENGTH_PRESETS, ANSWER_LENGTH_STEPS } from '@delta/core/answer-length'
import type { AnswerLength } from '@delta/core/answer-length'
import { cardWidthForAnswerLength } from '@delta/core/canvas'
import {
  DEFAULT_BOARD_PREFERENCES,
  TRANSFORM_DEFAULT_LIMIT,
  type BoardPreferences
} from '@delta/core/board-preferences'
import { useBoardPreferences } from '@delta/ui/lib/board-preferences'
import { announceBoardPreferences } from '../../hooks/useBoardPreferences'

type Choice<K extends keyof BoardPreferences> = {
  value: BoardPreferences[K]
  label: string
}

interface ChoiceSetting<K extends keyof BoardPreferences> {
  key: K
  label: string
  options: Choice<K>[]
  hint: string
}

const MARKS: ChoiceSetting<'markDensity'> = {
  key: 'markDensity',
  label: 'Marks per answer',
  options: [
    { value: 'fewer', label: 'Fewer (one per 150 words)' },
    { value: 'normal', label: 'Normal (one per 75 words)' },
    { value: 'more', label: 'More (one per 50 words)' }
  ],
  hint: 'How many guidance marks an answer may get for its length; every answer gets at least one.'
}

const lengthLabel = (length: AnswerLength): string =>
  `${ANSWER_LENGTH_PRESETS[length].label} (${ANSWER_LENGTH_PRESETS[length].sentences})`

const LENGTH: ChoiceSetting<'defaultLength'> = {
  key: 'defaultLength',
  label: 'Length of new cards',
  options: [
    { value: 'none', label: 'Like the card it continues' },
    { value: 'brief', label: lengthLabel('brief') },
    { value: 'standard', label: lengthLabel('standard') },
    { value: 'detailed', label: lengthLabel('detailed') }
  ],
  hint: 'The length a new question starts with; on Chat its card is as wide as that length needs. Alt+1–3 changes it before you send. Alt+0 takes it off: on Chat the model then chooses, on Canvas the answer is as long as its card holds.'
}

/** Stored as the width, which carries the length (T142). */
const EXPANSION_LENGTH: ChoiceSetting<'expansionWidth'> = {
  key: 'expansionWidth',
  label: 'Length of new expansions',
  options: ANSWER_LENGTH_STEPS.map((length) => ({
    value: cardWidthForAnswerLength(length),
    label: length ? lengthLabel(length) : 'Any length (the model chooses)'
  })),
  hint: 'The length an expansion starts with on Chat, and the width that goes with it. Alt+←/→ steps it while you ask.'
}

const TREE: ChoiceSetting<'treeShape'> = {
  key: 'treeShape',
  label: 'Expansions in the tree view',
  options: [
    { value: 'branches', label: 'Below, like branches' },
    { value: 'beside', label: 'Beside their card' },
    { value: 'balanced', label: 'Below, balanced' }
  ],
  hint: 'Where the tree view puts expansions. Like branches centres each card over its branches only, so the shape of the exploration stays clear; balanced counts its expansions too.'
}

const TEXT: ChoiceSetting<'cardTextSize'> = {
  key: 'cardTextSize',
  label: 'Text size on cards',
  options: [
    { value: 'small', label: 'Small' },
    { value: 'normal', label: 'Medium' },
    { value: 'large', label: 'Large' }
  ],
  hint: 'The size of answers on Chat and Canvas cards.'
}

const MOTION: ChoiceSetting<'motion'> = {
  key: 'motion',
  label: 'Motion',
  options: [
    { value: 'full', label: 'Full' },
    { value: 'calm', label: 'Calm' }
  ],
  hint: 'Calm makes the zoom into the tree view shorter and smaller.'
}

const CHOICES = {
  markDensity: MARKS,
  defaultLength: LENGTH,
  expansionWidth: EXPANSION_LENGTH,
  treeShape: TREE,
  cardTextSize: TEXT,
  motion: MOTION
} as const

/**
 * The boards' preferences (#183) named by `keys`, so each group of the General tab shows its own.
 * Each is saved on its own as a one-field patch, which `save-settings` merges over the stored
 * settings, and announced so open boards follow at once.
 */
function BoardSettings({
  keys
}: {
  keys: ReadonlyArray<keyof BoardPreferences>
}): React.JSX.Element {
  const stored = useBoardPreferences()
  const [error, setError] = useState<string | null>(null)
  /** The Transform default being typed; null shows the stored one. */
  const [typed, setTyped] = useState<string | null>(null)
  const transformDefault = typed ?? stored.transformDefault

  const save = async (patch: Partial<BoardPreferences>): Promise<void> => {
    const result = await window.api.saveSettings(patch).catch(() => null)
    if (result?.success) {
      setError(null)
      announceBoardPreferences(patch)
      return
    }
    setError(result?.error ?? 'Failed to save settings.')
  }

  const choice = <K extends keyof BoardPreferences>(
    setting: ChoiceSetting<K>
  ): React.JSX.Element => {
    const index = setting.options.findIndex((option) => option.value === stored[setting.key])
    return (
      <div className="settings-section" key={setting.key}>
        <label className="settings-label" htmlFor={`board-${setting.key}`}>
          {setting.label}
        </label>
        <select
          id={`board-${setting.key}`}
          className="settings-select"
          value={String(Math.max(0, index))}
          onChange={(e) => {
            const option = setting.options[Number(e.target.value)]
            if (option) void save({ [setting.key]: option.value } as Partial<BoardPreferences>)
          }}
        >
          {setting.options.map((option, i) => (
            <option key={String(option.value)} value={String(i)}>
              {option.label}
              {option.value === DEFAULT_BOARD_PREFERENCES[setting.key] ? ' · default' : ''}
            </option>
          ))}
        </select>
        <p className="settings-hint">{setting.hint}</p>
      </div>
    )
  }

  const saveTransformDefault = (): void => {
    const value = transformDefault.trim()
    setTyped(null)
    if (value !== stored.transformDefault) void save({ transformDefault: value })
  }

  const transformField = (
    <div className="settings-section" key="transformDefault">
      <label className="settings-label" htmlFor="board-transformDefault">
        Empty Transform
      </label>
      <input
        id="board-transformDefault"
        type="text"
        className="settings-input"
        placeholder="Simplify it (default)"
        maxLength={TRANSFORM_DEFAULT_LIMIT}
        value={transformDefault}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={saveTransformDefault}
        onKeyDown={(e) => {
          if (e.key === 'Enter') saveTransformDefault()
        }}
      />
      <p className="settings-hint">
        What Transform does when you press Enter on an empty field, in your words, such as
        &quot;give an example&quot;. Leave it empty to simplify.
      </p>
    </div>
  )

  return (
    <>
      {keys.map((key) => (key === 'transformDefault' ? transformField : choice(CHOICES[key])))}
      {error && <p className="settings-hint settings-hint--notice">{error}</p>}
    </>
  )
}

export default BoardSettings
