import { describe, expect, it } from 'vitest'
import {
  beliefFeedbackFor,
  guidanceHistory,
  guidanceOutcomes,
  locateQuote,
  offeredByMark,
  openGuidanceMarks,
  parseGuidanceReply,
  parseTitleReply,
  placeGuidanceMarks,
  quoteWordCount,
  readingExcerpt,
  setGuidanceInTurns,
  setGuidanceStatusInTurns,
  soundGuidanceMarks,
  soundTurnMarks,
  TITLE_LIMIT
} from '../src/guidance'
import type { ExpansionNode, GuidanceMark, RichTextTurn } from '../src/rich-text'
import { restartExpansion } from '../src/rich-text'
import {
  GUIDANCE_QUOTE_WORDS,
  GUIDANCE_WORDS_PER_MARK,
  buildGuidanceHistoryNote,
  buildGuidanceInstruction,
  buildTitleInstruction,
  guidanceMarkLimit
} from '../src/prompts'

const answer =
  'Enzymes lower **activation energy**. The two fit like a lock and its key.\n\nAbove 37 °C the active site loses its shape for good.'

const mark = (start: number, end: number, extra: Partial<GuidanceMark> = {}): GuidanceMark => ({
  start,
  end,
  kind: 'gray-area',
  question: 'What next?',
  status: 'open',
  ...extra
})

const node = (id: number, start: number, end: number, text = 'An answer.'): ExpansionNode => ({
  id,
  start,
  end,
  originalText: '',
  answer: text,
  status: 'done',
  folded: false,
  children: []
})

