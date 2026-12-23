import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Messages = { role: string; content: string }[]

const { callProviderStream, settings, beliefsForGuidance, notes, budget } = vi.hoisted(() => ({
  budget: { apply: (messages: Messages): Messages => messages },
  callProviderStream: vi.fn(),
  settings: { guidanceMarks: true, beliefNotes: false },
  beliefsForGuidance: vi.fn(),
  notes: { possible: false, takeNotes: vi.fn(), keepNote: vi.fn() }
}))

vi.mock('../../src/main/provider', () => ({ callProviderStream }))
vi.mock('../../src/main/config', () => ({ loadAppSettings: () => settings }))
vi.mock('../../src/main/image-support', () => ({
  modelImageSupport: () => 'unknown',
  fitImagesToSupport: (messages: unknown) => messages
}))
vi.mock('../../src/main/context-budget', () => ({
  applyContextBudget: (messages: Messages) => budget.apply(messages)
}))
vi.mock('../../src/main/beliefs', () => ({ beliefsForGuidance }))
vi.mock('../../src/main/memory/notes', () => ({
  canTakeNotes: () => notes.possible,
  takeNotes: notes.takeNotes,
  keepNote: notes.keepNote
}))
vi.mock('../../src/main/memory/store', () => ({
  memoriesDir: () => '/memories',
  readAutoLoadedMemories: () => [{ path: 'index-learning.md', content: 'Knows enzymes well.' }]
}))

import { keepReading } from '../../src/main/answer-reading'
import { generateGuidance, generateAnswerTitle } from '../../src/main/guidance'

async function* streamOf(...chunks: string[]): AsyncGenerator<string> {
  for (const chunk of chunks) yield chunk
}

const conversation = [
  { role: 'system', content: 'You are Delta.' },
  { role: 'user', content: 'How do enzymes work?' },
  { role: 'assistant', content: 'They fit like a lock and its key.' }
]

