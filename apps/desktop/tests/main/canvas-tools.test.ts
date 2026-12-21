import { describe, expect, it } from 'vitest'
import type { ToolSet } from 'ai'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import type { ImageInput } from '@delta/core/messages'
import { CANVAS_PREVIEW_LIMIT, CANVAS_SPAWN_LIMITS } from '@delta/core/prompts'
import { createCanvasTools, withCanvasTools } from '../../src/main/canvas-tools'

function run(tools: ToolSet, name: string, input: Record<string, string | number>): unknown {
  const execute = tools[name].execute as (input: unknown, options: unknown) => unknown
  return execute(input, { toolCallId: 'call', messages: [] })
}

const agent = { tools: {}, instructions: 'Memory rules.', maxSteps: 10 }

describe('canvas tools', () => {
  it('report each card to the window and say so to the model', () => {
    const spawned: CanvasSpawn[] = []
    const tools = createCanvasTools({ explore: true }, (spawn) => spawned.push(spawn))
    const reply = run(tools, 'canvas_add_visual', {
      title: 'Parabola',
      content: '```graph\ny = x^2\n```',
      width: 'large',
      relation: 'graphed as'
    })
    run(tools, 'canvas_add_explore', { question: 'What is a vertex?', relation: 'has a' })
    expect(reply).toMatch(/Added/)
    expect(spawned.map((spawn) => spawn.kind)).toEqual(['visual', 'explore'])
    expect(spawned[0]).toMatchObject({ width: 'large' })
  })

  it('pass the role of an exploration on, so the window can place it on its side', () => {
    const spawned: CanvasSpawn[] = []
    const tools = createCanvasTools({ explore: true }, (spawn) => spawned.push(spawn))
    run(tools, 'canvas_add_explore', {
      question: 'What is a set?',
      role: 'background',
      relation: 'uses'
    })
    expect(spawned).toEqual([
      { kind: 'explore', question: 'What is a set?', relation: 'uses', role: 'background' }
    ])
  })

  it('refuse cards past the limit for one answer', () => {
    const spawned: CanvasSpawn[] = []
    const tools = createCanvasTools({ explore: true }, (spawn) => spawned.push(spawn))
    const replies = Array.from({ length: CANVAS_SPAWN_LIMITS.explore + 1 }, (_, i) =>
      run(tools, 'canvas_add_explore', { question: `Why ${i}?`, relation: '' })
    )
    expect(spawned).toHaveLength(CANVAS_SPAWN_LIMITS.explore)
    expect(replies.at(-1)).toMatch(/Not added/)
  })

  it('refuse an empty card without spending one of the answer cards', () => {
    const spawned: CanvasSpawn[] = []
    const tools = createCanvasTools({ explore: true }, (spawn) => spawned.push(spawn))
    const blank = run(tools, 'canvas_add_visual', {
      title: 'Graph',
      content: '  \n ',
      relation: ''
    })
    const empty = run(tools, 'canvas_add_explore', { question: ' ', relation: 'asks' })
    expect(blank).toMatch(/Not added/)
    expect(empty).toMatch(/Not added/)
    expect(spawned).toHaveLength(0)
    const replies = Array.from({ length: CANVAS_SPAWN_LIMITS.visual }, () =>
      run(tools, 'canvas_add_visual', { title: '', content: '```graph\ny = x\n```', relation: '' })
    )
    expect(replies.every((reply) => /^Added/.test(String(reply)))).toBe(true)
    expect(spawned).toHaveLength(CANVAS_SPAWN_LIMITS.visual)
  })

  it('answer at most two explorations, each question once', () => {
    expect(CANVAS_SPAWN_LIMITS.explore).toBe(2)
    expect(Object.keys(CANVAS_SPAWN_LIMITS)).toEqual(['explore', 'visual'])
    const spawned: CanvasSpawn[] = []
    const tools = createCanvasTools({ explore: true }, (spawn) => spawned.push(spawn))
    run(tools, 'canvas_add_explore', { question: 'What is a set?', role: 'deeper', relation: '' })
    const again = run(tools, 'canvas_add_explore', { question: 'what is a set?', relation: '' })
    const second = run(tools, 'canvas_add_explore', { question: 'Why sets?', relation: '' })
    const third = run(tools, 'canvas_add_explore', { question: 'Who?', relation: '' })
    expect(again).toMatch(/already/)
    expect(second).toMatch(/^Added/)
    expect(third).toMatch(/Not added.*cards/)
    expect(spawned).toHaveLength(2)
  })

  it('leave out exploration for a card the model added itself', () => {
    const tools = createCanvasTools({ explore: false }, () => undefined)
    expect(Object.keys(tools)).toEqual(['canvas_add_visual'])
  })

  it('join the memory tools, with their instructions and more steps', () => {
    const merged = withCanvasTools(agent, { explore: true }, () => undefined)
    expect(Object.keys(merged?.tools ?? {})).toContain('canvas_add_explore')
    expect(Object.keys(merged?.tools ?? {})).not.toContain('canvas_suggest')
    expect(merged?.instructions).toMatch(/^Memory rules\.\n\n.*canvas/s)
    expect(merged?.maxSteps).toBeGreaterThan(agent.maxSteps)
  })

  it('are not offered to a model that holds no tools', () => {
    expect(withCanvasTools(undefined, { explore: true }, () => undefined)).toBeUndefined()
  })

  it('let a model that reads images look at a visual first, the picture following the result (#117)', async () => {
    const toolImages = new Map<string, ImageInput[]>()
    const asked: Array<[string, number]> = []
    const tools = createCanvasTools({ explore: false, preview: true }, () => undefined, {
      toolImages,
      render: async (markdown, stage) => {
        asked.push([markdown, stage])
        return { text: 'Visual 1 (scene): it drew.', image: 'cG5n' }
      }
    })
    expect(Object.keys(tools)).toEqual(['canvas_add_visual', 'canvas_preview_visual'])
    const reply = await run(tools, 'canvas_preview_visual', {
      content: '```scene\nA -> B\n```',
      stage: 2.7
    })
    expect(reply).toMatch(/picture follows[\s\S]*Visual 1 \(scene\): it drew\./)
    expect(asked).toEqual([['```scene\nA -> B\n```', 2]])
    expect(toolImages.get('call')).toEqual([{ mediaType: 'image/png', data: 'cG5n' }])
    for (let look = 1; look < CANVAS_PREVIEW_LIMIT; look += 1) {
      await run(tools, 'canvas_preview_visual', { content: 'x', stage: 0 })
    }
    expect(await run(tools, 'canvas_preview_visual', { content: 'x', stage: 0 })).toMatch(
      /^Not drawn: this answer already looked/
    )
  })

  it('say so when a visual could not be drawn or gave no picture', async () => {
    const failing = createCanvasTools({ explore: false, preview: true }, () => undefined, {
      toolImages: new Map(),
      render: async () => {
        throw new Error('Rendering took too long.')
      }
    })
    expect(await run(failing, 'canvas_preview_visual', { content: 'x', stage: 0 })).toBe(
      'Not drawn: Rendering took too long.'
    )
    const blank = createCanvasTools({ explore: false, preview: true }, () => undefined, {
      toolImages: new Map(),
      render: async () => ({ text: 'No visual block was found.' })
    })
    expect(await run(blank, 'canvas_preview_visual', { content: 'x', stage: 0 })).toMatch(
      /no picture came back/
    )
  })

  it("offer the look only to a model that reads images, sharing the request's pictures", () => {
    const without = withCanvasTools(agent, { explore: false }, () => undefined)
    expect(Object.keys(without?.tools ?? {})).not.toContain('canvas_preview_visual')
    expect(without?.instructions).not.toMatch(/canvas_preview_visual/)
    const shared = new Map<string, ImageInput[]>()
    const withPreview = withCanvasTools(
      { ...agent, toolImages: shared },
      { explore: false, preview: true },
      () => undefined
    )
    expect(Object.keys(withPreview?.tools ?? {})).toContain('canvas_preview_visual')
    expect(withPreview?.instructions).toMatch(/canvas_preview_visual/)
    expect(withPreview?.toolImages).toBe(shared)
  })
})
