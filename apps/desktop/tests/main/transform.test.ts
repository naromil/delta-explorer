import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolSet } from 'ai'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import type { AgentTools } from '../../src/main/provider'

/** Each test scripts the model: text, tool calls (by name and input) and step ends. */
type Step = { text?: string; call?: { name: string; input: unknown }; end?: string }
const { script, seen, memoryAgentFor } = vi.hoisted(() => ({
  script: { steps: [] as Step[] },
  seen: { agent: undefined as AgentTools | undefined, prompt: '' },
  memoryAgentFor: vi.fn()
}))

vi.mock('../../src/main/provider', () => ({
  callProviderStream: async function* (
    messages: Array<{ content: string }>,
    _role: string,
    _signal: unknown,
    agent?: AgentTools
  ) {
    seen.agent = agent
    seen.prompt = messages.at(-1)?.content ?? ''
    for (const step of script.steps) {
      if (step.text !== undefined) yield step.text
      if (step.call) {
        const execute = agent?.tools[step.call.name]?.execute as (
          input: unknown,
          options: unknown
        ) => Promise<unknown>
        await execute(step.call.input, { toolCallId: 'c', messages: [] })
      }
      if (step.end) agent?.onStepEnd?.(step.end)
    }
  }
}))
vi.mock('../../src/main/memory/tools', () => ({ memoryAgentFor }))
vi.mock('../../src/main/guidance', () => ({ autoLoadedNotes: () => [] }))
vi.mock('../../src/main/image-support', () => ({
  modelImageSupport: () => 'no',
  fitImagesToSupport: (messages: unknown) => messages
}))
vi.mock('../../src/main/context-budget', () => ({
  applyContextBudget: (messages: unknown) => messages
}))

import { generateTransform } from '../../src/main/transform'

const memoryTools: ToolSet = {
  memory_cat: { inputSchema: {} as never, execute: async () => 'contents' },
  memory_write: { inputSchema: {} as never, execute: async () => 'Written.' }
}

const request = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  messages: [
    { role: 'user', content: 'What is a set?' },
    { role: 'assistant', content: 'A set is a collection.' }
  ],
  passage: 'A set is a collection.',
  instruction: 'take a note that I know sets',
  ...extra
})

describe('generateTransform with the answer tools (T121)', () => {
  beforeEach(() => {
    script.steps = []
    memoryAgentFor.mockReset()
    memoryAgentFor.mockReturnValue({
      tools: memoryTools,
      instructions: 'NOTE RULES',
      maxSteps: 6,
      toolsRequired: true
    })
  })

  it('takes a note and leaves the passage, saying so', async () => {
    script.steps = [
      { text: 'I will note that.', call: { name: 'memory_write', input: {} }, end: 'tool-calls' },
      { text: '\n\n' },
      { text: '[[unchanged]]', end: 'stop' }
    ]
    const reply = await generateTransform(request())
    expect(reply).toEqual({ ok: true, text: 'A set is a collection.', done: ['took a note'] })
    expect(memoryAgentFor).toHaveBeenCalledWith('notes')
    expect(seen.agent?.toolsRequired).toBeUndefined()
    expect(seen.prompt).toContain('NOTE RULES')
    expect(seen.prompt).not.toContain('add cards')
  })

  it('drops the words before a tool step from the rewrite', async () => {
    script.steps = [
      { text: 'Let me look.', call: { name: 'memory_cat', input: {} }, end: 'tool-calls' },
      { text: '\n\nA set is a bag of things.', end: 'stop' }
    ]
    const reply = await generateTransform(request({ instruction: '' }))
    expect(reply).toEqual({ ok: true, text: 'A set is a bag of things.' })
  })

  it('puts a code block on lines of its own where the passage stood inside a line', async () => {
    script.steps = [{ text: '```js\nnew Set()\n```', end: 'stop' }]
    const reply = await generateTransform(
      request({ instruction: 'show it in code', before: 'First. ', after: ' Then more.' })
    )
    expect(reply).toEqual({ ok: true, text: '\n\n```js\nnew Set()\n```\n\n' })
  })

  it('counts a tool step with no words after it as no change', async () => {
    script.steps = [{ call: { name: 'memory_write', input: {} }, end: 'tool-calls' }]
    const reply = await generateTransform(request())
    expect(reply).toEqual({ ok: true, text: 'A set is a collection.', done: ['took a note'] })
  })

  it('adds cards beside a board card, and only there', async () => {
    const cards: CanvasSpawn[] = []
    script.steps = [
      {
        call: {
          name: 'canvas_add_explore',
          input: { question: 'What is a subset?', role: 'deeper', relation: 'has' }
        },
        end: 'tool-calls'
      },
      { text: '[[unchanged]]', end: 'stop' }
    ]
    const reply = await generateTransform(
      request({ canvas: { explore: true } }),
      () => {},
      (card) => cards.push(card)
    )
    expect(cards.map((card) => card.kind)).toEqual(['explore'])
    expect(reply).toMatchObject({ ok: true, done: ['added a card'] })
    expect(seen.prompt).toContain('add cards beside the answer')

    await generateTransform(request())
    expect(Object.keys(seen.agent?.tools ?? {})).not.toContain('canvas_add_explore')
  })

  it('runs without tools for a model that holds none', async () => {
    memoryAgentFor.mockReturnValue(undefined)
    script.steps = [{ text: 'Sets collect things.', end: 'stop' }]
    const reply = await generateTransform(request({ instruction: 'shorter' }))
    expect(reply).toEqual({ ok: true, text: 'Sets collect things.' })
    expect(seen.agent).toBeUndefined()
  })
})
