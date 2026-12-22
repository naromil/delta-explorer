import { describe, expect, it } from 'vitest'
import {
  ANSWER_LENGTH_STEPS,
  answerLengthFromKey,
  soundAnswerLength,
  soundTurnAnswerLengths,
  steppedAnswerLength,
  withAnswerLength
} from '../src/answer-length'
import { CARD_WIDTHS, cardWidthForAnswerLength, defaultAnswerLengthForWidth } from '../src/canvas'
import type { ProviderMessage } from '../src/messages'
import { ANSWER_LENGTH_PRESETS, buildAnswerLengthInstruction } from '../src/prompts'

type KeyPress = Parameters<typeof answerLengthFromKey>[0]

const key = (
  code: string,
  extra: Partial<Record<'alt' | 'ctrl' | 'meta' | 'shift', boolean>> = {}
): KeyPress => ({
  key: code.replace('Digit', ''),
  code,
  altKey: extra.alt ?? true,
  ctrlKey: extra.ctrl ?? false,
  metaKey: extra.meta ?? false,
  shiftKey: extra.shift ?? false
})

describe('answer length presets (T86)', () => {
  it('are chosen with Alt+1–3, and Alt+0 chooses none', () => {
    expect(answerLengthFromKey(key('Digit1'))).toBe('brief')
    expect(answerLengthFromKey(key('Digit2'))).toBe('standard')
    expect(answerLengthFromKey(key('Digit3'))).toBe('detailed')
    expect(answerLengthFromKey(key('Digit0'))).toBeNull()
  })

  it('leave every other key alone', () => {
    expect(answerLengthFromKey(key('Digit4'))).toBeUndefined()
    expect(answerLengthFromKey(key('Digit1', { alt: false }))).toBeUndefined()
    expect(answerLengthFromKey(key('Digit1', { ctrl: true }))).toBeUndefined()
    expect(answerLengthFromKey(key('Digit1', { shift: true }))).toBeUndefined()
    // A layout where Alt+1 types another character still reads the key's place.
    expect(answerLengthFromKey({ ...key('Digit1'), key: '¡' })).toBe('brief')
  })

  it('go on the message being answered only, in sentences plus one word', () => {
    const messages: ProviderMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'second', images: [{ mediaType: 'image/png', data: 'x' }] }
    ]
    const sent = withAnswerLength(messages, 'brief')
    expect(sent.slice(0, 3)).toEqual(messages.slice(0, 3))
    expect(sent[3].content).toBe(`second\n\n${buildAnswerLengthInstruction('brief')}`)
    expect(sent[3].images).toEqual(messages[3].images)
    expect(buildAnswerLengthInstruction('brief')).toContain('2 to 3 sentences')
    expect(ANSWER_LENGTH_PRESETS.standard.instruction).toContain('5 to 8 sentences')
    expect(ANSWER_LENGTH_PRESETS.detailed.instruction).toContain('12 to 20 sentences')
    expect(withAnswerLength(messages, undefined)).toBe(messages)
  })

  it('drop a stored value that is not a preset', () => {
    expect(soundAnswerLength('brief')).toBe('brief')
    expect(soundAnswerLength('long')).toBeUndefined()
    const [turn] = soundTurnAnswerLengths([
      {
        answerLength: 'huge' as never,
        expansions: [
          {
            id: 1,
            start: 0,
            end: 1,
            originalText: 'a',
            answer: '',
            status: 'done',
            folded: false,
            children: [],
            answerLength: 'detailed'
          }
        ]
      }
    ])
    expect('answerLength' in turn).toBe(false)
    expect(turn.expansions[0].answerLength).toBe('detailed')
  })
})

describe('length and width as one choice (T142)', () => {
  it('gives each of the four lengths a width of its own, wider as the answer gets longer', () => {
    const widths = ANSWER_LENGTH_STEPS.map(cardWidthForAnswerLength)
    expect(widths).toEqual([...CARD_WIDTHS].reverse())
    expect(widths.map(defaultAnswerLengthForWidth)).toEqual(ANSWER_LENGTH_STEPS)
  })

  it('steps through the four and stops at either end', () => {
    expect(steppedAnswerLength('brief', 1)).toBe('standard')
    expect(steppedAnswerLength('detailed', 1)).toBeUndefined()
    expect(steppedAnswerLength(undefined, 1)).toBeUndefined()
    expect(steppedAnswerLength(undefined, -1)).toBe('detailed')
    expect(steppedAnswerLength('brief', -1)).toBe('brief')
  })
})