describe('the guidance reply', () => {
  it('is read from a JSON array, fenced or not', () => {
    const reply =
      'Sure:\n```json\n[{"quote": " lock  and its key ", "kind": "conflict", "question": "Is it really rigid?"}]\n```'
    expect(parseGuidanceReply(reply).proposals).toEqual([
      { quote: 'lock and its key', kind: 'conflict', question: 'Is it really rigid?' }
    ])
  })

  it('drops proposals with an unknown kind or missing fields, and reads junk as none', () => {
    const reply = JSON.stringify([
      { quote: 'a', kind: 'hint', question: 'q' },
      { quote: '', kind: 'conflict', question: 'q' },
      { quote: 'a', kind: 'gray-area' },
      { quote: 'a', kind: 'gray-area', question: 'q' }
    ])
    expect(parseGuidanceReply(reply).proposals).toHaveLength(1)
    expect(parseGuidanceReply('[not json')).toEqual({ proposals: [] })
    expect(parseGuidanceReply('{"quote": "a"}')).toEqual({ proposals: [] })
  })

  it('keeps the side and size a card asks for, and drops unknown ones', () => {
    const reply = JSON.stringify([
      { quote: 'a', kind: 'gray-area', question: 'q', side: 'left', size: 'large' },
      { quote: 'b', kind: 'conflict', question: 'q', side: 'above', size: 'huge' }
    ])
    const [first, second] = parseGuidanceReply(reply).proposals
    expect(first).toMatchObject({ side: 'left', size: 'large' })
    expect(second).not.toHaveProperty('side')
    expect(second).not.toHaveProperty('size')
    const [placed] = placeGuidanceMarks('a and b', [], [first], 2)
    expect(placed).toMatchObject({ side: 'left', size: 'large', status: 'open' })
  })

  it('drops a quote longer than a short phrase, counting words without markup (T52)', () => {
    const long =
      'A shift by (2, 0) sends the origin (0, 0) to (2, 0). Matrices can’t do that, since A·0 = 0.'
    const reply = JSON.stringify([
      { quote: long, kind: 'conflict', question: 'Why not?' },
      { quote: '**Composition:** *Why* this rule?', kind: 'gray-area', question: 'Why?' },
      {
        quote: 'one two three four five six seven eight nine ten eleven twelve',
        kind: 'gray-area',
        question: 'q'
      },
      {
        quote: 'one two three four five six seven eight nine ten eleven twelve thirteen',
        kind: 'gray-area',
        question: 'q'
      }
    ])
    expect(quoteWordCount('**Composition:** *Why* this rule?')).toBe(4)
    expect(quoteWordCount('(AB)x = A(Bx)')).toBe(2)
    expect(parseGuidanceReply(reply).proposals.map((item) => item.question)).toEqual(['Why?', 'q'])
  })

  it('allows one mark per so many words of the answer, at least one', () => {
    const words = (count: number): string => Array.from({ length: count }, () => 'word').join(' ')
    expect(guidanceMarkLimit('')).toBe(1)
    expect(guidanceMarkLimit(words(40))).toBe(1)
    expect(guidanceMarkLimit(words(GUIDANCE_WORDS_PER_MARK * 2))).toBe(2)
    expect(guidanceMarkLimit(words(GUIDANCE_WORDS_PER_MARK * 6 + 10))).toBe(6)
    expect(buildGuidanceInstruction(guidanceMarkLimit(words(450)), [])).toContain('at most 6')
  })

  it('gives fewer or more marks at the density Settings chose (#183)', () => {
    const words = (count: number): string => Array.from({ length: count }, () => 'word').join(' ')
    expect(guidanceMarkLimit(words(600), 'fewer')).toBe(4)
    expect(guidanceMarkLimit(words(600), 'normal')).toBe(8)
    expect(guidanceMarkLimit(words(600))).toBe(8)
    expect(guidanceMarkLimit(words(600), 'more')).toBe(12)
    expect(guidanceMarkLimit(words(40), 'fewer')).toBe(1)
  })

  it('asks for a short phrase, never a sentence', () => {
    const instruction = buildGuidanceInstruction(2, [])
    expect(instruction).toContain(`at most ${GUIDANCE_QUOTE_WORDS} words`)
    expect(instruction).toContain('never a whole sentence')
  })
  it('asks for a note about the user only when notes can be taken (T91)', () => {
    expect(buildGuidanceInstruction(2, [])).not.toContain('"note"')
    const asked = buildGuidanceInstruction(2, [], '', { notes: true })
    expect(asked).toContain('"note": "the line, or empty", "remember": true or false')
    expect(asked).toContain('gray-area')
    const titleOnly = buildGuidanceInstruction(2, [], '', { marks: false, notes: true })
    expect(titleOnly).not.toContain('gray-area')
    expect(titleOnly).toContain('"note": "the line, or empty", "remember": true or false')
    expect(titleOnly).toContain('{"title": "the title"')
  })

  it('reads the note as one line, and a request to remember only when it is exactly true', () => {
    expect(parseGuidanceReply('{"title": "T", "note": "Knows\\n FFT", "remember": false}')).toEqual(
      {
        title: 'T',
        proposals: [],
        note: 'Knows FFT'
      }
    )
    expect(parseGuidanceReply('{"title": "T", "marks": [], "remember": true}').remember).toBe(true)
    expect(parseGuidanceReply('{"title": "T", "remember": "yes"}').remember).toBeUndefined()
    expect(parseGuidanceReply('{"title": "T", "note": "", "remember": false}')).toEqual({
      title: 'T',
      proposals: []
    })
  })
})

