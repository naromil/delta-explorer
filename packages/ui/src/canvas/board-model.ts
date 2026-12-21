/**
 * The board's working types and fixed numbers: the composer draft, notices, and the limits and
 * wording the board uses.
 */
import type { CanvasAxes, CanvasRect } from '@delta/core/canvas'
import type { CanvasContextLink } from '@delta/core/canvas-context'
import type { useCanvas } from './useCanvas'

export type Canvas = ReturnType<typeof useCanvas>

/** One chip per source, and one per passage quoted from it. */
export function draftLinkKey(link: CanvasContextLink): string {
  return link.quote ? `${link.from}\u0000${link.quote}` : link.from
}

/** The canvas's composer, waiting for its question. */
export interface Draft {
  /** A fresh draft is a fresh composer, so typed text never carries over. */
  key: number
  /** Its size; the linear layout says where it stands, after the card it continues. */
  rect: CanvasRect
  parentId?: string
  /** The cards it could continue, newest first; the user picks one in the draft. */
  sessions: string[]
  /** Cards the question is about: their text goes along, not their history. */
  sourceIds?: string[]
  /** What it links into its branch; these become context links when it is sent. */
  context?: CanvasContextLink[]
  /** Dimensions its answer may choose: all of a default size, none of one the user drew. */
  unfixed?: CanvasAxes
  /** A note being written rather than a question (T89: T adds one after the main card). */
  note?: true
}

export interface CanvasNotice {
  text: string
  /** The notice offers to take back what it reports. */
  undoable?: boolean
}

/** A little longer than `--canvas-settle` in `canvas.css`, the ease it waits for. */
export const VIEWPORT_TRANSITION_MS = 280
export const PULSE_MS = 900
export const NOTICE_MS = 4000
/** Below this width the centred hint line would reach the view bar (`canvas.css`). */
export const NARROW_VIEW_PX = 1000
export const EXPORT_SAVED_MS = 2000

/** About how tall the field of a new expansion is, to bring it on screen as it opens. */
export const EXPAND_DRAFT_HEIGHT = 130

export const PASSAGE_PICK_TARGET =
  'Click the card that should receive this passage, or go to it and press Enter. Esc cancels.'
export const PASSAGE_NO_TARGET = 'No card there, so the passage was not linked.'
export const PASSAGE_ANOTHER = 'That card holds this passage. Pick a different one to send it to.'
export const PASSAGE_SOURCE_GONE = 'The card holding this passage is gone.'
export const NO_CONTINUE_FAILED = 'Retry this answer before continuing it.'
export const WAITING_PARENT = 'Waiting for the answer it continues…'
export const FAILED_PARENT = 'The answer it continues failed. Retry it first.'
export const WAITING_CONTEXT = 'Waiting for a linked answer…'
export const DOUBLE_PRESS_MS = 400
/** How much of the surface the open outline covers, rail included. */
export const OUTLINE_WIDTH = 344
/** Keeps a run of wheel events on what it started moving as things pass under the pointer. */
export const WHEEL_LATCH_MS = 160
