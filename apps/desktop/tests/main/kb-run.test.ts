import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationRecord } from '@delta/core/conversation'

const { callProvider, loadConversation, markConversationKbFed, memoryAgentFor, settings, kb } =
  vi.hoisted(() => ({
    settings: { beliefNotes: false },
    memoryAgentFor: vi.fn(),
    callProvider: vi.fn(),
    loadConversation: vi.fn(),
    markConversationKbFed: vi.fn(),
    kb: {
      reviewed: {} as Record<string, string[]>,
      replies: [] as unknown[],
      corrections: [] as unknown[]
    }
  }))

vi.mock('../../src/main/provider', () => ({ callProvider }))
vi.mock('../../src/main/memory/tools', () => ({ memoryAgentFor }))
vi.mock('../../src/main/conversations', () => ({ loadConversation, markConversationKbFed }))
vi.mock('../../src/main/config', () => ({ loadAppSettings: () => settings }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../src/main/kb/store', () => ({
  loadNoteReplies: () => structuredClone(kb.replies),
  saveNoteReplies: (replies: unknown[]) => {
    kb.replies = structuredClone(replies)
  },
  loadCorrections: () => structuredClone(kb.corrections),
  clearCorrections: (read: unknown[]) => {
    kb.corrections = kb.corrections.slice(read.length)
  },
  loadReviewedKeys: () => structuredClone(kb.reviewed),
  saveReviewedKeys: (keys: Record<string, string[]>) => {
    kb.reviewed = structuredClone(keys)
  }
}))

import { DEMO_ANSWERS, demoContent } from '../../src/main/demo-model'
import { CURATOR_UNAVAILABLE_ERROR, runKbAnalysis } from '../../src/main/kb/run'

