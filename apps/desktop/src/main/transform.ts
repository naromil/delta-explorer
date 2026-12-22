import type { ToolSet } from 'ai'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import type { ImageInput, ProviderMessage } from '@delta/core/messages'
import {
  CANVAS_PREVIEW_LIMIT,
  CANVAS_SPAWN_LIMITS,
  buildCanvasToolInstructions,
  buildTransformInstruction,
  buildTransformToolsNote
} from '@delta/core/prompts'
import {
  onOwnLines,
  parseTransformReply,
  partialTransformText,
  transformToolsDone
} from '@delta/core/transform'
import type { TransformReply } from '@delta/core/transform'
import type { RoleId } from '../shared/models'
import { createCanvasTools } from './canvas-tools'
import { applyContextBudget } from './context-budget'
import { autoLoadedNotes } from './guidance'
import { fitImagesToSupport, modelImageSupport } from './image-support'
import { memoryAgentFor } from './memory/tools'
import { callProviderStream } from './provider'
import type { AgentTools } from './provider'
import { createChunkBatcher, parseProviderMessages } from './streaming'

/** The assistant's model: the passage belongs to the answer it wrote. */
const TRANSFORM_ROLE: RoleId = 'chat'
const TRANSFORM_TIMEOUT_MS = 120_000
const PASSAGE_LIMIT = 60_000
const INSTRUCTION_LIMIT = 2000
const CONTEXT_LIMIT = 1000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** The steps a transform's tools may take before the closing reply: a few notes and cards. */
const TRANSFORM_TOOL_STEPS = 6

/** The tools a transform keeps from the answer (T121), and the rules for them. */
interface TransformTools {
  agent: AgentTools
  /** Rules for the last message, so the request before it stays the answer's (prompt cache). */
  note: string
}

/**
 * The answer's tools for a transform (T121): the memory tools that write notes, and, asked from a
 * card, the canvas tools that add cards beside it (`onCard` hears each). Each call that did
 * something goes to `onCall` by tool name. Undefined for a model the catalog says holds no tools.
 */
function transformTools(
  canvas: { explore: boolean } | undefined,
  onCard: (card: CanvasSpawn) => void,
  onCall: (name: string, result: unknown) => void
): TransformTools | undefined {
  const memory = memoryAgentFor('notes')
  if (!memory) return undefined
  const preview = canvas !== undefined && modelImageSupport(TRANSFORM_ROLE) !== 'no'
  const toolImages = new Map<string, ImageInput[]>()
  const tools: ToolSet = {
    ...memory.tools,
    ...(canvas ? createCanvasTools({ ...canvas, preview }, onCard, { toolImages }) : {})
  }
  const heard: ToolSet = {}
  for (const [name, tool] of Object.entries(tools)) {
    const execute = tool.execute
    heard[name] = execute
      ? {
          ...tool,
          execute: async (input: unknown, options: Parameters<typeof execute>[1]) => {
            const result: unknown = await execute(input, options)
            onCall(name, result)
            return result
          }
        }
      : tool
  }
  return {
    agent: {
      tools: heard,
      instructions: '',
      maxSteps:
        TRANSFORM_TOOL_STEPS +
        (canvas
          ? CANVAS_SPAWN_LIMITS.explore + CANVAS_SPAWN_LIMITS.visual + CANVAS_PREVIEW_LIMIT
          : 0) +
        1,
      ...(preview ? { toolImages } : {})
    },
    note: buildTransformToolsNote(
      memory.instructions,
      canvas ? buildCanvasToolInstructions(canvas.explore, preview) : ''
    )
  }
}

/** Whether a tool's result says it did what it was asked: a refused card begins "Not added". */
function didSomething(result: unknown): boolean {
  return !(typeof result === 'string' && /^(Not |Error)/.test(result))
}

/**
 * Transform (T90): rewrites a passage of the answer that ends `messages`, by the user's
 * instruction (blank simplifies). The assistant's model, with the auto-loaded notes so the
 * wording fits this user, and the answer's tools (T121): it may write notes, and asked from a
 * card (`canvas`) add cards beside it, which `onCard` hears. Text of a step that ended in tool
 * calls is not the rewrite. `onText` hears the whole rewrite so far as it is written (T98). Never throws:
 * a failure is `{ ok: false, error }`.
 */
export async function generateTransform(
  raw: unknown,
  onText: (text: string) => void = () => {},
  onCard: (card: CanvasSpawn) => void = () => {}
): Promise<TransformReply> {
  if (!isRecord(raw)) return { ok: false, error: 'Invalid request.' }
  const { passage, instruction } = raw
  const around = {
    before: typeof raw.before === 'string' ? raw.before.slice(-CONTEXT_LIMIT) : '',
    after: typeof raw.after === 'string' ? raw.after.slice(0, CONTEXT_LIMIT) : ''
  }
  const messages = parseProviderMessages(raw.messages)
  if (
    !messages ||
    messages.at(-1)?.role !== 'assistant' ||
    typeof passage !== 'string' ||
    passage.trim() === '' ||
    passage.length > PASSAGE_LIMIT ||
    typeof instruction !== 'string' ||
    instruction.length > INSTRUCTION_LIMIT
  ) {
    return { ok: false, error: 'Invalid request.' }
  }
  const fitted = fitImagesToSupport(messages, modelImageSupport(TRANSFORM_ROLE))
  if (!fitted) return { ok: false, error: 'Invalid request.' }
  const canvas = isRecord(raw.canvas) ? { explore: raw.canvas.explore === true } : undefined
  const called: string[] = []
  let reply = ''
  let shown = ''
  const batcher = createChunkBatcher((delta) => {
    shown += delta
    const text = partialTransformText(shown, passage)
    if (text !== null) onText(text)
  })
  const tools = transformTools(canvas, onCard, (name, result) => {
    if (didSomething(result)) called.push(name)
  })
  if (tools) {
    // A step that ended in tool calls wrote no rewrite: the rewrite starts over after it.
    tools.agent.onStepEnd = (finishReason) => {
      if (finishReason !== 'tool-calls') return
      batcher.flush()
      reply = ''
      shown = ''
    }
  }
  const request: ProviderMessage[] = [
    ...fitted,
    {
      role: 'user',
      content: buildTransformInstruction(
        passage,
        instruction,
        autoLoadedNotes(),
        around,
        tools?.note
      )
    }
  ]
  try {
    const signal = AbortSignal.timeout(TRANSFORM_TIMEOUT_MS)
    for await (const chunk of callProviderStream(
      applyContextBudget(request, TRANSFORM_ROLE),
      TRANSFORM_ROLE,
      signal,
      tools?.agent,
      'transform'
    )) {
      reply += chunk
      batcher.push(chunk)
    }
    const done = transformToolsDone(called)
    // A reply of tool calls alone, with no words after them, left the passage as it was.
    const parsed = parseTransformReply(reply, passage) ?? (done.length > 0 ? passage : null)
    if (parsed === null) return { ok: false, error: 'The model sent back nothing.' }
    const text = onOwnLines(parsed, around.before, around.after)
    return done.length > 0 ? { ok: true, text, done } : { ok: true, text }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    batcher.stop()
  }
}
