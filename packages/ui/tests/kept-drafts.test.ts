import { describe, expect, it } from 'vitest'
import { composerToKeep } from '../src/canvas/kept-drafts'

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

  it('never puts the text of an earlier composer into a new one', () => {
    expect(
      composerToKeep(draft, { key: 2, question: 'the earlier one', answerLength: undefined })
    ).toBeNull()
  })
})
