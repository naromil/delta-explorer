import { describe, expect, it } from 'vitest'
import type { Turn } from '../src/conversation'
import { insertExpansionInTurns, updateExpansion } from '../src/rich-text'
import { isVisualAnswer, visualExpansionIds } from '../src/visual-answer'

const GRAPH = '```graph\ny = x^2\n```'

describe('an answer that is a visual', () => {
  it('is one diagram block, alone or with a caption', () => {
    expect(isVisualAnswer(GRAPH)).toBe(true)
    expect(isVisualAnswer(`${GRAPH}\n\nThe curve turns at the origin.`)).toBe(true)
    expect(isVisualAnswer('~~~scene\ncircle (0, 0) 1\n~~~')).toBe(true)
  })

  it('is not an explanation holding a diagram, several diagrams, code or plain text', () => {
    const words = Array.from({ length: 60 }, () => 'word').join(' ')
    expect(isVisualAnswer(`${words}\n\n${GRAPH}`)).toBe(false)
    expect(isVisualAnswer(`${GRAPH}\n\n${GRAPH}`)).toBe(false)
    expect(isVisualAnswer(`${GRAPH}\n\n\`\`\`python\nprint(1)\n\`\`\``)).toBe(false)
    expect(isVisualAnswer('```text\n[0] ---> [1]\n```')).toBe(false)
    expect(isVisualAnswer('A parabola.')).toBe(false)
    // Still being written: the block has no end yet.
    expect(isVisualAnswer('```graph\ny = x^2')).toBe(false)
  })
})

describe('expansions whose answer is a visual', () => {
  const turn: Turn = { id: 2, role: 'assistant', content: 'A parabola opens up.', expansions: [] }
  const asked = insertExpansionInTurns([turn], 2, { start: 2, end: 10 }, 7, 'draw it')
  const turns = asked.ok ? asked.turns : []
  const answered = (answer: string, status: 'loading' | 'done'): Turn[] =>
    updateExpansion(turns, 7, { answer, status })

  it('are found once their answer is whole', () => {
    expect(asked.ok).toBe(true)
    expect([...visualExpansionIds(answered(GRAPH, 'loading'))]).toEqual([])
    expect([...visualExpansionIds(answered(GRAPH, 'done'))]).toEqual([7])
    expect([...visualExpansionIds(answered('A curve.', 'done'))]).toEqual([])
  })
})
