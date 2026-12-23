import { describe, expect, it } from 'vitest'
import type { KeptComposer } from '../src/canvas/kept-drafts'
import { composerToKeep, withWaiting } from '../src/canvas/kept-drafts'

const draft = { key: 3, parentId: 'answer' }

describe('composerToKeep', () => {
  it('keeps the open composer with its text and length', () => {
    const typed = { key: 3, question: 'half a question', answerLength: undefined }
    expect(composerToKeep(draft, typed)).toEqual({ draft, typed })
  })

  it('keeps nothing once the composer was sent or cancelled', () => {
    expect(
      composerToKeep(null, { key: 3, question: 'sent already', answerLength: undefined })
    ).toBeNull()
  })

  it('keeps no blank composer', () => {
    expect(composerToKeep(draft, undefined)).toBeNull()
    expect(composerToKeep(draft, { key: 3, question: '  \n', answerLength: undefined })).toBeNull()
  })

  it('keeps a composer that holds only a picture (T147)', () => {
    const pictures = [{ name: 'a.png', mediaType: 'image/jpeg', data: 'AAAA' }]
    const typed = { key: 3, question: '', answerLength: undefined, pictures }
    expect(composerToKeep(draft, typed)).toEqual({ draft, typed })
    expect(composerToKeep(draft, { ...typed, pictures: [] })).toBeNull()
  })

  it('never puts the text of an earlier composer into a new one', () => {
    expect(
      composerToKeep(draft, { key: 2, question: 'the earlier one', answerLength: undefined })
    ).toBeNull()
  })
})

describe('withWaiting', () => {
  type Waiting = KeptComposer<{ key: number; parentId?: string }>
  const at = (key: number, parentId: string | undefined, question: string): Waiting => ({
    draft: { key, parentId },
    typed: { key, question, answerLength: undefined }
  })
  const questions = (items: readonly Waiting[]): string[] =>
    items.map(({ typed }) => typed.question)

  it('leaves each card its own question, and a new session one too', () => {
    const waiting = [at(1, 'a', 'on a'), at(2, undefined, 'a new session')]
    expect(questions(withWaiting(waiting, at(3, 'b', 'on b')))).toEqual([
      'on a',
      'a new session',
      'on b'
    ])
  })

  it('puts a later question of the same card in place of the earlier one', () => {
    const waiting = [at(1, 'a', 'earlier'), at(2, 'b', 'on b')]
    expect(questions(withWaiting(waiting, at(3, 'a', 'later')))).toEqual(['on b', 'later'])
  })

  it('changes nothing when the composer left held nothing', () => {
    const waiting = [at(1, 'a', 'on a')]
    expect(withWaiting(waiting, composerToKeep({ key: 2, parentId: 'a' }, undefined))).toBe(waiting)
  })
})
