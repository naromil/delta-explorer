import { describe, expect, it } from 'vitest'
import type { Turn } from '../src/conversation'
import { migrateConversationRecord } from '../src/conversation'
import type { ConversationRecord } from '../src/conversation'
import { buildTransformInstruction, TRANSFORM_DEFAULT_INSTRUCTION } from '../src/prompts'
import type { ExpansionNode, GuidanceMark } from '../src/rich-text'
import {
  parseTransformReply,
  partialTransformText,
  previewTransforms,
  redoTransformInTurns,
  transformInTurns,
  transformLosses,
  transformNotesIn,
  transformRequest,
  undoTransformInTurns
} from '../src/transform'

const SOURCE = 'One two three.\n\nFour five six.\n\nSeven eight nine.'
// "two" 4–7, "Four five six." 16–30, "eight" 38–43

const node = (overrides: Partial<ExpansionNode> = {}): ExpansionNode => ({
  id: 1,
  start: 4,
  end: 7,
  originalText: 'two',
  answer: 'Two is a number.',
  status: 'done',
  folded: true,
  children: [],
  ...overrides
})

const mark = (start: number, end: number): GuidanceMark => ({
  start,
  end,
  kind: 'gray-area',
  question: 'What else?',
  status: 'open'
})

const answer = (overrides: Partial<Turn> = {}): Turn => ({
  id: 2,
  role: 'assistant',
  content: SOURCE,
  expansions: [node(), node({ id: 2, start: 38, end: 43, originalText: 'eight' })],
  ...overrides
})

const middle = { turnId: 2, start: 16, end: 30 }

describe('transformInTurns', () => {
  it('replaces the passage and shifts what follows', () => {
    const turns = [answer({ marks: [mark(38, 43)], highlights: [{ start: 38, end: 48 }] })]
    const applied = transformInTurns(turns, middle, 'Four five six.', 'Four.', '')
    expect(applied).not.toBeNull()
    const turn = applied!.turns[0]
    expect(turn.content).toBe('One two three.\n\nFour.\n\nSeven eight nine.')
    const eight = turn.content.indexOf('eight')
    expect(turn.expansions.map((item) => [item.id, item.start, item.end])).toEqual([
      [1, 4, 7],
      [2, eight, eight + 5]
    ])
    expect(turn.marks).toEqual([mark(eight, eight + 5)])
    expect(turn.highlights).toEqual([{ start: eight, end: eight + 10 }])
    expect(turn.transforms).toEqual([{ passage: 'Four five six.', instruction: '' }])
  })

  it('drops expansions and marks inside the passage and cuts highlights at its edges', () => {
    const turns = [
      answer({
        expansions: [node({ id: 3, start: 21, end: 25, originalText: 'five' }), node()],
        marks: [mark(16, 20)],
        highlights: [{ start: 10, end: 20 }]
      })
    ]
    expect(transformLosses(turns, middle)).toEqual({ expansions: 1, marks: 1, highlights: 1 })
    const applied = transformInTurns(turns, middle, 'Four five six.', 'Many.', 'shorter')
    const turn = applied!.turns[0]
    expect(turn.expansions.map((item) => item.id)).toEqual([1])
    expect(turn.marks).toEqual([])
    expect(turn.highlights).toEqual([{ start: 10, end: 16 }])
    expect(applied!.record.removedNodes.map((item) => item.id)).toEqual([3])
    expect(applied!.record.removedHighlights).toEqual([{ start: 16, end: 20 }])
  })

  it('removes a passage with an empty replacement', () => {
    const applied = transformInTurns([answer()], middle, 'Four five six.', '', 'remove it')
    expect(applied!.turns[0].content).toBe('One two three.\n\n\n\nSeven eight nine.')
  })

  it('works inside an expansion answer', () => {
    const turns = [answer({ expansions: [node()] })]
    const applied = transformInTurns(
      turns,
      { turnId: 2, parentExpansionId: 1, start: 0, end: 3 },
      'Two',
      'The word two',
      ''
    )
    const inner = applied!.turns[0].expansions[0]
    expect(inner.answer).toBe('The word two is a number.')
    expect(inner.transforms).toEqual([{ passage: 'Two', instruction: '' }])
    expect(applied!.turns[0].content).toBe(SOURCE)
  })

  it('refuses a passage that is no longer there', () => {
    expect(transformInTurns([answer()], middle, 'Changed text.', 'x', '')).toBeNull()
    expect(transformInTurns([answer()], { ...middle, turnId: 9 }, 'Four five six.', 'x', '')).toBe(
      null
    )
  })
})

