/**
 * Words as a reader counts them. Chinese and Japanese put no spaces between words, so splitting
 * on whitespace would make a whole sentence of theirs one word. Their characters count one word
 * per two (about a word's length there); every other script counts by whitespace.
 */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu

export function readerWordCount(text: string): number {
  let unspaced = 0
  const spaced = text.replace(UNSPACED, () => {
    unspaced += 1
    return ' '
  })
  const words = spaced.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
  return words + Math.ceil(unspaced / 2)
}

/** Sentence-ending punctuation of scripts that write it full width, with no space after it. */
export const FULL_WIDTH_SENTENCE_END = /[。！？；：]/
