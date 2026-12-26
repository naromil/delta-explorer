import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tool } from 'ai'
import { z } from 'zod'

const config = vi.hoisted(() => ({ resolveRole: vi.fn(), usesDemoModel: vi.fn() }))

vi.mock('../../src/main/config', () => ({
  ...config,
  RoleUnassignedError: class RoleUnassignedError extends Error {}
}))
vi.mock('../../src/main/request-log', () => ({ logRequest: vi.fn(), cachedTokensOf: vi.fn() }))

import { soundSpawn } from '@delta/core/canvas-spawn'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import { flattenMarkdown } from '@delta/core/rich-text'
import { parseGuidanceReply } from '@delta/core/guidance'
import { parseTransformReply } from '@delta/core/transform'
import { parseVisual } from '@delta/ui/lib/visuals'
import type { VisualBlockKind } from '@delta/core/prompts'
import { callProviderStream, RoleUnassignedError } from '../../src/main/provider'
import {
  DEMO_ANSWERS,
  DEMO_TEXTS,
  demoContent,
  demoReply,
  isDemoAnswer
} from '../../src/main/demo-model'

const question = (content = 'hi'): { role: 'user'; content: string } => ({ role: 'user', content })
const answered = (index: number): { role: 'assistant'; content: string } => ({
  role: 'assistant',
  content: demoContent(DEMO_ANSWERS[index])
})
const textOf = (reply: ReturnType<typeof demoReply>): string => ('text' in reply ? reply.text : '')

describe('what the demo model replies', () => {
  it('answers in turn, and the same for the same conversation', () => {
    const ask = (...earlier: number[]): string =>
      textOf(
        demoReply('answer', {
          messages: [...earlier.flatMap((index) => [question(), answered(index)]), question()],
          tools: []
        })
      )
    expect(ask()).toBe(demoContent(DEMO_ANSWERS[0]))
    expect(ask(0)).toBe(demoContent(DEMO_ANSWERS[1]))
    expect(ask(0, 1, 2)).toBe(ask())
    expect(isDemoAnswer(ask())).toBe(true)
  })

  it('adds its card only where the tool is offered, and once', () => {
    const tools = ['canvas_add_visual', 'canvas_add_explore']
    expect(demoReply('answer', { messages: [question()], tools })).toMatchObject({
      tool: 'canvas_add_visual'
    })
    const after = [
      question(),
      { role: 'assistant', content: null },
      { role: 'tool', content: 'ok' }
    ]
    expect(demoReply('answer', { messages: after, tools })).toHaveProperty('text')
  })

  it('answers the question of its own follow-up card', () => {
    const own = DEMO_ANSWERS.find(({ card }) => card?.input.question)?.card?.input.question ?? ''
    const messages = [question(), answered(2), question(`${own}\n\nKeep it brief.`)]
    expect(textOf(demoReply('answer', { messages, tools: [] }))).toContain('soda bread')
  })

  it.each(DEMO_TEXTS)('marks passages that are in "$title"', (text) => {
    const reply = textOf(
      demoReply('guidance', {
        messages: [question(), { role: 'assistant', content: demoContent(text) }, question()],
        tools: []
      })
    )
    const { title, proposals } = parseGuidanceReply(reply)
    expect(title).toBe(text.title)
    expect(proposals).toHaveLength(text.marks.length)
    for (const { quote } of proposals) {
      expect(flattenMarkdown(demoContent(text))).toContain(quote)
    }
    expect(textOf(demoReply('title', { messages: [question(demoContent(text))], tools: [] }))).toBe(
      text.title
    )
  })

  it('rewrites a passage, and writes no note and no conversation title', () => {
    const request = { messages: [question()], tools: [] }
    expect(parseTransformReply(textOf(demoReply('transform', request)), 'some words')).toMatch(
      /demo model/
    )
    expect(demoReply('notes', request)).toEqual({ text: '' })
    expect(demoReply('conversation-title', request)).toEqual({ text: '' })
  })

  it('draws only what the app can draw, on cards the board accepts', () => {
    const written = DEMO_ANSWERS.flatMap(({ body, card }) => [body, card?.input.content ?? ''])
    const blocks = written.flatMap((text) => [...text.matchAll(/```(\w+)\n([\s\S]*?)```/g)])
    const visuals = blocks.filter(([, language]) => language !== 'python')
    expect(visuals.map(([, language]) => language)).toEqual(['graph', 'trace', 'flow'])
    for (const [, language, source] of visuals) {
      expect(parseVisual(language as VisualBlockKind, source)).not.toBeNull()
    }
    for (const { card } of DEMO_ANSWERS) {
      if (!card) continue
      const kind = card.tool === 'canvas_add_visual' ? 'visual' : 'explore'
      expect(soundSpawn({ kind, ...card.input } as unknown as CanvasSpawn)).toMatchObject({ kind })
    }
  })
})

describe('the demo model behind the provider', () => {
  beforeEach(() => {
    config.resolveRole.mockReturnValue(null)
    config.usesDemoModel.mockReturnValue(true)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('the demo model must not use the network')))
    )
  })

  it('runs the tool, then streams the answer, without the network', async () => {
    const added = vi.fn(() => 'Added the card beside your answer.')
    const agent = {
      tools: {
        canvas_add_visual: tool({
          description: 'adds',
          inputSchema: z.object({
            title: z.string(),
            content: z.string(),
            width: z.string(),
            relation: z.string()
          }),
          execute: added
        })
      },
      instructions: 'rules',
      maxSteps: 4
    }
    const chunks: string[] = []
    for await (const chunk of callProviderStream(
      [question()],
      'chat',
      undefined,
      agent,
      'answer'
    )) {
      chunks.push(chunk)
    }
    expect(added).toHaveBeenCalledTimes(1)
    expect(chunks.join('')).toBe(demoContent(DEMO_ANSWERS[0]))
    expect(chunks.length).toBeGreaterThan(10)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('stops when it is stopped, keeping what was written', async () => {
    const controller = new AbortController()
    let text = ''
    const run = async (): Promise<void> => {
      for await (const chunk of callProviderStream(
        [question()],
        'chat',
        controller.signal,
        undefined,
        'answer'
      )) {
        text += chunk
        if (text.length > 100) controller.abort()
      }
    }
    await expect(run()).rejects.toThrow('Generation stopped.')
    expect(demoContent(DEMO_ANSWERS[0]).startsWith(text)).toBe(true)
    expect(isDemoAnswer(text)).toBe(true)
  })

  it('leaves a role without a model unassigned once there is a connection', async () => {
    config.usesDemoModel.mockReturnValue(false)
    await expect(callProviderStream([question()], 'chat').next()).rejects.toBeInstanceOf(
      RoleUnassignedError
    )
  })
})
