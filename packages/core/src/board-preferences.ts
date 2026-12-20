/**
 * The board's preferences, set in Settings → General (#183): values that were fixed in the code
 * before. Each default is what the app did before the setting existed, so a user who never
 * touches one sees no change. Shared by the desktop's stored settings and the boards.
 */
import { CARD_WIDTHS, DEFAULT_EXPANSION_SIZE } from './canvas'
import type { AnswerLength, MarkDensity } from './prompts'

/** Which side a new expansion's field offers: by the room beside its term (T119), or always one. */
export type ExpansionSideSetting = 'room' | 'right' | 'left'

/** The size of the text on cards: three steps around today's 14 px. */
export type CardTextSize = 'small' | 'normal' | 'large'

/** Full motion, or calm: a shorter, smaller zoom into the tree view. */
export type MotionSetting = 'full' | 'calm'

/**
 * Where the tree view puts expansions (T125): `beside` their card on its own row, `branches` on
 * the level below like branches, each card centred over its branches only, or `balanced`, the
 * same with each card centred over everything below it. `branches` is the default (#187: "we
 * regard branches as the main structure of the exploration, so we should balance the position
 * of a parent card based only on the branches so the overall shape is clear").
 */
export type TreeShape = 'beside' | 'branches' | 'balanced'
export const TREE_SHAPES: readonly TreeShape[] = ['beside', 'branches', 'balanced']

export interface BoardPreferences {
  /** How many guidance marks an answer gets for its length. */
  markDensity: MarkDensity
  /** The length a new card's field starts on; `none` lets the model choose, as before. */
  defaultLength: AnswerLength | 'none'
  /** The width a new expansion starts at, one of `CARD_WIDTHS`; its length comes with it (T87). */
  expansionWidth: number
  expansionSide: ExpansionSideSetting
  /** What an empty Transform field stands for; '' keeps the built-in "simplify". */
  transformDefault: string
  cardTextSize: CardTextSize
  motion: MotionSetting
  treeShape: TreeShape
}

/** The longest own default for an empty Transform: an instruction, not a document. */
export const TRANSFORM_DEFAULT_LIMIT = 300

export const DEFAULT_BOARD_PREFERENCES: BoardPreferences = {
  markDensity: 'normal',
  defaultLength: 'none',
  expansionWidth: DEFAULT_EXPANSION_SIZE.w,
  expansionSide: 'room',
  transformDefault: '',
  cardTextSize: 'normal',
  motion: 'full',
  treeShape: 'branches'
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback

/** Accepts only values the boards can honour; anything else is the default (load boundary). */
export function normalizeBoardPreferences(raw: unknown): BoardPreferences {
  const record =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : ({} as const)
  const width = record.expansionWidth
  return {
    markDensity: oneOf(
      record.markDensity,
      ['fewer', 'normal', 'more'],
      DEFAULT_BOARD_PREFERENCES.markDensity
    ),
    defaultLength: oneOf(
      record.defaultLength,
      ['none', 'brief', 'standard', 'detailed'],
      DEFAULT_BOARD_PREFERENCES.defaultLength
    ),
    expansionWidth:
      typeof width === 'number' && (CARD_WIDTHS as readonly number[]).includes(width)
        ? width
        : DEFAULT_BOARD_PREFERENCES.expansionWidth,
    expansionSide: oneOf(
      record.expansionSide,
      ['room', 'right', 'left'],
      DEFAULT_BOARD_PREFERENCES.expansionSide
    ),
    transformDefault:
      typeof record.transformDefault === 'string'
        ? record.transformDefault.trim().slice(0, TRANSFORM_DEFAULT_LIMIT)
        : DEFAULT_BOARD_PREFERENCES.transformDefault,
    cardTextSize: oneOf(
      record.cardTextSize,
      ['small', 'normal', 'large'],
      DEFAULT_BOARD_PREFERENCES.cardTextSize
    ),
    motion: oneOf(record.motion, ['full', 'calm'], DEFAULT_BOARD_PREFERENCES.motion),
    treeShape: oneOf(record.treeShape, TREE_SHAPES, DEFAULT_BOARD_PREFERENCES.treeShape)
  }
}

/** The length a new card's field starts on: the setting, else what its width carries (T87). */
export function startingAnswerLength(
  preferences: Pick<BoardPreferences, 'defaultLength'>,
  byWidth: AnswerLength | undefined
): AnswerLength | undefined {
  return preferences.defaultLength === 'none' ? byWidth : preferences.defaultLength
}
