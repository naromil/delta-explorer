import type { CanvasCard } from '@delta/core/canvas'
import type { ExpansionNode, GuidanceMark, TextHighlight } from '@delta/core/rich-text'
import { findExpansionInTurns, flattenMarkdown } from '@delta/core/rich-text'
import type { useCanvas } from './useCanvas'
import type { CanvasCardStatus } from './CanvasCardView'

type CanvasContentSource = Pick<ReturnType<typeof useCanvas>, 'turns' | 'streamingTurnIds'>

export interface CanvasCardContent {
  caption: string
  question?: string
  answer: string
  expansions: ExpansionNode[]
  highlights?: TextHighlight[]
  marks?: GuidanceMark[]
  /** The answer's 40–80-word summary from the guidance pass (T80). */
  summary?: string
  status: CanvasCardStatus
  failure?: string
}

/** Reads the status and text a card should show from its turn or expansion. */
export function cardContent(card: CanvasCard, canvas: CanvasContentSource): CanvasCardContent {
  if (card.kind === 'note')
    return { caption: '', answer: card.text, expansions: [], status: 'done' }
  if (card.kind === 'page') {
    const turn = canvas.turns.find((item) => item.id === card.turnId)
    return {
      caption: card.title || card.url,
      answer: turn?.content ?? '',
      expansions: turn?.expansions ?? [],
      highlights: turn?.highlights,
      status: 'done'
    }
  }
  if (card.kind === 'message') {
    const user = canvas.turns.find((turn) => turn.id === card.userTurnId)
    const turn = canvas.turns.find((item) => item.id === card.turnId)
    const content = turn?.content ?? ''
    const streaming = canvas.streamingTurnIds.has(card.turnId)
    const blank = content.trim() === ''
    const failed = !streaming && (turn?.error === true || blank)
    return {
      caption: user?.content ?? '',
      answer: content,
      expansions: turn?.expansions ?? [],
      highlights: turn?.highlights,
      marks: turn?.marks,
      summary: turn?.summary,
      status: streaming ? 'streaming' : failed ? 'failed' : 'done',
      ...(failed ? { failure: blank ? 'Stopped before an answer.' : content } : {})
    }
  }
  const node = findExpansionInTurns(canvas.turns, card.expansionId)?.node
  return {
    caption: flattenMarkdown(node?.originalText ?? ''),
    ...(node?.prompt?.trim() ? { question: node.prompt.trim() } : {}),
    answer: node?.answer ?? '',
    expansions: node?.children ?? [],
    highlights: node?.highlights,
    marks: node?.marks,
    summary: node?.summary,
    status: node?.status === 'loading' ? 'streaming' : node?.status === 'error' ? 'failed' : 'done',
    ...(node?.status === 'error' ? { failure: node.error ?? 'The answer failed.' } : {})
  }
}
