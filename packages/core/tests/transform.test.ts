import { describe, expect, it } from 'vitest'
import type { Turn } from '../src/conversation'
import { migrateConversationRecord } from '../src/conversation'
import type { ConversationRecord } from '../src/conversation'
import {
  buildTransformInstruction,
  buildTransformToolsNote,
  TRANSFORM_DEFAULT_INSTRUCTION,
  TRANSFORM_UNCHANGED
} from '../src/prompts'
import type { ExpansionNode, GuidanceMark } from '../src/rich-text'
import {
  TRANSFORM_NOTHING_CHANGED,
  onOwnLines,
  parseTransformReply,
  partialTransformText,
  previewTransforms,
  redoTransformInTurns,
  removalRange,
  targetAfter,
  transformDoneNotice,
  transformInTurns,
  transformLosses,
  transformNotesIn,
  transformRequest,
  transformToolsDone,
  transformUnchangedNotice,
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
    expect(applied!.turns[0].content).toBe('One two three.\n\n\nSeven eight nine.')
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

describe('removalRange (T110)', () => {
  const without = (source: string, passage: string): string => {
    const start = source.indexOf(passage)
    const range = removalRange(source, { start, end: start + passage.length })
    return source.slice(0, range.start) + source.slice(range.end)
  }

  it('leaves no marker, emphasis or gap where the passage was all they held', () => {
    expect(without('- a\n- b\n- c', 'b')).toBe('- a\n- c')
    expect(without('- a\n- b\n- c', '- b')).toBe('- a\n- c')
    expect(without('- **Term**\n- c', 'Term')).toBe('- c')
    expect(without('1. a\n2. [ ] b', 'b')).toBe('1. a\n')
    expect(without('One.\n\n## Title\n\nTwo.', 'Title')).toBe('One.\n\n\nTwo.')
    expect(without('|h|\n|-|\n|a|\n|b|', '|a|')).toBe('|h|\n|-|\n|b|')
    expect(without('A **bold** word', 'bold')).toBe('A  word')
  })

  it('takes only the passage when something else stands on its line or hangs from it', () => {
    expect(without('- a and b\n- c', 'and b')).toBe('- a \n- c')
    expect(without('- a\n  - b', 'a')).toBe('- \n  - b')
    expect(without('|a|b|', 'a')).toBe('||b|')
  })

  it('is taken back and done again exactly', () => {
    const content = '- a\n- b\n\n- c'
    const turns = [answer({ content, expansions: [node({ start: 11, end: 12 })] })]
    const applied = transformInTurns(turns, { turnId: 2, start: 6, end: 7 }, 'b', '', 'remove')!
    expect(applied.turns[0].content).toBe('- a\n\n- c')
    expect(applied.turns[0].expansions[0].start).toBe(7)
    const undone = undoTransformInTurns(applied.turns, applied.record)!
    expect(undone[0].content).toBe(content)
    expect(undone[0].expansions).toEqual(turns[0].expansions)
    const redone = redoTransformInTurns(undone, applied.record)!
    expect(redone.turns[0].content).toBe('- a\n\n- c')
  })
})

describe('parseTransformReply', () => {
  it('gives the passage back when the model leaves it as it is (T110)', () => {
    expect(parseTransformReply('[[unchanged]]\n', ' Text.\n')).toBe(' Text.\n')
    expect(partialTransformText('[[unch', 'Text.')).toBeNull()
    expect(partialTransformText('[[unchanged]]', 'Text.')).toBeNull()
  })

  it('keeps the passage whitespace, unwraps a fence and reads a removal', () => {
    expect(parseTransformReply('  Shorter.  ', ' Long text.\n')).toBe(' Shorter.\n')
    expect(parseTransformReply('```markdown\n- a\n- b\n```', '- one\n- two')).toBe('- a\n- b')
    expect(parseTransformReply('```js\nx()\n```', '```js\nf()\n```')).toBe('```js\nx()\n```')
    expect(parseTransformReply('[[removed]]', 'Text.')).toBe('')
    expect(parseTransformReply('   ', 'Text.')).toBeNull()
  })
})

describe('a reply that is a block of its own', () => {
  it('keeps the fence of a code block or a drawing, and takes off one that only wraps', () => {
    const code = '```python\nprint(1)\n```'
    const drawing = '```mermaid\ngraph LR\nA-->B\n```'
    expect(parseTransformReply(code, 'Some words.')).toBe(code)
    expect(parseTransformReply(drawing, 'A leads to B.')).toBe(drawing)
    expect(parseTransformReply('```\nPlain words.\n```', 'Some words.')).toBe('Plain words.')
    expect(parseTransformReply('```markdown\nSo:\n```js\nx()\n```\n```', 'Some words.')).toBe(
      'So:\n```js\nx()\n```'
    )
  })

  it('keeps two blocks with text between them whole', () => {
    const two = '```js\na\n```\nand\n```js\nb\n```'
    const bare = '```\na\n```\nand\n```\nb\n```'
    expect(parseTransformReply(two, 'Some words.')).toBe(two)
    expect(parseTransformReply(bare, 'Some words.')).toBe(bare)
  })

  it('gives a block lines of its own inside a line, and leaves the rest alone', () => {
    const code = '```js\nx()\n```'
    expect(onOwnLines(code, 'Before ', ' after.')).toBe(`\n\n${code}\n\n`)
    expect(onOwnLines(code, 'Before.\n\n', '\n\nAfter.')).toBe(code)
    expect(onOwnLines(code, '', '')).toBe(code)
    expect(onOwnLines('Words and `code`', 'Before ', ' after.')).toBe('Words and `code`')
  })
})

describe('two rewrites of one answer (targetAfter)', () => {
  it('moves the later passage with the text and applies it there', () => {
    const turns = [answer()]
    const turnId = turns[0].id
    const later = { turnId, start: 16, end: 30 }
    const applied = transformInTurns(
      turns,
      { turnId, start: 0, end: 14 },
      'One two three.',
      'One.',
      ''
    )
    if (!applied) throw new Error('not applied')
    const moved = targetAfter(later, applied.record)
    expect(moved).toEqual({ turnId, start: 6, end: 20 })
    expect(
      transformInTurns(applied.turns, moved, 'Four five six.', 'Four.', '')?.turns[0].content
    ).toBe('One.\n\nFour.\n\nSeven eight nine.')
  })

  it('leaves passages before it, in another answer, and ones it overlaps where they were', () => {
    const turns = [answer()]
    const turnId = turns[0].id
    const applied = transformInTurns(
      turns,
      { turnId, start: 16, end: 30 },
      'Four five six.',
      '4',
      ''
    )
    if (!applied) throw new Error('not applied')
    for (const target of [
      { turnId, start: 0, end: 14 },
      { turnId: turnId + 1, start: 40, end: 44 },
      { turnId, parentExpansionId: 9, start: 40, end: 44 }
    ]) {
      expect(targetAfter(target, applied.record)).toBe(target)
    }
    const across = { turnId, start: 21, end: 40 }
    expect(targetAfter(across, applied.record)).toBe(across)
    expect(transformInTurns(applied.turns, across, 'five six.\n\nSeven ei', 'x', '')).toBeNull()
  })
})

describe('the passage kept by its keyword (T129)', () => {
  it('adds new text after the passage without the model writing it out again', () => {
    expect(parseTransformReply('[[passage]]\n\nA new paragraph.', ' Old text.\n')).toBe(
      ' Old text.\n\nA new paragraph.\n'
    )
    expect(parseTransformReply('[[passage]] And more.', 'Old text.')).toBe('Old text. And more.')
  })

  it('also stands where the model puts it, and alone leaves the passage as it is', () => {
    expect(parseTransformReply('First: [[passage]]', 'Old text.')).toBe('First: Old text.')
    expect(parseTransformReply('[[passage]]', ' Old text.\n')).toBe(' Old text.\n')
  })

  it('is never shown half written while the reply comes in', () => {
    expect(partialTransformText('[[pass', 'Old text.')).toBeNull()
    expect(partialTransformText('[[passage]]\n\nA ne', 'Old text.')).toBe('Old text.\n\nA ne')
    expect(partialTransformText('Before [[pa', 'Old text.')).toBe('Before')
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
    expect(partialTransformText('```js\nx(', '```js\nf()\n```')).toBe('```js\nx(\n```')
  })

  it('closes a block still being written, so the text after the passage stays text', () => {
    expect(partialTransformText('[[passage]]\n\n```js\nx(', 'Text.')).toBe(
      'Text.\n\n```js\nx(\n```'
    )
    expect(partialTransformText('So:\n```js\nx()\n``', 'Text.')).toBe('So:\n```js\nx()\n```')
    expect(partialTransformText('So:\n```js\nx()\n```', 'Text.')).toBe('So:\n```js\nx()\n```')
  })

  it('shows two rewrites of one answer at once, whichever stands first', () => {
    const turns = [answer()]
    const first = {
      id: 'a',
      target: { turnId: turns[0].id, start: 0, end: 14 },
      passage: 'One two three.',
      instruction: '',
      text: 'One'
    }
    const second = {
      id: 'b',
      target: { turnId: turns[0].id, start: 16, end: 30 },
      passage: 'Four five six.',
      instruction: '',
      text: 'Four'
    }
    const shown = 'One\n\nFour\n\nSeven eight nine.'
    expect(previewTransforms(turns, [first, second])[0].content).toBe(shown)
    expect(previewTransforms(turns, [second, first])[0].content).toBe(shown)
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

describe('what a transform tools did (T121)', () => {
  it('names notes and cards once each, counting cards, and skips reading', () => {
    expect(transformToolsDone(['memory_cat', 'memory_write', 'memory_edit'])).toEqual([
      'took a note'
    ])
    expect(transformToolsDone(['canvas_add_visual', 'memory_write', 'canvas_add_explore'])).toEqual(
      ['added 2 cards', 'took a note']
    )
    expect(transformToolsDone(['memory_ls', 'canvas_preview_visual'])).toEqual([])
  })

  it('says it in the notices', () => {
    expect(transformUnchangedNotice()).toBe(TRANSFORM_NOTHING_CHANGED)
    expect(transformUnchangedNotice(['took a note'])).toBe(
      'Took a note; the passage stays as it is.'
    )
    expect(transformDoneNotice(['added a card', 'took a note'])).toBe(
      'Added a card and took a note.'
    )
    expect(transformDoneNotice([])).toBeNull()
  })

  it('puts the tools note in the instruction only when there are tools', () => {
    const plain = buildTransformInstruction('Passage.', 'take a note that I know this', [])
    expect(plain).not.toContain('tools')
    const note = buildTransformToolsNote('RULES', '')
    expect(note).toContain('take notes about the user')
    expect(note).not.toContain('add cards')
    expect(note).toContain(TRANSFORM_UNCHANGED)
    expect(note).toContain('RULES')
    // #184: notes may come on its own, as after an answer; cards only when asked.
    expect(note).toContain('Take a note on your own')
    expect(note).not.toContain('Add cards only')
    expect(buildTransformToolsNote('', 'CANVAS')).toContain(
      'Add cards only when the instruction asks'
    )
    expect(buildTransformToolsNote('', 'CANVAS')).not.toContain('on your own')
    expect(buildTransformToolsNote('', '')).toBe('')
    const withTools = buildTransformInstruction('Passage.', 'x', [], {}, note)
    expect(withTools.endsWith(note)).toBe(true)
  })
})
