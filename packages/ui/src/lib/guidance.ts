/**
 * Where guidance marks may sit and what they sit on, shared by the chat and the canvas. The
 * marks themselves are `@delta/core/guidance`; this adds the renderer's anchoring rule.
 */
import type { GuidanceScope } from '@delta/core/guidance'
import type { ExpansionNode, ExpansionRange, RichTextTurn } from '@delta/core/rich-text'
import { findExpansionInTurns } from '@delta/core/rich-text'
import { anchoredRange, isAnchoredRange } from './markdown'

/** The range an expansion would take for `range` in `source`, or null when none can sit there. */
export function guidanceAnchor(source: string): (range: ExpansionRange) => ExpansionRange | null {
  return (range) => {
    const anchored = anchoredRange(source, range)
    if (!anchored || !isAnchoredRange(source, anchored)) return null
    return { start: anchored.start, end: anchored.end }
  }
}

/** The answer text in `scope` and the expansions already on it; null when it is gone. */
export function guidanceTarget(
  turns: RichTextTurn[],
  scope: GuidanceScope
): { source: string; expansions: ExpansionNode[] } | null {
  const turn = turns.find((item) => item.id === scope.turnId)
  if (!turn) return null
  if (scope.expansionId === undefined) return { source: turn.content, expansions: turn.expansions }
  const node = findExpansionInTurns(turns, scope.expansionId)?.node
  return node ? { source: node.answer, expansions: node.children } : null
}

/** The summary kept on the answer `scope` names (T80), or '' when it has none. */
export function summaryOf(turns: RichTextTurn[], scope: GuidanceScope): string {
  const turn = turns.find((item) => item.id === scope.turnId)
  if (!turn) return ''
  if (scope.expansionId === undefined) return turn.summary ?? ''
  return findExpansionInTurns(turns, scope.expansionId)?.node.summary ?? ''
}