function record(id: string, overrides: Partial<ConversationRecord> = {}): ConversationRecord {
  return {
    id,
    title: `Conversation ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    source: 'chat',
    state: {
      turns: [
        { id: 1, role: 'user', content: 'What is a finite state machine?', expansions: [] },
        {
          id: 2,
          role: 'assistant',
          content: 'A model of computation with states and transitions.',
          expansions: []
        }
      ]
    },
    kbFed: false,
    ...overrides
  }
}

describe('runKbAnalysis', () => {
  const agent = { tools: {}, instructions: 'memory rules', maxSteps: 25 }

  it('gives the first pass what the user corrected by hand, once it succeeds only', async () => {
    kb.reviewed = {}
    kb.corrections = [
      { path: 'index-learning.md', date: '2026-12-22', removed: 'Never tables.', added: '' }
    ]
    loadConversation.mockImplementation(async (id: string) => record(id))
    callProvider.mockRejectedValueOnce(new Error('API error 500'))
    await expect(runKbAnalysis([{ id: 'chat_a' }], { markFed: true })).rejects.toThrow('500')
    expect(kb.corrections).toHaveLength(1)

    await runKbAnalysis([{ id: 'chat_a' }], { markFed: true })
    expect(callProvider.mock.calls[1][0][1].content).toContain('> Never tables.')
    expect(kb.corrections).toEqual([])
    await runKbAnalysis([{ id: 'chat_b' }], { markFed: true })
    expect(callProvider.mock.calls[2][0][1].content).not.toContain('Never tables.')
  })

  beforeEach(() => {
    callProvider.mockReset().mockResolvedValue('wrote profile.md')
    memoryAgentFor.mockReset().mockReturnValue(agent)
    loadConversation.mockReset()
    markConversationKbFed.mockReset()
    kb.reviewed = {}
    kb.replies = []
  })

  it('lets the dream reply to new notes on highlights, once each, and only those (T122)', async () => {
    const noted = record('chat_n')
    noted.state.turns[1] = {
      ...noted.state.turns[1],
      highlights: [{ start: 0, end: 22, note: 'like a flowchart?' }]
    }
    loadConversation.mockResolvedValue(noted)
    await runKbAnalysis([{ id: 'chat_n' }], { markFed: true })

    const [messages, , , usedAgent] = callProvider.mock.calls[0]
    expect(usedAgent.tools).toHaveProperty('reply_to_note')
    expect(usedAgent.instructions).toBe('memory rules')
    const id = /note id (n[0-9a-f]+)/.exec(messages[1].content)?.[1]
    expect(id).toBeDefined()
    const reply = (input: Record<string, string>): Promise<string> =>
      usedAgent.tools.reply_to_note.execute(input, { toolCallId: 't', messages: [] })
    expect(await reply({ id: 'n0', reply: 'Hm.', verdict: '' })).toMatch(/^Error: no note/)
    expect(await reply({ id: id!, reply: 'Close: states are boxes.', verdict: 'Partly' })).toMatch(
      /^Saved/
    )
    expect(await reply({ id: id!, reply: 'Again.', verdict: '' })).toMatch(/already has its reply/)
    expect(kb.replies).toEqual([
      expect.objectContaining({
        id,
        conversationId: 'chat_n',
        title: 'Conversation chat_n',
        passage: 'A model of computation',
        note: 'like a flowchart?',
        question: 'What is a finite state machine?',
        reply: 'Close: states are boxes.',
        verdict: 'partly'
      })
    ])

    // A manual re-analysis reads the note but cannot reply.
    callProvider.mockClear()
    await runKbAnalysis([{ id: 'chat_n' }], { markFed: false })
    expect(callProvider.mock.calls[0][3]).toBe(agent)
  })

  it('passes over a conversation that only the demo model answered (T151)', async () => {
    const demo = record('chat_d')
    demo.state.turns[1].content = demoContent(DEMO_ANSWERS[0])
    const visual = DEMO_ANSWERS[0].card?.input.content ?? ''
    demo.state.turns.push(
      { id: 3, role: 'assistant', content: visual, expansions: [] },
      // Stopped before its first word.
      { id: 4, role: 'assistant', content: '', expansions: [] }
    )
    const mixed = record('chat_m')
    mixed.state.turns.push(
      { id: 3, role: 'user', content: 'And with a real model?', expansions: [] },
      { id: 4, role: 'assistant', content: demoContent(DEMO_ANSWERS[1]), expansions: [] }
    )
    loadConversation.mockImplementation(async (id: string) => (id === 'chat_d' ? demo : mixed))

    await runKbAnalysis([{ id: 'chat_d' }], { markFed: true })
    expect(callProvider).not.toHaveBeenCalled()
    expect(markConversationKbFed).toHaveBeenCalledWith('chat_d')

    await runKbAnalysis([{ id: 'chat_m' }], { markFed: true })
    expect(callProvider).toHaveBeenCalledTimes(1)
  })

  it('curates conversations together in one pass with the memory tools and marks them fed', async () => {
    loadConversation.mockImplementation(async (id: string) => record(id))

    const result = await runKbAnalysis([{ id: 'chat_a' }, { id: 'chat_b' }], { markFed: true })

    expect(result).toEqual({
      conversationsAnalyzed: 2,
      changes: [{ title: 'Conversation chat_a, Conversation chat_b', summary: 'wrote profile.md' }]
    })
    expect(memoryAgentFor).toHaveBeenCalledWith('curator')
    expect(callProvider).toHaveBeenCalledTimes(1)
    const [messages, role, , usedAgent, kind] = callProvider.mock.calls[0]
    expect(role).toBe('kb-maintenance')
    expect(usedAgent).toBe(agent)
    expect(kind).toBe('dream')
    expect(messages[0].content).toMatch(/reflective review/)
    expect(messages[1].content).toContain('Title: Conversation chat_a')
    expect(messages[1].content).toContain('=====')
    expect(messages[1].content).toContain('Title: Conversation chat_b')
    expect(JSON.stringify(messages)).toContain('What is a finite state machine?')
    expect(markConversationKbFed.mock.calls).toEqual([
      ['chat_a', '2026-01-02T00:00:00.000Z'],
      ['chat_b', '2026-01-02T00:00:00.000Z']
    ])
  })

  it('adds the fifth step and the conversation id only while belief notes are on (#129)', async () => {
    loadConversation.mockImplementation(async (id: string) => record(id))
    await runKbAnalysis([{ id: 'chat_a' }], { markFed: false })
    settings.beliefNotes = true
    await runKbAnalysis([{ id: 'chat_a' }], { markFed: false })
    settings.beliefNotes = false
    const [off, on] = callProvider.mock.calls.map(([messages]) => messages)
    expect(off[0].content).toContain('Work in four steps.')
    expect(off[1].content).not.toContain('Conversation id')
    expect(on[0].content).toContain('5. Positions.')
    expect(on[1].content).toContain('Conversation id: chat_a')
  })

  it('marks empty conversations fed without spending a model call', async () => {
    loadConversation.mockResolvedValueOnce(
      record('chat_empty', {
        state: {
          turns: [
            { id: 1, role: 'user', content: '   ', expansions: [] },
            { id: 2, role: 'assistant', content: '', expansions: [] }
          ]
        }
      })
    )

    const result = await runKbAnalysis([{ id: 'chat_empty' }], { markFed: true })

    expect(result.conversationsAnalyzed).toBe(0)
    expect(callProvider).not.toHaveBeenCalled()
    expect(markConversationKbFed).toHaveBeenCalledWith('chat_empty')
  })

  it('curates a look-up exactly like a chat', async () => {
    loadConversation.mockResolvedValueOnce(record('lookup_a', { source: 'lookup' }))

    const result = await runKbAnalysis([{ id: 'lookup_a' }], { markFed: true })

    expect(result.conversationsAnalyzed).toBe(1)
    expect(callProvider).toHaveBeenCalledTimes(1)
    expect(markConversationKbFed).toHaveBeenCalledWith('lookup_a', '2026-01-02T00:00:00.000Z')
  })

  it('does not relearn a conversation that was fed while it was queued', async () => {
    loadConversation.mockResolvedValueOnce(record('chat_fed', { kbFed: true }))

    const result = await runKbAnalysis([{ id: 'chat_fed' }], { markFed: true })

    expect(result.conversationsAnalyzed).toBe(0)
    expect(callProvider).not.toHaveBeenCalled()
    expect(markConversationKbFed).not.toHaveBeenCalled()
  })

  it('still re-analyzes fed conversations when markFed is false', async () => {
    loadConversation.mockResolvedValueOnce(record('chat_fed', { kbFed: true }))

    const result = await runKbAnalysis([{ id: 'chat_fed' }], { markFed: false })

    expect(result.conversationsAnalyzed).toBe(1)
    expect(callProvider).toHaveBeenCalledTimes(1)
    expect(markConversationKbFed).not.toHaveBeenCalled()
  })

  it('leaves the conversation unfed when curating fails', async () => {
    loadConversation.mockImplementation(async (id: string) => record(id))
    callProvider.mockRejectedValueOnce(new Error('API error 500'))

    await expect(runKbAnalysis([{ id: 'chat_a' }], { markFed: true })).rejects.toThrow('500')

    expect(markConversationKbFed).not.toHaveBeenCalled()
  })

  it('fails instead of marking a conversation fed when the model cannot use tools', async () => {
    memoryAgentFor.mockReturnValue(undefined)
    loadConversation.mockImplementation(async (id: string) => record(id))

    await expect(runKbAnalysis([{ id: 'chat_a' }], { markFed: true })).rejects.toThrow(
      CURATOR_UNAVAILABLE_ERROR
    )

    expect(callProvider).not.toHaveBeenCalled()
    expect(markConversationKbFed).not.toHaveBeenCalled()
  })

  it('reads only what is new since the last dream, and skips a conversation with nothing new', async () => {
    loadConversation.mockImplementation(async (id: string) => record(id))
    await runKbAnalysis([{ id: 'chat_a' }], { markFed: true })
    expect(kb.reviewed.chat_a?.length).toBeGreaterThan(0)

    callProvider.mockClear()
    markConversationKbFed.mockClear()
    await runKbAnalysis([{ id: 'chat_a' }], { markFed: true })
    expect(callProvider).not.toHaveBeenCalled()
    expect(markConversationKbFed).toHaveBeenCalledWith('chat_a', '2026-01-02T00:00:00.000Z')

    const grown = record('chat_a')
    grown.state.turns.push(
      { id: 3, role: 'user', content: 'And a pushdown automaton?', expansions: [] },
      { id: 4, role: 'assistant', content: 'A state machine with a stack.', expansions: [] }
    )
    loadConversation.mockResolvedValueOnce(grown)
    await runKbAnalysis([{ id: 'chat_a' }], { markFed: true })
    const material = callProvider.mock.calls[0][0][1].content as string
    expect(material).toContain('And a pushdown automaton?')
    expect(material).not.toContain('What is a finite state machine?')
    expect(material).toContain('(1 earlier exchange reviewed before)')
  })

  it('stops after the passes it may make, leaving the rest unfed', async () => {
    const long = 'x'.repeat(40_000)
    loadConversation.mockImplementation(async (id: string) =>
      record(id, {
        state: { turns: [{ id: 1, role: 'user', content: long, expansions: [] }] }
      })
    )

    const result = await runKbAnalysis([{ id: 'a' }, { id: 'b' }, { id: 'c' }], {
      markFed: true,
      maxPasses: 2
    })

    expect(callProvider).toHaveBeenCalledTimes(2)
    expect(result.conversationsAnalyzed).toBe(2)
    expect(markConversationKbFed.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
  })

  it('stops between passes when the run is aborted, keeping earlier progress', async () => {
    const controller = new AbortController()
    const long = 'x'.repeat(40_000)
    loadConversation.mockImplementation(async (id: string) =>
      record(id, {
        state: { turns: [{ id: 1, role: 'user', content: long, expansions: [] }] }
      })
    )
    callProvider.mockImplementation(async () => {
      controller.abort()
      return 'wrote profile.md'
    })

    const result = await runKbAnalysis([{ id: 'chat_a' }, { id: 'chat_b' }], {
      markFed: true,
      signal: controller.signal
    })

    expect(callProvider).toHaveBeenCalledTimes(1)
    expect(markConversationKbFed).toHaveBeenCalledTimes(1)
    // An aborted pass must never be reported as a completed learning event.
    expect(result.conversationsAnalyzed).toBe(0)
  })

  it('does nothing at all when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    const result = await runKbAnalysis([{ id: 'chat_a' }], {
      markFed: true,
      signal: controller.signal
    })

    expect(result.conversationsAnalyzed).toBe(0)
    expect(loadConversation).not.toHaveBeenCalled()
    expect(callProvider).not.toHaveBeenCalled()
  })
})