describe('undoTransformInTurns and redoTransformInTurns', () => {
  it('puts the passage back with what went with it, and does it again', () => {
    const before = [
      answer({
        expansions: [node({ id: 3, start: 21, end: 25, originalText: 'five' }), node()],
        marks: [mark(16, 20), mark(38, 43)],
        highlights: [{ start: 10, end: 20 }]
      })
    ]
    const applied = transformInTurns(before, middle, 'Four five six.', 'Many.', '')!
    const undone = undoTransformInTurns(applied.turns, applied.record)
    expect(undone).not.toBeNull()
    const turn = undone![0]
    expect(turn.content).toBe(SOURCE)
    expect(turn.expansions.map((item) => [item.id, item.start])).toEqual([
      [1, 4],
      [3, 21]
    ])
    expect(turn.marks).toEqual([mark(16, 20), mark(38, 43)])
    expect(turn.highlights).toEqual([{ start: 10, end: 20 }])
    expect(turn.transforms).toBeUndefined()

    const redone = redoTransformInTurns(undone!, applied.record)
    expect(redone!.turns[0].content).toBe(applied.turns[0].content)
  })

  it('refuses once the replacement changed or was expanded on', () => {
    const applied = transformInTurns([answer()], middle, 'Four five six.', 'Many.', '')!
    const edited = [
      { ...applied.turns[0], content: applied.turns[0].content.replace('Many', 'Lot') }
    ]
    expect(undoTransformInTurns(edited, applied.record)).toBeNull()
    const expanded = [
      {
        ...applied.turns[0],
        expansions: [
          ...applied.turns[0].expansions,
          node({ id: 9, start: 16, end: 20, originalText: 'Many' })
        ]
      }
    ]
    expect(undoTransformInTurns(expanded, applied.record)).toBeNull()
  })
})

describe('parseTransformReply', () => {
  it('keeps the passage whitespace, unwraps a fence and reads a removal', () => {
    expect(parseTransformReply('  Shorter.  ', ' Long text.\n')).toBe(' Shorter.\n')
    expect(parseTransformReply('```markdown\n- a\n- b\n```', '- one\n- two')).toBe('- a\n- b')
    expect(parseTransformReply('```js\nx()\n```', '```js\nf()\n```')).toBe('```js\nx()\n```')
    expect(parseTransformReply('[[removed]]', 'Text.')).toBe('')
    expect(parseTransformReply('   ', 'Text.')).toBeNull()
  })
})

describe('a rewrite while it is written (T98)', () => {
  it('shows words as they come, and waits on a removal or a fence around the reply', () => {
    expect(partialTransformText('Short', ' Long text.\n')).toBe(' Short\n')
    expect(partialTransformText('', 'Text.')).toBeNull()
    expect(partialTransformText('[[rem', 'Text.')).toBeNull()
    expect(partialTransformText('[[removed]]', 'Text.')).toBeNull()
    expect(partialTransformText('``', 'Text.')).toBeNull()
    expect(partialTransformText('```markdown\n- a', '- one')).toBeNull()
    expect(partialTransformText('`x` is', 'Text.')).toBe('`x` is')
    expect(partialTransformText('```js\nx(', '```js\nf()\n```')).toBe('```js\nx(')
  })

  it('stands in the answer without changing it, and only where the passage still is', () => {
    const turns = [answer()]
    const pending = {
      id: 'r',
      target: { turnId: turns[0].id, start: 16, end: 30 },
      passage: 'Four five six.',
      instruction: '',
      text: 'Four'
    }
    expect(previewTransforms(turns, [pending])[0].content).toBe(
      'One two three.\n\nFour\n\nSeven eight nine.'
    )
    expect(turns[0].content).toBe(SOURCE)
    expect(previewTransforms(turns, [{ ...pending, text: null }])).toBe(turns)
    expect(previewTransforms(turns, [{ ...pending, passage: 'Gone.' }])).toBe(turns)
  })
})

describe('buildTransformInstruction', () => {
  it('stands in simplify for a blank instruction and quotes the passage', () => {
    const text = buildTransformInstruction('Some **bold** text', '  ', [])
    expect(text).toContain(TRANSFORM_DEFAULT_INSTRUCTION)
    expect(text).toContain('<passage>\nSome **bold** text\n</passage>')
    expect(text).not.toContain('notes about the user')
    const noted = buildTransformInstruction('x', 'as a list', [{ path: 'index.md', content: 'A' }])
    expect(noted).toContain('Their instruction: as a list')
    expect(noted).toContain('Current index.md:\nA')
  })
})

describe('stored transform notes', () => {
  it('are sounded on load and collected for the curator', () => {
    const record = {
      id: 'c1',
      title: 't',
      createdAt: '2026-12-13T00:00:00.000Z',
      updatedAt: '2026-12-13T00:00:00.000Z',
      source: 'chat',
      state: {
        turns: [
          answer({
            transforms: [{ passage: 'p', instruction: 'shorter' }, { bad: 1 }] as never,
            expansions: [node({ transforms: [{ passage: 'q', instruction: '' }] })]
          })
        ]
      }
    } as unknown as ConversationRecord
    const turn = migrateConversationRecord(record).state.turns[0]
    expect(turn.transforms).toEqual([{ passage: 'p', instruction: 'shorter' }])
    expect(transformNotesIn(turn)).toEqual([
      { passage: 'p', instruction: 'shorter' },
      { passage: 'q', instruction: '' }
    ])
  })
})

describe('transformRequest', () => {
  it('sends the passage with the text on either side', () => {
    const request = transformRequest([], SOURCE, { start: 16, end: 29 }, 'x')
    expect(request.passage).toBe('Four five six')
    expect(request.before).toBe('One two three.\n\n')
    expect(request.after).toBe('.\n\nSeven eight nine.')
    expect(buildTransformInstruction('p', '', [], request)).toContain(
      '<after>\n.\n\nSeven eight nine.\n</after>'
    )
  })
})