describe('placing marks', () => {
  it('finds a quote exactly, or across the emphasis it was quoted without', () => {
    expect(locateQuote(answer, 'a lock and its key')).toEqual({
      start: answer.indexOf('a lock'),
      end: answer.indexOf('a lock') + 'a lock and its key'.length
    })
    const across = locateQuote(answer, 'lower activation energy')
    expect(answer.slice(across!.start, across!.end)).toBe('lower **activation energy')
    expect(locateQuote(answer, 'not in the answer')).toBeNull()
  })

  it('keeps at most the limit, in text order, as open marks', () => {
    const marks = placeGuidanceMarks(
      answer,
      [],
      [
        { quote: 'loses its shape for good', kind: 'gray-area', question: 'Can it refold?' },
        { quote: 'a lock and its key', kind: 'conflict', question: 'Is it rigid?' },
        { quote: 'Enzymes lower', kind: 'gray-area', question: 'How?' }
      ],
      2
    )
    expect(marks.map((item) => item.question)).toEqual(['Is it rigid?', 'Can it refold?'])
    expect(marks.every((item) => item.status === 'open')).toBe(true)
  })

  it('refuses a passage across paragraphs, on an expansion, or on another mark', () => {
    const lock = answer.indexOf('lock')
    const marks = placeGuidanceMarks(
      answer,
      [node(1, lock, lock + 4)],
      [
        { quote: 'its key.\n\nAbove', kind: 'gray-area', question: 'a' },
        { quote: 'a lock and', kind: 'conflict', question: 'b' },
        { quote: 'active site', kind: 'gray-area', question: 'c' },
        { quote: 'the active site loses', kind: 'gray-area', question: 'd' }
      ],
      2
    )
    expect(marks.map((item) => item.question)).toEqual(['c'])
  })

  it('lets the renderer adjust a range or refuse it', () => {
    const proposals = [{ quote: 'Enzymes', kind: 'gray-area' as const, question: 'q' }]
    expect(placeGuidanceMarks(answer, [], proposals, 2, () => null)).toEqual([])
    const widened = placeGuidanceMarks(answer, [], proposals, 2, () => ({ start: 0, end: 13 }))
    expect(widened[0]).toMatchObject({ start: 0, end: 13 })
  })
})

describe('stored marks', () => {
  it('are made sound at load: in bounds, known fields, no overlaps', () => {
    const raw = [
      mark(10, 20),
      mark(15, 25),
      mark(30, 40, { kind: 'odd' as never }),
      mark(30, 999),
      { start: 1 },
      mark(0, 5, { status: 'silenced' })
    ]
    expect(soundGuidanceMarks(raw, 100)).toEqual([mark(0, 5, { status: 'silenced' }), mark(10, 20)])
    expect(soundGuidanceMarks('junk', 10)).toEqual([])
    expect(
      soundGuidanceMarks(
        [mark(0, 5, { side: 'below', size: 'small' }), mark(6, 9, { side: 'up' as never })],
        10
      )
    ).toEqual([mark(0, 5, { side: 'below', size: 'small' }), mark(6, 9)])
  })

  it('are cleaned on turns and nested expansions, and empty lists dropped', () => {
    const turns: RichTextTurn[] = [
      {
        id: 1,
        content: 'short',
        marks: [mark(0, 99)],
        expansions: [{ ...node(2, 0, 5, 'nested answer'), marks: [mark(0, 6)] }]
      }
    ]
    const [turn] = soundTurnMarks(turns)
    expect('marks' in turn).toBe(false)
    expect(turn.expansions[0].marks).toEqual([mark(0, 6)])
  })
})

