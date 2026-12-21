/**
 * Expansions whose answer is a visual (*Convenient Interaction of Canvas*: "an expansion prompt
 * asking for visuals to turn itself into a visual card completely so we can see it directly"). It
 * is read from the answer rather than kept on the card, so an answer asked again, transformed or
 * undone is always what it says now. The board shows such a card whole beside the one it expands,
 * as it does a visual the model added.
 */
import type { Turn } from './conversation'
import type { VisualBlockKind } from './prompts'
import { VISUAL_BLOCK_SYNTAX } from './prompts'
import type { ExpansionNode } from './rich-text'
import { readerWordCount } from './words'

/** Past this many words beside its diagram, an answer is an explanation with a visual in it. */
const CAPTION_WORDS = 40

const FENCED_BLOCK = /^ {0,3}(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^ {0,3}\1[`~]*[ \t]*$/gm

export function isVisualLanguage(language: string | undefined): language is VisualBlockKind {
  return language !== undefined && Object.hasOwn(VISUAL_BLOCK_SYNTAX, language)
}

/** One diagram block and at most a caption. */
export function isVisualAnswer(answer: string): boolean {
  let visuals = 0
  let others = 0
  const around = answer.replace(FENCED_BLOCK, (_block, _fence, info: string) => {
    if (isVisualLanguage(info.trim().split(/\s+/)[0])) visuals += 1
    else others += 1
    return '\n'
  })
  return visuals === 1 && others === 0 && readerWordCount(around) <= CAPTION_WORDS
}

// Nodes are never changed in place, so each finished answer is read once.
const answered = new WeakMap<ExpansionNode, boolean>()

function isVisualNode(node: ExpansionNode): boolean {
  if (node.status !== 'done') return false
  const known = answered.get(node)
  if (known !== undefined) return known
  const visual = isVisualAnswer(node.answer)
  answered.set(node, visual)
  return visual
}

/** The ids of every expansion, nested ones too, whose finished answer is a visual. */
export function visualExpansionIds(turns: readonly Turn[]): Set<number> {
  const found = new Set<number>()
  const walk = (nodes: readonly ExpansionNode[]): void => {
    for (const node of nodes) {
      if (isVisualNode(node)) found.add(node.id)
      walk(node.children)
    }
  }
  for (const turn of turns) walk(turn.expansions)
  return found
}
