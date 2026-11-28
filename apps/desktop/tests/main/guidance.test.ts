import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { callProviderStream, settings } = vi.hoisted(() => ({
  callProviderStream: vi.fn(),
  settings: { guidanceMarks: true }
}))

vi.mock('../../src/main/provider', () => ({ callProviderStream }))
vi.mock('../../src/main/config', () => ({ loadAppSettings: () => settings }))
vi.mock('../../src/main/image-support', () => ({
  modelImageSupport: () => 'unknown',
  fitImagesToSupport: (messages: unknown) => messages
}))
vi.mock('../../src/main/context-budget', () => ({
  applyContextBudget: (messages: unknown) => messages
}))
vi.mock('../../src/main/memory/store', () => ({
  memoriesDir: () => '/memories',
  readAutoLoadedMemories: () => [{ path: 'index-learning.md', content: 'Knows enzymes well.' }]
}))

import { generateGuidance } from '../../src/main/guidance'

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
    settings.guidanceMarks = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('asks the assistant after its answer, with the notes, and reads the proposals', async () => {
    callProviderStream.mockReturnValue(
      streamOf('[{"quote": "a lock and its key", "kind": "conflict", ', '"question": "Rigid?"}]')
    )
    await expect(generateGuidance(conversation)).resolves.toEqual([
      { quote: 'a lock and its key', kind: 'conflict', question: 'Rigid?' }
    ])
    const [messages, role, signal] = callProviderStream.mock.calls[0]
    expect(role).toBe('chat')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(messages.slice(0, 3)).toEqual(conversation)
    expect(messages[3].role).toBe('user')
    expect(messages[3].content).toContain('Knows enzymes well.')
  })

  it('asks nothing when the setting is off or the request does not end with an answer', async () => {
    settings.guidanceMarks = false
    await expect(generateGuidance(conversation)).resolves.toEqual([])
    settings.guidanceMarks = true
    await expect(generateGuidance(conversation.slice(0, 2))).resolves.toEqual([])
    await expect(generateGuidance('junk')).resolves.toEqual([])
    expect(callProviderStream).not.toHaveBeenCalled()
  })

  it('is no marks when the model fails', async () => {
    callProviderStream.mockImplementation(async function* () {
      yield '['
      throw new Error('connection reset')
    })
    await expect(generateGuidance(conversation)).resolves.toEqual([])
  })
})
