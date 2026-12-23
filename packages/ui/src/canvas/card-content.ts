import type { ImageAttachment } from '@delta/core/attachments'
import type { CanvasCard } from '@delta/core/canvas'
import type { Turn } from '@delta/core/conversation'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { findExpansionInTurns, flattenMarkdown } from '@delta/core/rich-text'
import { previewTransforms } from '@delta/core/transform'
import type { PendingTransform } from '@delta/core/transform'
import type { useCanvas } from './useCanvas'
import type { CanvasCardStatus } from './CanvasCardView'

/** One list for every card without any, so a card is not drawn again for a new empty one. */
const NO_EXPANSIONS: ExpansionNode[] = []

type CanvasContentSource = Pick<ReturnType<typeof useCanvas>, 'turns' | 'streamingTurnIds'> & {
  rewriting?: readonly PendingTransform[]
}

export interface CanvasCardContent {
  caption: string
  question?: string
  /** The pictures sent with the question (T147). */
  pictures?: ImageAttachment[]
  answer: string
  expansions: ExpansionNode[]
  highlights?: TextHighlight[]
  marks?: GuidanceMark[]
  /** The answer's title in about ten words, from the guidance pass (T83). */
  title?: string
  status: CanvasCardStatus
  failure?: string
  /** A passage is being rewritten: `waiting` for its first words, then `writing` them in place. */
  rewriting?: 'waiting' | 'writing'
}

/** The turns with this answer's rewrites so far in place, and how far they are. */
function rewritten(
  canvas: CanvasContentSource,
  turnId: number,
  expansionId?: number
): { turns: Turn[]; state: Pick<CanvasCardContent, 'rewriting'> } {
  const own = (canvas.rewriting ?? []).filter(
    ({ target }) => target.turnId === turnId && target.parentExpansionId === expansionId
  )
  if (own.length === 0) return { turns: canvas.turns, state: {} }
  const turns = previewTransforms(canvas.turns, own)
  return { turns, state: { rewriting: turns === canvas.turns ? 'waiting' : 'writing' } }
}

/** Reads the status and text a card should show from its turn or expansion. */
export function cardContent(card: CanvasCard, canvas: CanvasContentSource): CanvasCardContent {
  if (card.kind === 'note')
    return { caption: '', answer: card.text, expansions: NO_EXPANSIONS, status: 'done' }
  if (card.kind === 'page') {
    const turn = canvas.turns.find((item) => item.id === card.turnId)
    return {
      caption: card.title || card.url,
      answer: turn?.content ?? '',
      expansions: turn?.expansions ?? NO_EXPANSIONS,
      highlights: turn?.highlights,
      status: 'done'
    }
  }
  if (card.kind === 'message') {
    const user = canvas.turns.find((turn) => turn.id === card.userTurnId)
    const { turns, state } = rewritten(canvas, card.turnId)
    const turn = turns.find((item) => item.id === card.turnId)
    const content = turn?.content ?? ''
    const streaming = canvas.streamingTurnIds.has(card.turnId)
    const blank = content.trim() === ''
    const failed = !streaming && (turn?.error === true || blank)
    return {
      caption: user?.content ?? '',
      ...(user?.attachments?.length ? { pictures: user.attachments } : {}),
      answer: content,
      expansions: turn?.expansions ?? NO_EXPANSIONS,
      highlights: turn?.highlights,
      marks: turn?.marks,
      // A visual the model added came with its name, so none is asked for.
      title: turn?.title ?? (card.visual ? user?.content : undefined),
      status: streaming ? 'streaming' : failed ? 'failed' : 'done',
      ...state,
      ...(failed ? { failure: blank ? 'Stopped before an answer.' : content } : {})
    }
  }
  const { turns, state } = rewritten(canvas, card.turnId, card.expansionId)
  const node = findExpansionInTurns(turns, card.expansionId)?.node
  return {
    caption: flattenMarkdown(node?.originalText ?? ''),
    ...(node?.prompt?.trim() ? { question: node.prompt.trim() } : {}),
    ...(node?.attachments?.length ? { pictures: node.attachments } : {}),
    answer: node?.answer ?? '',
    expansions: node?.children ?? NO_EXPANSIONS,
    highlights: node?.highlights,
    marks: node?.marks,
    title: node?.title,
    status: node?.status === 'loading' ? 'streaming' : node?.status === 'error' ? 'failed' : 'done',
    ...state,
    ...(node?.status === 'error' ? { failure: node.error ?? 'The answer failed.' } : {})
  }
}
