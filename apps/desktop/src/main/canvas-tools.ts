import { tool } from 'ai'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import type { ImageInput } from '@delta/core/messages'
import { EXPLORE_ROLES, VISUAL_WIDTH_NAMES, soundSpawn } from '@delta/core/canvas-spawn'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import {
  CANVAS_PREVIEW_LIMIT,
  CANVAS_SPAWN_LIMITS,
  CANVAS_TOOL_DESCRIPTIONS,
  CANVAS_TOOL_FIELDS,
  buildCanvasToolInstructions
} from '@delta/core/prompts'
import type { RenderedVisual } from './materials/render'
import type { AgentTools } from './provider'

/** Memory steps plus one per card a canvas answer may add, and one per look at a visual. */
const CANVAS_EXTRA_STEPS =
  CANVAS_SPAWN_LIMITS.explore + CANVAS_SPAWN_LIMITS.visual + CANVAS_PREVIEW_LIMIT

/** What a canvas send asks for: the visual tool always, the exploration tool unless spawned. */
export interface CanvasToolOptions {
  explore: boolean
  /** The answer is an expansion's, which may turn into a visual card itself. */
  expansion?: boolean
  /**
   * Whether the model may look at a visual before adding it (#117 step 6): only a model that
   * reads images gets the tool, since it answers with a picture.
   */
  preview?: boolean
}

/** Loaded when first used, so the tools (and their tests) need no Electron window to load. */
async function drawInRenderWindow(markdown: string, stage: number): Promise<RenderedVisual> {
  const { renderVisual } = await import('./materials/render')
  return renderVisual(markdown, stage)
}

/** Where a look at a visual leaves its picture, and how it is drawn (a test may stand in). */
export interface CanvasPreview {
  toolImages: Map<string, ImageInput[]>
  render?: (markdown: string, stage: number) => Promise<RenderedVisual>
}

/**
 * The canvas tools for one request. They only report: each call hands the card to `onSpawn`,
 * which forwards it to the window that asked, so nothing here touches the canvas itself.
 */
export function createCanvasTools(
  options: CanvasToolOptions,
  onSpawn: (spawn: CanvasSpawn) => void,
  preview?: CanvasPreview
): ToolSet {
  const added = { explore: 0, visual: 0 }
  let looked = 0
  const look = async (content: string, stage: number, toolCallId: string): Promise<string> => {
    if (!preview) return 'Not drawn: previews are unavailable.'
    if (looked >= CANVAS_PREVIEW_LIMIT) {
      return `Not drawn: this answer already looked at ${CANVAS_PREVIEW_LIMIT} visuals.`
    }
    looked += 1
    try {
      const drawn = await (preview.render ?? drawInRenderWindow)(
        content,
        Math.max(0, Math.min(20, Math.trunc(stage) || 0))
      )
      if (drawn.image) {
        preview.toolImages.set(toolCallId, [{ mediaType: 'image/png', data: drawn.image }])
      }
      return [
        drawn.image
          ? 'Drawn as the user would see it in a card; the picture follows. The user does not see it.'
          : 'Drawn, but no picture came back; only this description is available.',
        drawn.text
      ].join('\n')
    } catch (err) {
      return `Not drawn: ${err instanceof Error ? err.message : 'the visual could not be drawn.'}`
    }
  }
  const asked = new Set<string>()
  const add = (raw: CanvasSpawn): string => {
    // The window drops a card with nothing in it, so it is refused here and costs no slot.
    const spawn = soundSpawn(raw)
    if (!spawn) return 'Not added: the card was empty.'
    if (added[spawn.kind] >= CANVAS_SPAWN_LIMITS[spawn.kind]) {
      return `Not added: this answer already has ${CANVAS_SPAWN_LIMITS[spawn.kind]} such cards.`
    }
    if (spawn.kind === 'explore') {
      // One question is answered once.
      const key = spawn.question.toLowerCase()
      if (asked.has(key)) return 'Not added: that question is already on the canvas.'
      asked.add(key)
    }
    added[spawn.kind] += 1
    onSpawn(spawn)
    return 'Added the card beside your answer.'
  }
  const relation = z.string().describe(CANVAS_TOOL_FIELDS.relation)
  return {
    canvas_add_visual: tool({
      description: CANVAS_TOOL_DESCRIPTIONS.visual,
      inputSchema: z.object({
        title: z.string().describe(CANVAS_TOOL_FIELDS.title),
        content: z.string().describe(CANVAS_TOOL_FIELDS.content),
        width: z.enum([...VISUAL_WIDTH_NAMES]).describe(CANVAS_TOOL_FIELDS.width),
        relation
      }),
      execute: ({ title, content, width, relation }) =>
        add({ kind: 'visual', title, content, width, relation })
    }),
    ...(options.preview && preview
      ? {
          canvas_preview_visual: tool({
            description: CANVAS_TOOL_DESCRIPTIONS.preview,
            inputSchema: z.object({
              content: z.string().describe(CANVAS_TOOL_FIELDS.content),
              stage: z.number().describe(CANVAS_TOOL_FIELDS.stage)
            }),
            execute: ({ content, stage }, { toolCallId }) => look(content, stage, toolCallId)
          })
        }
      : {}),
    ...(options.explore
      ? {
          canvas_add_explore: tool({
            description: CANVAS_TOOL_DESCRIPTIONS.explore,
            inputSchema: z.object({
              question: z.string().describe(CANVAS_TOOL_FIELDS.question),
              role: z.enum([...EXPLORE_ROLES]).describe(CANVAS_TOOL_FIELDS.role),
              length: z
                .enum(['none', 'brief', 'standard', 'detailed'])
                .describe(CANVAS_TOOL_FIELDS.length),
              relation
            }),
            execute: ({ question, role, length, relation }) =>
              add({
                kind: 'explore',
                question,
                relation,
                role,
                ...(length === 'none' ? {} : { length })
              })
          })
        }
      : {})
  }
}

/**
 * `agent` (the memory tools) with the canvas tools added. Undefined stays undefined: that is
 * a model the catalog says holds no tools, which would not get these either.
 */
export function withCanvasTools(
  agent: AgentTools | undefined,
  options: CanvasToolOptions,
  onSpawn: (spawn: CanvasSpawn) => void
): AgentTools | undefined {
  if (!agent) return undefined
  const toolImages = agent.toolImages ?? new Map<string, ImageInput[]>()
  return {
    ...agent,
    tools: { ...agent.tools, ...createCanvasTools(options, onSpawn, { toolImages }) },
    ...(options.preview ? { toolImages } : {}),
    instructions: `${agent.instructions}\n\n${buildCanvasToolInstructions(options.explore, options.preview === true, options.expansion === true)}`,
    maxSteps: agent.maxSteps + CANVAS_EXTRA_STEPS
  }
}
