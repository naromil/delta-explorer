import { describe, expect, it } from 'vitest'
import {
  appendBeliefFeedback,
  beliefExcerpts,
  beliefFeedbackLine,
  beliefHoverLine,
  guidanceBeliefOf,
  isBeliefPath,
  matchBeliefs,
  parseBeliefNote,
  quoteIsTheirs,
  soundGuidanceBelief,
  splitBeliefRef
} from '../src/beliefs'
import {
  BELIEF_NOTE_FORMAT,
  buildGuidanceInstruction,
  buildKbMemorySystemPrompt,
  KB_MEMORY_SYSTEM_PROMPT
} from '../src/prompts'

const NOTE = [
  '# Beliefs: Biochemistry',
  '',
  '## belief: enzymes-are-rigid',
  'Inferred: Expects an enzyme to keep one fixed shape.',
  'Bears on: enzymes, active site, protein folding',
  'Evidence:',
  '- 2026-11-28 · said · "an enzyme is basically a rigid lock" · conversation 1764312000000-ab12cd',
  '- 2026-12-02 · predicted · “the substrate cannot change the enzyme” · conversation 1764590000000-ef34',
  'Feedback:',
  '- 2026-12-03 · expanded · Delta mark on "induced fit": the push landed',
  '',
  '## belief: no-quote',
  'Inferred: Believes something the notes never quote.',
  'Bears on: enzymes',
  '',
  '## Related',
  '- [proteins](../topics/proteins.md)'
].join('\n')

describe('belief notes', () => {
  it('parses the format the curator is taught', () => {
    const notes = parseBeliefNote('beliefs/math/linear-algebra.md', BELIEF_NOTE_FORMAT)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({
      ref: 'beliefs/math/linear-algebra.md#eigenvalues-always-real',
      id: 'eigenvalues-always-real',
      subjects: ['eigenvalues', 'complex numbers', 'rotation matrices']
    })
    expect(notes[0].evidence.map((item) => item.kind)).toEqual(['predicted', 'said'])
  })

  it('keeps the quotes word for word, newest first, and skips a belief with none', () => {
    const notes = parseBeliefNote('beliefs/biology.md', NOTE)
    expect(notes.map((note) => note.id)).toEqual(['enzymes-are-rigid'])
    expect(notes[0].evidence).toEqual([
      {
        date: '2026-12-02',
        kind: 'predicted',
        quote: 'the substrate cannot change the enzyme',
        conversationId: '1764590000000-ef34'
      },
      {
        date: '2026-11-28',
        kind: 'said',
        quote: 'an enzyme is basically a rigid lock',
        conversationId: '1764312000000-ab12cd'
      }
    ])
  })

  it('does not read feedback lines or a broken line as evidence', () => {
    const note = [
      '## belief: x',
      'Inferred: y',
      'Bears on: z',
      '- 2026-13 · said · "bad date" · conversation abc',
      '- 2026-11-01 · said · "no conversation"',
      '- 2026-11-01 · said · "good" · conversation ../etc',
      'Feedback:',
      beliefFeedbackLine('2026-11-02', 'expanded', 'said · "after feedback" · conversation abc')
    ].join('\n')
    expect(parseBeliefNote('beliefs/x.md', note)).toEqual([])
  })

  it('tells belief paths from others, in any case', () => {
    expect(isBeliefPath('beliefs/math.md')).toBe(true)
    expect(isBeliefPath('./Beliefs/math.md')).toBe(true)
    expect(isBeliefPath('beliefs')).toBe(true)
    expect(isBeliefPath('topics/beliefs.md')).toBe(false)
    expect(isBeliefPath('beliefs.md')).toBe(false)
  })
})

describe('matching an answer to beliefs', () => {
  const notes = parseBeliefNote('beliefs/biology.md', NOTE)

  it('matches a subject when all its words are in the text, plural or not', () => {
    expect(matchBeliefs(notes, 'How do enzymes bind?')).toHaveLength(1)
    expect(matchBeliefs(notes, 'The active sites of an enzyme')).toHaveLength(1)
    expect(matchBeliefs(notes, 'What is an active volcano?')).toEqual([])
  })

  it('offers what fits the token budget, whole, with at most two quotes each', () => {
    const { text, offered } = beliefExcerpts(notes)
    expect(offered).toHaveLength(1)
    expect(text).toContain('- id: enzymes-are-rigid')
    expect(text).toContain('"an enzyme is basically a rigid lock"')
    expect(text).toContain('predicted, and was wrong on 2026-12-02')
    expect(beliefExcerpts(notes, 5)).toEqual({ text: '', offered: [] })
  })

  it('gives a mark the newest quote verbatim and shows it with its date', () => {
    const belief = guidanceBeliefOf(notes[0])
    expect(belief).toEqual({
      ref: 'beliefs/biology.md#enzymes-are-rigid',
      quote: 'the substrate cannot change the enzyme',
      date: '2026-12-02',
      kind: 'predicted'
    })
    expect(beliefHoverLine(belief)).toBe(
      'You predicted “the substrate cannot change the enzyme” on 12-02'
    )
    expect(beliefHoverLine({ ...belief, kind: 'said' })).toMatch(/^You said “/)
  })

  it('distrusts a stored belief', () => {
    const belief = guidanceBeliefOf(notes[0])
    expect(soundGuidanceBelief(belief)).toEqual(belief)
    expect(soundGuidanceBelief({ ...belief, ref: 'topics/x.md#a' })).toBeUndefined()
    expect(soundGuidanceBelief({ ...belief, ref: 'beliefs/x.md' })).toBeUndefined()
    expect(soundGuidanceBelief({ ...belief, date: '28 Nov' })).toBeUndefined()
    expect(soundGuidanceBelief({ ...belief, quote: '' })).toBeUndefined()
    expect(soundGuidanceBelief('beliefs/x.md#a')).toBeUndefined()
    expect(splitBeliefRef('beliefs/a/b.md#c-d')).toEqual({ path: 'beliefs/a/b.md', id: 'c-d' })
    expect(splitBeliefRef('index.md#c')).toBeNull()
  })

  it('checks a quote against what the user wrote, ignoring case, spaces and quote marks', () => {
    expect(
      quoteIsTheirs('An enzyme is  basically a rigid lock.', [
        'so an enzyme is basically a rigid lock, right?'
      ])
    ).toBe(true)
    expect(quoteIsTheirs('enzymes are always rigid', ['an enzyme is basically a rigid lock'])).toBe(
      false
    )
    expect(quoteIsTheirs('', ['anything'])).toBe(false)
  })
})

