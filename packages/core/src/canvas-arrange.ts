/**
 * Duplicating cards and frames: copies beside the originals, clear of everything. (Aligning,
 * spacing and tidying went with the free canvas, T89.) Everything is pure.
 */
import type {
  CanvasCard,
  CanvasFrame,
  CanvasLayout,
  CanvasLink,
  CanvasMessageCard,
  CanvasNoteCard,
  CanvasRect
} from './canvas'
import { cardRects, rectClearOf } from './canvas'
import { boundsOf, movingForSelection } from './canvas-selection'
import type { Turn } from './conversation'

export interface CanvasFrameUpdate {
  id: string
  rect: CanvasRect
}

/** Space kept between a copy and anything else. */
const ARRANGE_GAP = 24
/** Between a copy and its original. */
const DUPLICATE_GAP = 48

export interface CanvasDuplicate {
  cards: CanvasCard[]
  turns: Turn[]
  frames: CanvasFrame[]
  links: CanvasLink[]
  /** The new top-level items, to select. */
  ids: string[]
}

export interface CanvasDuplicateIds {
  newId: () => string
  newTurnId: () => number
  /** Assistant turns still being written, which cannot be copied. */
  streamingTurnIds: ReadonlySet<number>
}

/**
 * Copies of the selected messages, notes and frames, beside the originals and clear of
 * everything. A copied message keeps the session it continues, so it is a branch; its
 * expansions stay behind, as they are anchored in the original's turn.
 */
export function duplicateSelection(
  layout: Pick<CanvasLayout, 'cards' | 'frames' | 'links'>,
  turns: Turn[],
  selected: ReadonlySet<string>,
  ids: CanvasDuplicateIds
): CanvasDuplicate | null {
  const moving = movingForSelection(layout, selected)
  const frames = layout.frames.filter((frame) => moving.frames.has(frame.id))
  // A page holds the expansions made on it, so like an expansion it stays single.
  const chosen = layout.cards.filter(
    (card) =>
      card.kind !== 'expansion' &&
      card.kind !== 'page' &&
      (selected.has(card.id) || moving.frames.size > 0) &&
      moving.cards.has(card.id) &&
      !(card.kind === 'message' && ids.streamingTurnIds.has(card.turnId))
  ) as Array<CanvasMessageCard | CanvasNoteCard>
  const bounds = boundsOf([...chosen.map((card) => card.rect), ...frames.map((f) => f.rect)])
  if (!bounds) return null

  const landing = rectClearOf(
    { ...bounds, x: bounds.x + bounds.w + DUPLICATE_GAP },
    cardRects(layout.cards),
    ARRANGE_GAP
  )
  const shift = (rect: CanvasRect): CanvasRect => ({
    ...rect,
    x: rect.x + landing.x - bounds.x,
    y: rect.y + landing.y - bounds.y
  })

  const idMap = new Map(chosen.map((card) => [card.id, ids.newId()]))
  const newTurns: Turn[] = []
  const cards = chosen.map((card): CanvasCard => {
    const id = idMap.get(card.id) as string
    if (card.kind === 'note') return { ...card, id, rect: shift(card.rect) }
    const copyTurn = (turnId: number): number => {
      const copy = ids.newTurnId()
      const turn = turns.find((item) => item.id === turnId)
      if (turn) newTurns.push({ ...turn, id: copy, expansions: [] })
      return copy
    }
    const userTurnId = copyTurn(card.userTurnId)
    const turnId = copyTurn(card.turnId)
    const parentId = card.parentId === undefined ? undefined : idMap.get(card.parentId)
    return {
      ...card,
      id,
      rect: shift(card.rect),
      userTurnId,
      turnId,
      ...(parentId !== undefined ? { parentId } : {})
    }
  })
  const newFrames = frames.map((frame): CanvasFrame => ({
    ...frame,
    id: ids.newId(),
    rect: shift(frame.rect)
  }))
  const links = layout.links.flatMap((link): CanvasLink[] => {
    const to = idMap.get(link.to)
    // A copy reads what the original read, even when the source itself was not copied.
    const from = idMap.get(link.from) ?? (link.context ? link.from : undefined)
    return from && to ? [{ ...link, id: ids.newId(), from, to }] : []
  })
  return {
    cards,
    turns: newTurns,
    frames: newFrames,
    links,
    ids: [...cards.map((card) => card.id), ...newFrames.map((frame) => frame.id)]
  }
}