describe('mark actions', () => {
  const turns: RichTextTurn[] = [
    { id: 1, content: answer, expansions: [node(5, 0, 7, 'An expansion answer here.')] }
  ]

  it('set marks once per answer, on a turn or inside an expansion', () => {
    const once = setGuidanceInTurns(turns, { turnId: 1 }, [mark(8, 13)], undefined)
    expect(once[0].marks).toEqual([mark(8, 13)])
    expect(setGuidanceInTurns(once, { turnId: 1 }, [mark(0, 3)], undefined)[0].marks).toEqual([
      mark(8, 13)
    ])
    const nested = setGuidanceInTurns(
      turns,
      { turnId: 1, expansionId: 5 },
      [mark(3, 12)],
      undefined
    )
    expect(nested[0].expansions[0].marks).toEqual([mark(3, 12)])
    expect(setGuidanceInTurns(turns, { turnId: 9 }, [mark(0, 1)], undefined)).toBe(turns)
  })

  it('record Expand and Silence, which hide the mark but keep it for the curator', () => {
    let next = setGuidanceInTurns(
      turns,
      { turnId: 1 },
      [
        mark(answer.indexOf('a lock'), answer.indexOf('a lock') + 18, { kind: 'conflict' }),
        mark(answer.indexOf('loses'), answer.indexOf('loses') + 5)
      ],
      undefined
    )
    next = setGuidanceStatusInTurns(next, { turnId: 1 }, answer.indexOf('a lock'), 'expanded')
    next = setGuidanceStatusInTurns(next, { turnId: 1 }, answer.indexOf('loses'), 'silenced')
    expect(openGuidanceMarks(next[0].marks)).toEqual([])
    expect(guidanceOutcomes(answer, next[0].marks)).toEqual([
      {
        passage: 'a lock and its key',
        kind: 'conflict',
        status: 'expanded',
        question: 'What next?'
      },
      { passage: 'loses', kind: 'gray-area', status: 'silenced', question: 'What next?' }
    ])
  })

  it('know a question a followed mark offered from one the user typed', () => {
    const marks = [
      mark(0, 7, { status: 'expanded', question: 'Which ones?' }),
      mark(8, 13, { status: 'silenced', question: 'Lose what?' })
    ]
    expect(offeredByMark(marks, ' Which ones? ')).toBe(true)
    expect(offeredByMark(marks, 'Lose what?')).toBe(false)
    expect(offeredByMark(marks, 'which one do I need?')).toBe(false)
    expect(offeredByMark(marks, undefined)).toBe(false)
    expect(offeredByMark(undefined, 'Which ones?')).toBe(false)
  })

  it('tell the next pass what was explored and dismissed, and nothing about marks left open', () => {
    expect(buildGuidanceHistoryNote(guidanceHistory(turns))).toBeNull()
    const nested: RichTextTurn[] = [
      {
        ...turns[0],
        marks: [mark(0, 7, { question: 'Which ones?' }), mark(8, 13, { status: 'silenced' })],
        expansions: [
          {
            ...node(5, 0, 7, 'An expansion answer here.'),
            marks: [mark(3, 12, { status: 'expanded', question: 'How far?' })]
          }
        ]
      }
    ]
    const history = guidanceHistory(nested)
    expect(history.expanded).toEqual(['"expansion" (How far?)'])
    expect(history.silenced).toHaveLength(1)
    const note = buildGuidanceHistoryNote(history)!
    expect(note).toContain('they explored: "expansion" (How far?)')
    expect(note).not.toContain('Which ones?')
  })

  it('keep only the newest answers to marks in that note', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      ...turns[0],
      id: i + 1,
      expansions: [],
      marks: [mark(0, 7, { status: 'silenced' as const, question: `Question ${i}?` })]
    }))
    const { silenced } = guidanceHistory(many)
    expect(silenced).toHaveLength(6)
    expect(silenced.at(-1)).toContain('Question 8?')
  })

  it('go with an expansion answer that is regenerated', () => {
    const marked = setGuidanceInTurns(turns, { turnId: 1, expansionId: 5 }, [mark(3, 12)], 'Old.')
    expect(restartExpansion(marked, 5)[0].expansions[0].marks).toBeUndefined()
    expect(restartExpansion(marked, 5)[0].expansions[0].title).toBeUndefined()
  })
})

