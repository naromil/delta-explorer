/**
 * How many words a card on the free board holds (T149; the user, 2026-12-23: "carry back the strict
 * word limit that suits the card size"). There a card's size is drawn by hand, and that size is the
 * length of its answer; the linear board has presets instead (`answer-length.ts`). A length chosen
 * for the answer, by the user or by the model for a card it adds, goes before the card's size.
 *
 * The numbers mirror the free board's card in `ui/styles/canvas.css`. The card still fits its
 * height to the answer afterwards, so they only have to get the model close.
 */
import type { CanvasCard, CanvasRect } from './canvas'
import { DEFAULT_EXPANSION_SIZE, FREE_MESSAGE_SIZE, openCardSize } from './canvas'
import { appendToQuestion } from './answer-length'
import type { ProviderMessage } from './messages'
import { buildCardWordsInstruction } from './prompts'

/** The body text a card is set in, which the text size setting and the platform's font decide. */
export interface CardText {
  /** Average width of a character of ordinary prose, in pixels. */
  charWidth: number
  lineHeight: number
}

/** 14 px text when the renderer has not measured its real font. */
export const DEFAULT_CARD_TEXT: CardText = { charWidth: 7, lineHeight: 22 }

type Size = Pick<CanvasRect, 'w' | 'h'>

/** The title bar with a title of one line, its borders and the card's. */
const TITLE_BAR = 41
/** Padding above and below the body's text. */
const BODY_PADDING_Y = 36
/** The body's padding and the room kept for a scrollbar, and the card's borders. */
const BODY_INSET_X = 34
/** Under the question, which opens the body in two lines at most: its margin, padding and rule. */
const QUESTION_FOOT = 19
const QUESTION_MAX_LINES = 2
const PARAGRAPH_GAP = 8
const CHARS_PER_WORD = 5.9
const WORDS_PER_PARAGRAPH = 45
/** A wrapped word leaves the end of each line empty, and a paragraph ends part way along one. */
const CHARS_LOST_PER_LINE = 2.5
const LINES_LOST_PER_PARAGRAPH = 0.5
/** Few enough for the smallest card, and still an answer. */
const MIN_CARD_WORDS = 10

/** The pictures sent with a question, one row under it (`.canvas-card-pictures`), and its margin. */
const PICTURES_ROW = 106

/** What a card of this size has left for words when pictures were sent with its question. */
export function besidePictures(size: Size, pictures: number): Size {
  return pictures > 0 ? { w: size.w, h: size.h - PICTURES_ROW } : size
}

/** Roughly how many words of an answer fit in a card of this size, below a question this long. */
export function estimateWords(
  size: Size,
  questionChars = 0,
  { charWidth, lineHeight }: CardText = DEFAULT_CARD_TEXT
): number {
  const lineChars = Math.max(
    Math.max(size.w - BODY_INSET_X, 0) / charWidth - CHARS_LOST_PER_LINE,
    1
  )
  const questionLines = Math.min(Math.ceil(questionChars / lineChars), QUESTION_MAX_LINES)
  const question = questionLines === 0 ? 0 : questionLines * lineHeight + QUESTION_FOOT
  const lines = Math.max(size.h - TITLE_BAR - BODY_PADDING_Y - question, 0) / lineHeight
  const paragraphLines =
    (WORDS_PER_PARAGRAPH * CHARS_PER_WORD) / lineChars +
    LINES_LOST_PER_PARAGRAPH +
    PARAGRAPH_GAP / lineHeight
  const words = (lines / paragraphLines) * WORDS_PER_PARAGRAPH
  return Math.max(Math.round(words / 5) * 5, MIN_CARD_WORDS)
}

/**
 * The size a card's answer is asked for: its width, and the height the user gave it
 * (`drawnHeight`), not the one it was fitted to since, or asking again would ask for the length of
 * the last answer. A card without one, from the linear board or from before, gets at least the
 * height a click gives it.
 */
export function answerRoom(card: CanvasCard): Size {
  const { w, h } = openCardSize(card)
  if (card.kind !== 'message' && card.kind !== 'expansion') return { w, h }
  const usual = card.kind === 'message' ? FREE_MESSAGE_SIZE.h : DEFAULT_EXPANSION_SIZE.h
  return { w, h: card.drawnHeight ?? Math.max(h, usual) }
}

/** `messages` with the number of words the card holds stated on the message being answered. */
export function withCardWords(
  messages: ProviderMessage[],
  words: number | undefined
): ProviderMessage[] {
  return words === undefined
    ? messages
    : appendToQuestion(messages, buildCardWordsInstruction(words))
}
