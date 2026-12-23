import { describe, expect, it, vi } from 'vitest'
import { tool } from 'ai'
import { z } from 'zod'
import { keepReading, readingOf, withReading } from '../../src/main/answer-reading'
import type { AgentTools } from '../../src/main/provider'

function reader(result: string): AgentTools['tools'][string] {
  return tool({ inputSchema: z.object({}), execute: () => Promise.resolve(result) })
}

async function run(agent: AgentTools | undefined, name: string): Promise<unknown> {
  return await agent?.tools[name].execute?.({}, { toolCallId: 't', messages: [] })
}

describe('what an answer read', () => {
  it('hears the pages and files, not the notes, listings or failures', async () => {
    const heard = vi.fn()
    const agent = withReading(
      {
        tools: {
          web_fetch: reader('A page'),
          materials_cat: reader('A file'),
          materials_view: reader('Error: the page could not be read (gone).'),
          materials_ls: reader('a.md'),
          memory_cat: reader('Knows enzymes')
        },
        instructions: '',
        maxSteps: 4
      },
      heard
    )
    await expect(run(agent, 'web_fetch')).resolves.toBe('A page')
    for (const name of ['materials_cat', 'materials_view', 'materials_ls', 'memory_cat']) {
      await run(agent, name)
    }
    expect(heard.mock.calls).toEqual([['A page'], ['A file']])
    expect(withReading(undefined, heard)).toBeUndefined()
  })

  it('is found again by the answer, for the newest answers only', () => {
    keepReading('An answer. ', ['A page'])
    keepReading('Read nothing', [])
    expect(readingOf('An answer.')).toEqual(['A page'])
    expect(readingOf('Read nothing')).toEqual([])
    for (let n = 0; n < 12; n++) keepReading(`Answer ${n}`, ['x'])
    expect(readingOf('An answer.')).toEqual([])
    expect(readingOf('Answer 0')).toEqual(['x'])
  })
})
