import type { ExpansionNode } from '@delta/core/rich-text'
import { OriginalText } from '../conversation/ExpansionFrame'
import Markdown from '../conversation/Markdown'
import type { RenderExpansion } from '../conversation/Markdown'

const noop = (): void => {}

/**
 * A board term's words (T120): the terms inside it are drawn inside it, each by
 * `renderExpansion` as the card draws its own, so each still opens its expansion. Display only:
 * a selection edge inside a term counts as the term's edge (`data-term-start`).
 */
export function TermText({
  node,
  inside,
  renderExpansion
}: {
  node: ExpansionNode
  inside: ExpansionNode[]
  renderExpansion: RenderExpansion
}): React.JSX.Element {
  if (inside.length === 0) return <OriginalText text={node.originalText} />
  return (
    <Markdown
      source={node.originalText}
      expansions={inside}
      inline
      anchored={false}
      onFold={noop}
      onUnfold={noop}
      renderExpansion={renderExpansion}
    />
  )
}