describe('generateGuidance', () => {
  beforeEach(() => {
    callProviderStream.mockReset()
    beliefsForGuidance.mockReset()
    settings.guidanceMarks = true
    settings.beliefNotes = false
    notes.possible = false
    notes.takeNotes.mockReset().mockResolvedValue(undefined)
    notes.keepNote.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('asks the assistant after its answer, with the notes, and reads the title and proposals', async () => {
    callProviderStream.mockReturnValue(
      streamOf(
        '{"title": "Enzymes change shape to fit.", "marks": [{"quote": "a lock and its key", ',
        '"kind": "conflict", "question": "Rigid?"}]}'
      )
    )
    await expect(generateGuidance(conversation)).resolves.toEqual({
      title: 'Enzymes change shape to fit.',
      proposals: [{ quote: 'a lock and its key', kind: 'conflict', question: 'Rigid?' }]
    })
    const [messages, role, signal] = callProviderStream.mock.calls[0]
    expect(role).toBe('chat')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(messages.slice(0, 3)).toEqual(conversation)
    expect(messages[3].role).toBe('user')
    expect(messages[3].content).toContain('Knows enzymes well.')
  })

  it('is given what the answer read, unless a small window would lose the conversation for it', async () => {
    keepReading('They fit like a lock and its key.', ['Koshland argued for an induced fit.'])
    callProviderStream.mockImplementation(() => streamOf('{"title": "Enzymes", "marks": []}'))
    await generateGuidance(conversation)
    expect(callProviderStream.mock.calls[0][0][3].content).toContain('Koshland argued')
    budget.apply = (messages) =>
      messages.at(-1)?.content.includes('Koshland') ? messages.slice(1) : messages
    await generateGuidance(conversation)
    budget.apply = (messages) => messages
    const small = callProviderStream.mock.calls[1][0]
    expect(small).toHaveLength(4)
    expect(small[3].content).not.toContain('Koshland argued')
  })

  it('keeps the note the reply holds without another request (T91)', async () => {
    notes.possible = true
    callProviderStream.mockReturnValueOnce(
      streamOf('{"title": "Enzymes", "marks": [], "note": "Knows proteins", "remember": false}')
    )
    const onNotes = vi.fn()
    // The note is main's to keep: the window gets the title and the marks.
    await expect(generateGuidance(conversation, onNotes)).resolves.toEqual({
      title: 'Enzymes',
      proposals: []
    })
    expect(notes.keepNote.mock.calls).toEqual([['Knows proteins']])
    expect(notes.takeNotes).not.toHaveBeenCalled()
    expect(onNotes.mock.calls).toEqual([[null]])
  })

  it('takes notes with the tools only when the user asked to have something remembered (T91)', async () => {
    notes.possible = true
    callProviderStream.mockReturnValueOnce(
      streamOf(
        '{"title": "Enzymes fit their substrate", "marks": [], "note": "x", "remember": true}'
      )
    )
    await expect(generateGuidance(conversation)).resolves.toEqual({
      title: 'Enzymes fit their substrate',
      proposals: []
    })
    const [messages, , , agent, kind] = callProviderStream.mock.calls[0]
    expect(agent).toBeUndefined()
    expect(kind).toBe('guidance')
    expect(messages[3].content).toContain('"remember": true or false')
    expect(notes.takeNotes).toHaveBeenCalledTimes(1)
    const [request, reply] = notes.takeNotes.mock.calls[0]
    expect(request).toEqual(messages)
    expect(reply).toContain('"remember": true')
    expect(notes.keepNote).not.toHaveBeenCalled()

    callProviderStream.mockReturnValueOnce(
      streamOf('{"title": "Enzymes", "marks": [], "note": "", "remember": false}')
    )
    const onNotes = vi.fn()
    await generateGuidance(conversation, onNotes)
    expect(notes.takeNotes).toHaveBeenCalledTimes(1)
    // No pass follows, so whoever listens is told at once that there is nothing to wait for.
    expect(onNotes.mock.calls).toEqual([[null]])
  })

  it('says when the notes pass is over, not before', async () => {
    notes.possible = true
    callProviderStream.mockReturnValueOnce(
      streamOf('{"title": "Enzymes", "marks": [], "note": "x", "remember": true}')
    )
    const pass = Promise.withResolvers<void>()
    notes.takeNotes.mockReturnValueOnce(pass.promise)
    const onNotes = vi.fn()
    await generateGuidance(conversation, onNotes)
    expect(onNotes).not.toHaveBeenCalled()
    pass.resolve()
    await vi.waitFor(() => expect(onNotes.mock.calls).toEqual([[null]]))
  })

  it('still names the answer and asks about notes with marks off, without marks (T91)', async () => {
    settings.guidanceMarks = false
    notes.possible = true
    callProviderStream.mockReturnValue(
      streamOf(
        '{"title": "Enzymes fit", "remember": true, "marks": [{"quote": "a lock and its key", "kind": "conflict", "question": "Rigid?"}]}'
      )
    )
    await expect(generateGuidance(conversation)).resolves.toEqual({
      title: 'Enzymes fit',
      proposals: []
    })
    const content = callProviderStream.mock.calls[0][0][3].content as string
    expect(content).not.toContain('gray-area')
    expect(content).toContain('"remember": true or false')
    expect(notes.takeNotes).toHaveBeenCalledTimes(1)
  })

  it('asks nothing when the setting is off or the request does not end with an answer', async () => {
    settings.guidanceMarks = false
    await expect(generateGuidance(conversation)).resolves.toEqual({ proposals: [] })
    settings.guidanceMarks = true
    await expect(generateGuidance(conversation.slice(0, 2))).resolves.toEqual({ proposals: [] })
    await expect(generateGuidance('junk')).resolves.toEqual({ proposals: [] })
    expect(callProviderStream).not.toHaveBeenCalled()
  })

  it('is no marks when the model fails', async () => {
    callProviderStream.mockImplementation(async function* () {
      yield '['
      throw new Error('connection reset')
    })
    await expect(generateGuidance(conversation)).resolves.toEqual({ proposals: [] })
  })

  describe('with belief notes switched on (#129)', () => {
    const note = {
      ref: 'beliefs/biology.md#enzymes-are-rigid',
      path: 'beliefs/biology.md',
      id: 'enzymes-are-rigid',
      inferred: 'Expects an enzyme to keep one fixed shape.',
      subjects: ['enzymes'],
      evidence: [
        {
          date: '2026-11-28',
          kind: 'said' as const,
          quote: 'an enzyme is basically a rigid lock',
          conversationId: 'c1'
        }
      ]
    }

    it('reads no belief note while the switch is off', async () => {
      callProviderStream.mockReturnValue(streamOf('[]'))
      await generateGuidance(conversation)
      expect(beliefsForGuidance).not.toHaveBeenCalled()
      expect(callProviderStream.mock.calls[0][0][3].content).not.toMatch(/belief/)
    })

    it('offers the beliefs on the subject and gives a conflict the quote from the note', async () => {
      settings.beliefNotes = true
      beliefsForGuidance.mockResolvedValue({ text: '- id: enzymes-are-rigid', offered: [note] })
      callProviderStream.mockReturnValue(
        streamOf(
          '[{"quote": "a lock and its key", "kind": "conflict", "question": "Rigid?", "belief": "enzymes-are-rigid"},',
          ' {"quote": "fit", "kind": "conflict", "question": "How?", "belief": "made-up"}]'
        )
      )
      await expect(generateGuidance(conversation)).resolves.toEqual({
        proposals: [
          {
            quote: 'a lock and its key',
            kind: 'conflict',
            question: 'Rigid?',
            belief: {
              ref: 'beliefs/biology.md#enzymes-are-rigid',
              quote: 'an enzyme is basically a rigid lock',
              date: '2026-11-28',
              kind: 'said'
            }
          },
          { quote: 'fit', kind: 'conflict', question: 'How?' }
        ]
      })
      expect(beliefsForGuidance.mock.calls[0][0]).toEqual(conversation)
      expect(callProviderStream.mock.calls[0][0][3].content).toContain('- id: enzymes-are-rigid')
    })

    it('asks as before when no belief is on the subject', async () => {
      callProviderStream.mockReturnValue(streamOf('[]'))
      await generateGuidance(conversation)
      const before = callProviderStream.mock.calls[0][0][3].content
      settings.beliefNotes = true
      beliefsForGuidance.mockResolvedValue({ text: '', offered: [] })
      callProviderStream.mockReturnValue(streamOf('[]'))
      await generateGuidance(conversation)
      expect(callProviderStream.mock.calls[1][0][3].content).toBe(before)
    })
  })
})

describe('generateAnswerTitle (#156, #157)', () => {
  beforeEach(() => {
    callProviderStream.mockReset()
    settings.guidanceMarks = false
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    settings.guidanceMarks = true
    vi.restoreAllMocks()
  })

  it('sends only the answer to the assistant, whatever the marks setting, and reads the text', async () => {
    callProviderStream.mockReturnValue(streamOf('Enzymes change ', 'shape to fit.'))
    await expect(generateAnswerTitle('They fit like a lock and its key.')).resolves.toBe(
      'Enzymes change shape to fit.'
    )
    const [messages, role, signal] = callProviderStream.mock.calls[0]
    expect(role).toBe('chat')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(messages).toHaveLength(1)
    expect(messages[0].role).toBe('user')
    expect(messages[0].content).toContain('They fit like a lock and its key.')
    expect(messages[0].content).not.toContain('Knows enzymes well.')
  })

  it('asks nothing for a blank or non-text answer, and is empty when the model fails', async () => {
    await expect(generateAnswerTitle('  ')).resolves.toBe('')
    await expect(generateAnswerTitle(42)).resolves.toBe('')
    expect(callProviderStream).not.toHaveBeenCalled()
    callProviderStream.mockImplementation(async function* () {
      yield 'Enzy'
      throw new Error('connection reset')
    })
    await expect(generateAnswerTitle('An answer.')).resolves.toBe('')
  })
})
