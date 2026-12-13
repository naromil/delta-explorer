import { describe, expect, it } from 'vitest'
import { transformRange } from '../src/lib/markdown'

const at = (source: string, from: string, to: string): { start: number; end: number } => {
  const start = source.indexOf(from)
  const end = source.indexOf(to) + to.length
  return { start, end }
}

describe('transformRange', () => {
  it('keeps a selection inside one paragraph, widened over emphasis it cuts', () => {
    const source = 'Alpha **beta gamma** delta.'
    expect(transformRange(source, at(source, 'Alpha', 'Alpha'))).toEqual(
      at(source, 'Alpha', 'Alpha')
    )
    expect(transformRange(source, at(source, 'Alpha', 'beta'))).toEqual(
      at(source, 'Alpha', 'gamma**')
    )
  })

  it('widens a selection across paragraphs to the whole paragraphs', () => {
    const source = 'First one here.\n\nSecond one here.\n\nThird.'
    expect(transformRange(source, at(source, 'one here.', 'Second'))).toEqual(
      at(source, 'First', 'Second one here.')
    )
  })

  it('takes whole list items inside one list, and whole rows of a table', () => {
    const list = 'Intro.\n\n- one item\n- two item\n- three item'
    expect(transformRange(list, at(list, 'item', 'two'))).toEqual(
      at(list, '- one item', 'two item')
    )
    const table = '| a | b |\n| - | - |\n| c | d |\n| e | f |'
    expect(transformRange(table, at(table, 'c', 'd'))).toEqual(at(table, '| c', 'd |'))
  })

  it('takes a list whole when the selection also covers a paragraph', () => {
    const source = 'Intro text.\n\n- one\n- two'
    expect(transformRange(source, at(source, 'text', 'one'))).toEqual(at(source, 'Intro', '- two'))
  })

  it('refuses an empty range', () => {
    expect(transformRange('Text.', { start: 2, end: 2 })).toBeNull()
  })
})
