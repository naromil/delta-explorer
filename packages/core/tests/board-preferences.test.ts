import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOARD_PREFERENCES,
  normalizeBoardPreferences,
  startingAnswerLength
} from '../src/board-preferences'
import { DEFAULT_EXPANSION_SIZE } from '../src/canvas'

describe('board preferences (#183)', () => {
  it('defaults to what the boards did before the settings existed', () => {
    expect(normalizeBoardPreferences(undefined)).toEqual(DEFAULT_BOARD_PREFERENCES)
    expect(DEFAULT_BOARD_PREFERENCES.expansionWidth).toBe(DEFAULT_EXPANSION_SIZE.w)
    expect(DEFAULT_BOARD_PREFERENCES.expansionSide).toBe('room')
    expect(DEFAULT_BOARD_PREFERENCES.treeShape).toBe('branches')
  })

  it('starts a new card on the chosen length, else on what its width carries', () => {
    expect(startingAnswerLength({ defaultLength: 'none' }, 'standard')).toBe('standard')
    expect(startingAnswerLength({ defaultLength: 'none' }, undefined)).toBeUndefined()
    expect(startingAnswerLength({ defaultLength: 'brief' }, undefined)).toBe('brief')
    expect(startingAnswerLength({ defaultLength: 'detailed' }, 'brief')).toBe('detailed')
  })
})
