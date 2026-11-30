import { describe, expect, it } from 'vitest'
import { readerWordCount } from '../src/words'
import { quoteWordCount } from '../src/guidance'
import { isTermSelection } from '../src/prompts'

describe('readerWordCount', () => {
  it('counts spaced scripts by whitespace, punctuation-only tokens left out', () => {
    expect(readerWordCount('the light reactions — in the thylakoid')).toBe(6)
    expect(readerWordCount('  ')).toBe(0)
  })

  it('counts Chinese and Japanese, which have no spaces, by two characters a word', () => {
    expect(readerWordCount('光合作用')).toBe(2)
    expect(readerWordCount('光合作用在叶绿体中进行。')).toBe(6)
    expect(readerWordCount('ミトコンドリア')).toBe(4)
    expect(readerWordCount('DNA复制')).toBe(2)
  })
})

describe('the CJK caps', () => {
  it('a three-sentence Chinese quote is no short phrase (T52)', () => {
    const quote =
      '光合作用在叶绿体中进行，并产生氧气。暗反应在基质中发生，消耗二氧化碳。两者通过ATP和NADPH相连。'
    expect(quoteWordCount(quote)).toBeGreaterThan(12)
    expect(quoteWordCount('叶绿体的类囊体膜')).toBeLessThanOrEqual(8)
  })

  it('a Chinese sentence gets an explanation, a Chinese term a definition', () => {
    expect(isTermSelection('光合作用')).toBe(true)
    expect(isTermSelection('光合作用在叶绿体中进行')).toBe(false)
    expect(isTermSelection('它失败了。')).toBe(false)
    expect(isTermSelection('为什么？')).toBe(false)
  })
})