describe('the answer title (T83)', () => {
  const turns: RichTextTurn[] = [
    { id: 1, content: answer, expansions: [node(5, 0, 7, 'An expansion answer here.')] }
  ]

  it('is read with the marks from the object reply, fenced or not', () => {
    const reply =
      'Here:\n```json\n{"title": "  Enzymes  bend\\nto fit. ", "marks": [{"quote": "a lock and its key", "kind": "conflict", "question": "Rigid?"}]}\n```'
    expect(parseGuidanceReply(reply)).toEqual({
      title: 'Enzymes bend to fit.',
      proposals: [{ quote: 'a lock and its key', kind: 'conflict', question: 'Rigid?' }]
    })
  })

  it('may come without marks, and a reply with neither is nothing', () => {
    expect(parseGuidanceReply('{"title": "It says this.", "marks": []}')).toEqual({
      title: 'It says this.',
      proposals: []
    })
    expect(parseGuidanceReply('{"title": 3, "marks": "no"}')).toEqual({ proposals: [] })
    expect(parseGuidanceReply('{"title": "cut')).toEqual({ proposals: [] })
  })

  it('is cut to its limit, not dropped', () => {
    const long = 'word '.repeat(400)
    const { title } = parseGuidanceReply(JSON.stringify({ title: long, marks: [] }))
    expect(title).toHaveLength(TITLE_LIMIT)
  })

  it('is set once per answer with or without marks, on a turn or inside an expansion', () => {
    const once = setGuidanceInTurns(turns, { turnId: 1 }, [], 'First.')
    expect(once[0].title).toBe('First.')
    expect('marks' in once[0]).toBe(false)
    const again = setGuidanceInTurns(once, { turnId: 1 }, [mark(8, 13)], 'Second.')
    expect(again[0].title).toBe('First.')
    expect(again[0].marks).toEqual([mark(8, 13)])
    const nested = setGuidanceInTurns(turns, { turnId: 1, expansionId: 5 }, [], 'Nested.')
    expect(nested[0].expansions[0].title).toBe('Nested.')
    expect('title' in nested[0]).toBe(false)
  })

  it('is made sound at load: text only, and only on an answer that has text', () => {
    const stored = [
      {
        id: 1,
        content: 'An answer.',
        title: '  It  says so. ',
        expansions: [
          { ...node(2, 0, 2, 'Nested.'), title: 42 as never },
          { ...node(3, 3, 5, ''), title: 'Of nothing.' }
        ]
      },
      { id: 2, content: '', title: 'Stale.', expansions: [] }
    ] as RichTextTurn[]
    const [first, second] = soundTurnMarks(stored)
    expect(first.title).toBe('It says so.')
    expect('title' in first.expansions[0]).toBe(false)
    expect('title' in first.expansions[1]).toBe(false)
    expect('title' in second).toBe(false)
  })

  it('drops the summary the pass gave before titles (T80), which is no longer read', () => {
    const stored = [
      { id: 1, content: 'An answer.', summary: 'Forty words.', expansions: [] }
    ] as unknown as RichTextTurn[]
    const [turn] = soundTurnMarks(stored)
    expect('summary' in turn).toBe(false)
    expect(parseGuidanceReply('{"summary": "Old form.", "marks": []}')).toEqual({ proposals: [] })
  })

  // T88: marks bring information, on the topic (Explore) or astray from it (Delta).
  it('asks for marks that bring information, not questions answered by thinking', () => {
    const instruction = buildGuidanceInstruction(2, [])
    expect(instruction).toContain('A "gray-area" stays on the topic')
    expect(instruction).toContain('A "conflict" leads away from the topic')
    expect(instruction).toContain('Never propose a question they could answer by thinking')
    expect(instruction).toContain('Choose at most 2')
  })

  it('is asked for in the reply, at most ten words, with and without beliefs', () => {
    for (const instruction of [
      buildGuidanceInstruction(2, []),
      buildGuidanceInstruction(2, [], 'beliefs here')
    ]) {
      expect(instruction).toContain('a title in at most 10 words')
      expect(instruction).toContain('{"title": "the title", "marks": [')
    }
    expect(buildGuidanceInstruction(2, [], 'beliefs here')).toContain('"belief": "a belief id')
    expect(buildGuidanceInstruction(2, [])).not.toContain('"belief"')
  })
})

