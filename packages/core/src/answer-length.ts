/**
 * Length presets (T86, *Convenient Interaction of Canvas*: "we should prepare three prompt presets
 * (other than the default empty one) that inform the expected length to the model, and in number
 * of sentences plus some adjective"). None is the default, and then the model chooses, as the essay
 * "Word Limit and Model Response" still holds. A preset is stored on the user turn or expansion that
 * asked, and only the request for that answer carries it: earlier turns are replayed as they were,
 * so a provider's prompt cache still serves the prefix.
 */
import type { ProviderMessage } from './messages'
import type { ExpansionNode } from './rich-text'
import { buildAnswerLengthInstruction } from './prompts'
import type { AnswerLength } from './prompts'

export type { AnswerLength } from './prompts'
export { ANSWER_LENGTH_PRESETS } from './prompts'

export const ANSWER_LENGTHS: readonly AnswerLength[] = ['brief', 'standard', 'detailed']

/** The four a new card is asked with, shortest first; none, the last, lets the model choose. */
export const ANSWER_LENGTH_STEPS: ReadonlyArray<AnswerLength | undefined> = [
  ...ANSWER_LENGTHS,
  undefined
]

/** The next of the four longer (1) or shorter (-1); the same one at either end. */
export function steppedAnswerLength(
  length: AnswerLength | undefined,
  direction: -1 | 1
): AnswerLength | undefined {
  const at = ANSWER_LENGTH_STEPS.indexOf(length) + direction
  return ANSWER_LENGTH_STEPS[Math.min(Math.max(at, 0), ANSWER_LENGTH_STEPS.length - 1)]
}

/** A stored or sent preset, or undefined when it is not one. */
export function soundAnswerLength(value: unknown): AnswerLength | undefined {
  return ANSWER_LENGTHS.find((length) => length === value)
}

/**
 * The preset a key chooses in a composer or the expand field: Alt+1, Alt+2, Alt+3, and Alt+0 for
 * none (`null`). `undefined` when the key is not one of them. Read by `code`, so a keyboard layout
 * that types another character with Alt still works.
 */
export function answerLengthFromKey(e: {
  key: string
  code?: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): AnswerLength | null | undefined {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return undefined
  const digit = /^Digit([0-3])$/.exec(e.code ?? '')?.[1] ?? /^[0-3]$/.exec(e.key)?.[0]
  if (digit === undefined) return undefined
  return digit === '0' ? null : ANSWER_LENGTHS[Number(digit) - 1]
}

/**
 * `messages` with `note` under the last user message, the one being answered; the same messages
 * when there is none. Request time only: a stored turn never carries it.
 */
export function appendToQuestion(messages: ProviderMessage[], note: string): ProviderMessage[] {
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (index < 0) return messages
  return messages.map((message, i) =>
    i === index ? { ...message, content: `${message.content}\n\n${note}` } : message
  )
}

/**
 * `messages` with the preset's instruction added to the message being answered; the same
 * messages when there is no preset.
 */
export function withAnswerLength(
  messages: ProviderMessage[],
  length: AnswerLength | undefined
): ProviderMessage[] {
  return length ? appendToQuestion(messages, buildAnswerLengthInstruction(length)) : messages
}

function soundNodeLengths(nodes: ExpansionNode[]): ExpansionNode[] {
  return nodes.map((node) => {
    const rest: ExpansionNode = { ...node, children: soundNodeLengths(node.children) }
    const length = soundAnswerLength(node.answerLength)
    delete rest.answerLength
    return length ? { ...rest, answerLength: length } : rest
  })
}

/** Stored turns with every `answerLength` that is not a preset dropped (load boundary). */
export function soundTurnAnswerLengths<
  T extends { answerLength?: AnswerLength; expansions: ExpansionNode[] }
>(turns: T[]): T[] {
  return turns.map((turn) => {
    const rest: T = { ...turn, expansions: soundNodeLengths(turn.expansions) }
    const length = soundAnswerLength(turn.answerLength)
    delete rest.answerLength
    return length ? { ...rest, answerLength: length } : rest
  })
}
