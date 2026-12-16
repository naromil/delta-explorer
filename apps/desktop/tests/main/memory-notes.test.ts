import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderMessage } from '@delta/core/messages'

const { callProvider, memoryAgentFor, catalog } = vi.hoisted(() => ({
  callProvider: vi.fn(),
  memoryAgentFor: vi.fn(),
  catalog: { noTools: false }
}))

vi.mock('../../src/main/provider', () => ({ callProvider }))
vi.mock('../../src/main/memory/tools', () => ({
  memoryAgentFor,
  catalogSaysNoTools: () => catalog.noTools
}))
vi.mock('../../src/main/context-budget', () => ({
  applyContextBudget: (messages: unknown) => messages
}))

import { canTakeNotes, takeNotes } from '../../src/main/memory/notes'

const request: ProviderMessage[] = [
  { role: 'system', content: 'You are Delta.' },
  { role: 'user', content: 'I never got recursion. How do base cases work?' },
  { role: 'assistant', content: 'A base case stops the recursion.' },
  { role: 'user', content: 'Reply with only a JSON object' }
]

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