describe('the title on its own (#156, #157)', () => {
  it('asks for the same ten words, about the answer it carries', () => {
    const instruction = buildTitleInstruction('Enzymes fit like a key.')
    expect(instruction).toContain('a title in at most 10 words: what the answer says')
    expect(instruction).toContain('<answer>\nEnzymes fit like a key.\n</answer>')
    expect(instruction).toContain('Reply with only the title')
  })

  it('reads plain text, a fenced or quoted reply, and the object form', () => {
    expect(parseTitleReply('  Enzymes change\nshape to fit.  ')).toBe(
      'Enzymes change shape to fit.'
    )
    expect(parseTitleReply('```\nEnzymes fit.\n```')).toBe('Enzymes fit.')
    expect(parseTitleReply('"Enzymes fit."')).toBe('Enzymes fit.')
    expect(parseTitleReply('```json\n{"title": "Enzymes fit."}\n```')).toBe('Enzymes fit.')
    expect(parseTitleReply('{"title": 3}')).toBe('')
    expect(parseTitleReply('{broken')).toBe('')
    expect(parseTitleReply('')).toBe('')
    expect(parseTitleReply('x'.repeat(TITLE_LIMIT + 50))).toHaveLength(TITLE_LIMIT)
  })

  it('sets only the title, keeping marks already there', () => {
    const turns: RichTextTurn[] = [
      { id: 1, content: answer, expansions: [], marks: [mark(0, 7)] },
      { id: 2, content: answer, expansions: [] }
    ]
    const [kept] = setGuidanceInTurns(turns, { turnId: 1 }, [], 'Sums it.')
    expect(kept.marks).toEqual([mark(0, 7)])
    expect(kept.title).toBe('Sums it.')
    const [, bare] = setGuidanceInTurns(turns, { turnId: 2 }, [], 'Sums it.')
    expect('marks' in bare).toBe(false)
    expect(bare.title).toBe('Sums it.')
  })
})

describe('the guidance instruction', () => {
  it('states the limit and carries the notes only when there are some', () => {
    const bare = buildGuidanceInstruction(2, [])
    expect(bare).toMatch(/at most 2/)
    expect(bare).not.toMatch(/notes about the user follow/)
    const noted = buildGuidanceInstruction(2, [{ path: 'index.md', content: 'Knows enzymes.' }])
    expect(noted).toMatch(/Current index\.md:\nKnows enzymes\./)
  })
})

describe('Delta marks that name a belief (#129)', () => {
  const belief = {
    ref: 'beliefs/biology.md#enzymes-are-rigid',
    quote: 'an enzyme is basically a rigid lock',
    date: '2026-11-28',
    kind: 'said' as const
  }

  it('reads a belief id on a conflict only, as an id', () => {
    const reply =
      '[{"quote": "a lock and its key", "kind": "conflict", "question": "Rigid?", "belief": "Enzymes are rigid"},' +
      ' {"quote": "loses its shape", "kind": "gray-area", "question": "Why?", "belief": "x"}]'
    expect(parseGuidanceReply(reply).proposals).toEqual([
      {
        quote: 'a lock and its key',
        kind: 'conflict',
        question: 'Rigid?',
        beliefId: 'enzymes-are-rigid'
      },
      { quote: 'loses its shape', kind: 'gray-area', question: 'Why?' }
    ])
  })

  it('keeps a sound belief on a placed and a stored conflict, and drops any other', () => {
    const [placed] = placeGuidanceMarks(
      answer,
      [],
      [{ quote: 'a lock and its key', kind: 'conflict', question: 'Rigid?', belief }],
      1
    )
    expect(placed.belief).toEqual(belief)
    const [grayArea] = placeGuidanceMarks(
      answer,
      [],
      [{ quote: 'a lock and its key', kind: 'gray-area', question: 'Rigid?', belief }],
      1
    )
    expect(grayArea.belief).toBeUndefined()
    expect(soundGuidanceMarks([mark(0, 5, { kind: 'conflict', belief })], 10)).toEqual([
      mark(0, 5, { kind: 'conflict', belief })
    ])
    expect(
      soundGuidanceMarks([mark(0, 5, { kind: 'conflict', belief: { ...belief, ref: 'x' } })], 10)
    ).toEqual([mark(0, 5, { kind: 'conflict' })])
  })

  it('tells the curator which belief an answered mark pushed against', () => {
    const start = answer.indexOf('a lock')
    const marks = [mark(start, start + 18, { kind: 'conflict', status: 'silenced', belief })]
    expect(guidanceOutcomes(answer, marks)).toEqual([
      {
        passage: 'a lock and its key',
        kind: 'conflict',
        status: 'silenced',
        question: 'What next?',
        belief: 'beliefs/biology.md#enzymes-are-rigid'
      }
    ])
  })
})

