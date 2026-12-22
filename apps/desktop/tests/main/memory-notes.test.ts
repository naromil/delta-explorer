import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderMessage } from '@delta/core/messages'

const { callProvider, memoryAgentFor, catalog, broadcast, addInboxNote } = vi.hoisted(() => ({
  broadcast: vi.fn(),
  addInboxNote: vi.fn(),
  callProvider: vi.fn(),
  memoryAgentFor: vi.fn(),
  catalog: { noTools: false }
}))

vi.mock('../../src/main/provider', () => ({ callProvider }))
vi.mock('../../src/main/memory/tools', () => ({
  memoryAgentFor,
  broadcastMemoryUpdated: broadcast,
  catalogSaysNoTools: () => catalog.noTools
}))
vi.mock('../../src/main/context-budget', () => ({
  applyContextBudget: (messages: unknown) => messages
}))

vi.mock('../../src/main/memory/store', () => ({ addInboxNote, memoriesDir: () => '/memories' }))

import { canTakeNotes, keepNote, takeNotes } from '../../src/main/memory/notes'

const request: ProviderMessage[] = [
  { role: 'system', content: 'You are Delta.' },
  { role: 'user', content: 'I never got recursion. How do base cases work?' },
  { role: 'assistant', content: 'A base case stops the recursion.' },
  { role: 'user', content: 'Reply with only a JSON object' }
]

describe('keepNote (T91)', () => {
  it('writes the note to the inbox after a running notes pass, with no request, and says so once', async () => {
    broadcast.mockReset()
    const running = Promise.withResolvers<string>()
    memoryAgentFor.mockReturnValue({ tools: {}, instructions: '', maxSteps: 6 })
    callProvider.mockReset().mockImplementationOnce(() => running.promise)
    addInboxNote.mockReset().mockReturnValueOnce(true).mockReturnValueOnce(false)
    void takeNotes(request, '{}')
    const kept = keepNote('Knows FFT')
    await Promise.resolve()
    expect(addInboxNote).not.toHaveBeenCalled()
    running.resolve('')
    await kept
    expect(addInboxNote.mock.calls[0].slice(0, 2)).toEqual(['/memories', 'Knows FFT'])
    await keepNote('Knows FFT')
    expect(broadcast).toHaveBeenCalledTimes(1)
    expect(callProvider).toHaveBeenCalledTimes(1)
  })

  it('never throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    addInboxNote.mockReset().mockImplementation(() => {
      throw new Error('disk full')
    })
    await expect(keepNote('x')).resolves.toBeUndefined()
  })
})

describe('takeNotes (T91)', () => {
  const agent = { tools: {}, instructions: 'MEMORY RULES', maxSteps: 6, toolsRequired: true }

  beforeEach(() => {
    callProvider.mockReset().mockResolvedValue('noted a gap in recursion')
    memoryAgentFor.mockReset().mockReturnValue(agent)
    catalog.noTools = false
  })

  it('continues the guidance request, with the rules in the last message so the prefix is cached', async () => {
    await takeNotes(request, '{"title": "Base cases", "marks": [], "notes": true}')

    expect(memoryAgentFor).toHaveBeenCalledWith('notes')
    const [messages, role, signal, usedAgent, kind] = callProvider.mock.calls[0]
    expect(messages.slice(0, 4)).toEqual(request)
    expect(messages[4]).toEqual({
      role: 'assistant',
      content: '{"title": "Base cases", "marks": [], "notes": true}'
    })
    expect(messages[5].role).toBe('user')
    expect(messages[5].content).toContain('MEMORY RULES')
    expect(messages[0]).toEqual(request[0])
    expect(role).toBe('chat')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(usedAgent).toMatchObject({ instructions: '', maxSteps: 6 })
    expect(kind).toBe('notes')
  })

  it('says what it is doing while it runs', async () => {
    const memory_edit = { execute: vi.fn(async () => 'ok') }
    memoryAgentFor.mockReturnValue({ ...agent, tools: { memory_edit } })
    callProvider.mockImplementationOnce(async (_messages, _role, _signal, used) => {
      await used.tools.memory_edit.execute({ path: 'recursion.md' }, {})
      return ''
    })
    const said: string[] = []
    await takeNotes(request, '{}', (label) => said.push(label))
    expect(said).toEqual(['Taking notes', 'Updating a note: recursion.md'])
  })

  it('takes one pass at a time and never throws', async () => {
    const order: string[] = []
    const first = Promise.withResolvers<string>()
    callProvider.mockImplementationOnce(async () => {
      order.push('first start')
      await first.promise
      order.push('first end')
      return ''
    })
    callProvider.mockImplementationOnce(async () => {
      order.push('second')
      throw new Error('API error 500')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const a = takeNotes(request, '{}')
    const b = takeNotes(request, '{}')
    await Promise.resolve()
    first.resolve('')
    await expect(Promise.all([a, b])).resolves.toEqual([undefined, undefined])
    expect(order).toEqual(['first start', 'first end', 'second'])
  })

  it('does nothing without memory tools, and is impossible on a model without tools', async () => {
    memoryAgentFor.mockReturnValue(undefined)
    await takeNotes(request, '{}')
    expect(callProvider).not.toHaveBeenCalled()

    expect(canTakeNotes()).toBe(true)
    catalog.noTools = true
    expect(canTakeNotes()).toBe(false)
  })
})
