import { describe, expect, it } from 'vitest'
import { cardHeightAt } from '../src/canvas/board-helpers'

/** Enough of an element to be measured: inline styles, every write of them kept, and fixed sizes. */
function fakeElement(
  sizes: Record<string, number>,
  inside: Record<string, object> = {}
): { el: HTMLElement; styles: Map<string, string>; writes: string[] } {
  const styles = new Map<string, string>()
  const writes: string[] = []
  const style = {
    getPropertyValue: (name: string) => styles.get(name) ?? '',
    setProperty: (name: string, value: string) => {
      writes.push(name)
      if (value === '') styles.delete(name)
      else styles.set(name, value)
    }
  }
  const querySelector = (selector: string): object | null => inside[selector] ?? null
  return { el: { style, querySelector, ...sizes } as unknown as HTMLElement, styles, writes }
}

describe('cardHeightAt', () => {
  const body = fakeElement(
    { offsetHeight: 0, clientHeight: 0, scrollHeight: 300 },
    { '.message-content': {} }
  )
  const card = fakeElement({ offsetHeight: 42 }, { '.canvas-card-body': body.el })
  const asked: string[] = []
  const board = {
    querySelector: (selector: string) => {
      asked.push(selector)
      return card.el
    }
  } as unknown as HTMLElement

  it('measures on the surface, so a card opening from a title keeps its ease', () => {
    expect(cardHeightAt(board, 'a')?.(480)).toBe(343)
    expect(asked).toEqual(['[data-canvas-card="a"] .canvas-card-surface'])
    expect(card.writes).toContain('width')
    expect([...card.writes, ...body.writes]).not.toContain('transition')
  })

  it('puts every style back', () => {
    expect(card.styles.size + body.styles.size).toBe(0)
  })
})