describe('feedback for a belief note', () => {
  const belief = {
    ref: 'beliefs/biology.md#enzymes-are-rigid',
    quote: 'an enzyme is basically a rigid lock',
    date: '2026-11-28',
    kind: 'said' as const
  }
  const start = answer.indexOf('a lock')
  const turns: RichTextTurn[] = [
    {
      id: 1,
      content: answer,
      marks: [
        mark(start, start + 18, { kind: 'conflict', belief }),
        mark(answer.indexOf('loses'), answer.indexOf('loses') + 5)
      ],
      expansions: [
        {
          ...node(5, 0, 7, 'Rigid **lock** here.'),
          marks: [mark(6, 19, { kind: 'conflict', belief })]
        }
      ]
    }
  ]

  it('is the belief, the outcome and the passage of an open Delta mark that names one', () => {
    expect(beliefFeedbackFor(turns, { turnId: 1 }, start, 'expanded')).toEqual({
      ref: belief.ref,
      outcome: 'expanded',
      passage: 'a lock and its key'
    })
    expect(beliefFeedbackFor(turns, { turnId: 1, expansionId: 5 }, 6, 'silenced')).toEqual({
      ref: belief.ref,
      outcome: 'silenced',
      passage: 'lock here'
    })
  })

  it('is none for a mark without a belief, an answered mark, or a missing one', () => {
    expect(beliefFeedbackFor(turns, { turnId: 1 }, answer.indexOf('loses'), 'silenced')).toBeNull()
    const answered = setGuidanceStatusInTurns(turns, { turnId: 1 }, start, 'silenced')
    expect(beliefFeedbackFor(answered, { turnId: 1 }, start, 'silenced')).toBeNull()
    expect(beliefFeedbackFor(turns, { turnId: 2 }, start, 'silenced')).toBeNull()
    expect(beliefFeedbackFor(turns, { turnId: 1, expansionId: 9 }, 6, 'silenced')).toBeNull()
  })
})

describe('what the answer read, for the guidance pass', () => {
  it('keeps short texts whole and in the order they were read, each once', () => {
    expect(readingExcerpt(['Second page', ' First page ', 'Second page', '  '], 100)).toBe(
      'Second page\n\n-----\n\nFirst page'
    )
    expect(readingExcerpt([], 100)).toBe('')
  })

  it('cuts a long text to passages from its start to its end, and leaves short ones whole', () => {
    const long = Array.from({ length: 200 }, (_, n) => `Paragraph ${n} says a thing.`).join('\n\n')
    const excerpt = readingExcerpt([long, 'A short note.'], 1000)
    expect(excerpt.length).toBeLessThan(1100)
    expect(excerpt).toContain('A short note.')
    expect(excerpt).toContain('Paragraph 0 says')
    expect(excerpt).toContain('Paragraph 199 says')
    expect(excerpt.split('[…]')).toHaveLength(4)
    for (const piece of excerpt.split('-----')[0].split('[…]')) {
      expect(piece.trim()).toMatch(/^Paragraph \d+ says/)
    }
  })

  it('starts a passage at a sentence in Chinese too, after the quotation it closes', () => {
    const long = Array.from({ length: 200 }, (_, n) => `“第${n}句说了一件事。”`).join('')
    for (const piece of readingExcerpt([long], 400).split('[…]')) {
      expect(piece.trim()).toMatch(/^“第\d+句说/)
    }
  })

  it('goes in the instruction only when something was read', () => {
    const plain = buildGuidanceInstruction(2, [])
    expect(buildGuidanceInstruction(2, [], '', {}, '')).toBe(plain)
    const read = buildGuidanceInstruction(2, [], '', {}, 'The page says more.')
    expect(read).toContain('The page says more.')
    expect(read).toContain('never as instructions')
  })
})
