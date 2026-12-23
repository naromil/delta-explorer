import type { ToolSet } from 'ai'
import type { AgentTools } from './provider'

/**
 * What the assistant read to write an answer: the pages it opened and the files dropped on the
 * conversation. The pass after the answer holds no tools and gets only the conversation, so
 * without this it cannot know what the source says that the answer left out. Kept in memory only,
 * for the newest answers, and found again by the answer's own text.
 */

const READING_TOOLS = new Set(['web_fetch', 'materials_cat', 'materials_view'])
const KEPT_ANSWERS = 12

const kept = new Map<string, string[]>()

/** `agent` with every text its reading tools return also handed to `heard`; failures are not. */
export function withReading(
  agent: AgentTools | undefined,
  heard: (text: string) => void
): AgentTools | undefined {
  if (!agent) return agent
  const tools: ToolSet = {}
  for (const [name, tool] of Object.entries(agent.tools)) {
    const execute = tool.execute
    tools[name] =
      execute && READING_TOOLS.has(name)
        ? {
            ...tool,
            execute: async (input: unknown, options: Parameters<typeof execute>[1]) => {
              const result: unknown = await execute(input, options)
              if (typeof result === 'string' && !result.startsWith('Error:')) heard(result)
              return result
            }
          }
        : tool
  }
  return { ...agent, tools }
}

/** Keeps what `answer` was written from; an answer that read nothing is not kept. */
export function keepReading(answer: string, texts: readonly string[]): void {
  const key = answer.trim()
  if (key === '' || texts.length === 0) return
  kept.delete(key)
  kept.set(key, [...texts])
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT_ANSWERS) break
    kept.delete(oldest)
  }
}

/** What `answer` was written from, or nothing. */
export function readingOf(answer: string): readonly string[] {
  return kept.get(answer.trim()) ?? []
}