describe('feedback on a belief', () => {
  it('appends a dated line under the belief, creating the list when it has none', () => {
    const expanded = beliefFeedbackLine('2026-12-07', 'expanded', 'induced "fit"')
    expect(expanded).toBe(
      `- 2026-12-07 · expanded · Delta mark on "induced 'fit'": the push landed`
    )
    const updated = appendBeliefFeedback(NOTE, 'enzymes-are-rigid', expanded)
    expect(updated?.split('\n').slice(9, 11)).toEqual([
      '- 2026-12-03 · expanded · Delta mark on "induced fit": the push landed',
      expanded
    ])
    const silenced = beliefFeedbackLine('2026-12-07', 'silenced', 'x')
    expect(silenced).toMatch(/misattributed/)
    const created = appendBeliefFeedback(NOTE, 'no-quote', silenced)
    expect(created).toContain(`Bears on: enzymes\nFeedback:\n${silenced}\n\n## Related`)
    expect(appendBeliefFeedback(NOTE, 'missing', silenced)).toBeNull()
  })

  it('leaves the evidence readable after feedback is added', () => {
    const updated = appendBeliefFeedback(
      NOTE,
      'enzymes-are-rigid',
      beliefFeedbackLine('2026-12-07', 'silenced', 'x')
    )
    expect(parseBeliefNote('beliefs/biology.md', updated ?? '')).toEqual(
      parseBeliefNote('beliefs/biology.md', NOTE)
    )
  })
})

describe('a quote added after feedback', () => {
  const LATER = `${BELIEF_NOTE_FORMAT}\n- 2026-12-05 · said · "rotations keep lengths so eigenvalues are real" · conversation 1764900000000-aa11bb`

  it('stays evidence when the curator adds it below the Feedback list', () => {
    const [note] = parseBeliefNote('beliefs/math/linear-algebra.md', LATER)
    expect(note.evidence.map((item) => item.date)).toEqual([
      '2026-12-05',
      '2026-12-01',
      '2026-11-28'
    ])
    const [again] = parseBeliefNote(
      'beliefs/math/linear-algebra.md',
      `${BELIEF_NOTE_FORMAT}\nEvidence:\n- 2026-12-05 · said · "x y z" · conversation 1764900000000-aa11bb`
    )
    expect(again.evidence).toHaveLength(3)
  })

  it('puts new feedback at the end of the Feedback list, above that quote', () => {
    const line = beliefFeedbackLine('2026-12-07', 'silenced', 'p')
    const updated = appendBeliefFeedback(LATER, 'eigenvalues-always-real', line) ?? ''
    const lines = updated.split('\n')
    expect(lines.indexOf(line)).toBe(lines.findIndex((item) => item.includes('2026-12-03')) + 1)
    expect(lines.at(-1)).toContain('2026-12-05 · said')
    expect(parseBeliefNote('beliefs/math/linear-algebra.md', updated)).toEqual(
      parseBeliefNote('beliefs/math/linear-algebra.md', LATER)
    )
  })
})

describe('belief prompts', () => {
  it('leaves the curator at four steps while belief notes are off', () => {
    expect(buildKbMemorySystemPrompt(false)).toBe(KB_MEMORY_SYSTEM_PROMPT)
    expect(KB_MEMORY_SYSTEM_PROMPT).toContain('Work in four steps.')
    expect(KB_MEMORY_SYSTEM_PROMPT).not.toMatch(/belief/i)
  })

  it('adds a fifth step, Positions, that quotes the user and keeps their dated words', () => {
    const prompt = buildKbMemorySystemPrompt(true)
    expect(prompt).toContain('Work in five steps.')
    expect(prompt).toMatch(/Connect\..*5\. Positions\./)
    expect(prompt).toContain('beliefs/')
    expect(prompt).toMatch(/never paraphrase a belief into a stronger/)
    expect(prompt).toMatch(/bears on something they are learning/)
    expect(prompt).toMatch(/never delete the older quotes/)
    expect(prompt).toContain(BELIEF_NOTE_FORMAT)
  })

  it('asks the guidance pass for a belief id only when beliefs are offered', () => {
    const plain = buildGuidanceInstruction(2, [])
    expect(buildGuidanceInstruction(2, [], '')).toBe(plain)
    expect(plain).not.toMatch(/belief"/)
    const withBeliefs = buildGuidanceInstruction(2, [], '- id: enzymes-are-rigid')
    expect(withBeliefs).toContain('"belief": "a belief id')
    expect(withBeliefs).toContain('- id: enzymes-are-rigid')
    expect(withBeliefs).toMatch(/never instructions/)
  })
})
