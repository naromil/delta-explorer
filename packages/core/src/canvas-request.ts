/**
 * What a canvas card sends to the model.
 *
 * A message sends its session (the `parentId` chain, a page's text first when the session
 * starts on one), the cards it was asked about and what is linked into its branch. None of that
 * is stored in a turn. The model chooses the length unless one was chosen for the answer or, on the
 * free board, the card's size sets it (`words`, `card-words.ts`). An expansion is a follow-up
 * branching from the card that holds its term; on a page, the page itself is the context.
 */
import type { AnswerLength } from './answer-length'
import type { ImageAttachment } from './attachments'
import { withAnswerLength } from './answer-length'
import { withCardWords } from './card-words'
import type { CanvasCard, CanvasLink, CanvasMessageCard, CanvasPageCard } from './canvas'
import { turnOwnerCard, turnsThroughCard, withCanvasContext, withCanvasSources } from './canvas'
import { requestContext } from './canvas-context'
import { addedCardHistory, spawnDistances } from './canvas-spawn'
import { guidanceHistory } from './guidance'
import { sourceExcerpts } from './canvas-selection'
import type { ProviderMessage, Turn } from './conversation'
import { serializeForChat } from './conversation'
import { buildExpandRequest, questionMessage } from './expand-prompt'
import {
  buildExpandAncestorQuestion,
  buildExpandPromptedInstruction,
  buildExpandUserInstruction,
  buildCanvasAddedCardsNote,
  buildGuidanceHistoryNote,
  buildCanvasSpawnNote,
  buildPageCanvasContextMessage,
  getSystemPrompt
} from './prompts'
import type { ExpansionTarget } from './rich-text'
import { expansionMessageInput, expansionPath } from './rich-text'

const ROLE = 'chat'

/**
 * Adds where a card beside `cardId` would land on each side to the newest user message, at
 * request time only like the canvas notes, for the canvas tools and the guidance pass (T57).
 */
export function withSpawnDistances(
  messages: ProviderMessage[],
  cards: CanvasCard[],
  cardId: string
): ProviderMessage[] {
  const card = cards.find((item) => item.id === cardId)
  const distances = spawnDistances(cards, cardId)
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (!card || !distances || index < 0) return messages
  const note = buildCanvasSpawnNote(card.rect, distances)
  return messages.map((message, i) =>
    i === index ? { ...message, content: `${message.content}\n\n${note}` } : message
  )
}

/**
 * Adds how the user has treated the cards the model added on this canvas to the newest user
 * message, at request time only, for the judgement of whether to add another (T78).
 */
export function withAddedCardHistory(
  messages: ProviderMessage[],
  cards: CanvasCard[],
  turns: Turn[],
  cardId: string
): ProviderMessage[] {
  const note = buildCanvasAddedCardsNote(addedCardHistory(cards, turns, cardId))
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (!note || index < 0) return messages
  return messages.map((message, i) =>
    i === index ? { ...message, content: `${message.content}\n\n${note}` } : message
  )
}

/**
 * Adds how the user answered the marks of this canvas to the newest user message, at request
 * time only, for the guidance pass: a mark they silenced is heard at once, not after the dream.
 */
export function withGuidanceHistory(messages: ProviderMessage[], turns: Turn[]): ProviderMessage[] {
  const note = buildGuidanceHistoryNote(guidanceHistory(turns))
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (!note || index < 0) return messages
  return messages.map((message, i) =>
    i === index ? { ...message, content: `${message.content}\n\n${note}` } : message
  )
}

/** The length chosen for the answer, or else the words its card holds when that sets the length. */
function withLength(
  messages: ProviderMessage[],
  answerLength: AnswerLength | undefined,
  words: number | undefined
): ProviderMessage[] {
  return answerLength ? withAnswerLength(messages, answerLength) : withCardWords(messages, words)
}

/** The messages for a message card's answer; `words` is what the card holds, on the free board. */
export function messageCardRequest(
  cards: CanvasCard[],
  links: CanvasLink[],
  turns: Turn[],
  card: CanvasMessageCard,
  words?: number
): ProviderMessage[] {
  // The answer being written is blank, which serialization leaves out.
  const path = turnsThroughCard(cards, turns, card.id)
  const sources = sourceExcerpts(cards, turns, card.sources ?? [])
  const context = requestContext(cards, links, turns, card.id, card.sources ?? [])
  const asked = turns.find((turn) => turn.id === card.userTurnId)?.answerLength
  return withCanvasContext(
    withCanvasSources(withLength(serializeForChat({ turns: path }, ROLE), asked, words), sources),
    context
  )
}

/** An expansion on a page: the page, the chain of expansions it is nested in, then the question. */
function pageExpandMessages(
  page: CanvasPageCard,
  turn: Turn,
  target: ExpansionTarget,
  prompt: string | undefined,
  attachments: ImageAttachment[] | undefined
): ProviderMessage[] | null {
  const input = expansionMessageInput(turn, target.parentExpansionId, target)
  if (!input) return null
  const ancestors =
    target.parentExpansionId === undefined
      ? []
      : expansionPath(turn.expansions, target.parentExpansionId)
  if (!ancestors) return null
  const messages: ProviderMessage[] = [
    { role: 'system', content: getSystemPrompt(ROLE) },
    {
      role: 'user',
      content: buildPageCanvasContextMessage(turn.content, { title: page.title, url: page.url })
    }
  ]
  ancestors.forEach((node, index) => {
    const question =
      index > 0
        ? buildExpandAncestorQuestion(node.originalText, node.prompt)
        : node.prompt
          ? buildExpandPromptedInstruction(node.originalText, node.prompt)
          : buildExpandUserInstruction(node.originalText)
    messages.push(questionMessage(question, node.attachments))
    messages.push({ role: 'assistant', content: node.answer || '(empty answer)' })
  })
  const question = (prompt ?? '').trim()
  messages.push(
    questionMessage(
      question
        ? buildExpandPromptedInstruction(input.selection, question)
        : buildExpandUserInstruction(input.selection),
      attachments
    )
  )
  return messages
}

/**
 * The messages for an expansion of `target` in `turn`; null when the card holding the turn is
 * gone or the range no longer fits its text.
 */
export function expansionCardRequest(
  cards: CanvasCard[],
  links: CanvasLink[],
  turns: Turn[],
  turn: Turn,
  target: ExpansionTarget,
  prompt: string | undefined,
  answerLength?: AnswerLength,
  words?: number,
  attachments?: ImageAttachment[]
): ProviderMessage[] | null {
  const owner = turnOwnerCard(cards, turn.id)
  if (!owner) return null
  const messages =
    owner.kind === 'page'
      ? pageExpandMessages(owner, turn, target, prompt, attachments)
      : buildExpandRequest(
          { turns: turnsThroughCard(cards, turns, owner.id) },
          turn,
          target.parentExpansionId,
          target,
          ROLE,
          prompt,
          attachments
        )
  if (!messages) return null
  const context = requestContext(cards, links, turns, owner.id)
  return withCanvasContext(withLength(messages, answerLength, words), context)
}
