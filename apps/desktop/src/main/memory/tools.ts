import { BrowserWindow } from 'electron'
import { tool } from 'ai'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import { isBeliefPath } from '@delta/core/beliefs'
import {
  buildExpandMemoryPrompt,
  buildMemoryPrompt,
  MEMORY_PATH_HINT,
  MEMORY_TOOL_DESCRIPTIONS
} from '@delta/core/prompts'
import type { RoleId } from '../../shared/models'
import { loadAppSettings, resolveRole } from '../config'
import type { AgentTools, ProviderMessage } from '../provider'
import { getCachedModel } from '../services/model-catalog'
import { withInstructions } from '../streaming'
import {
  editMemory,
  grepMemories,
  listMemories,
  makeMemoryDirectory,
  memoriesDir,
  memoryRelativePath,
  MemoryError,
  moveMemory,
  readAutoLoadedMemories,
  readMemory,
  removeMemory,
  writeMemory
} from './store'

const ASSISTANT_MAX_STEPS = 10
/** The notes pass edits a line or two (T91); a few steps are plenty. */
const NOTES_MAX_STEPS = 6
/** The curator reads, rewrites several files and refreshes meta-files in one pass. */
const CURATOR_MAX_STEPS = 25

/**
 * Which request the tools are for (T91): the answer only reads, so the user never waits on a
 * note; the notes pass after it and the daily dream write.
 */
export type MemoryMode = 'answer' | 'notes' | 'curator'

const READ_TOOL_NAMES = ['memory_ls', 'memory_cat', 'memory_grep']

function readOnly(tools: ToolSet): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => READ_TOOL_NAMES.includes(name))
  )
}

const pathInput = z.string().describe(MEMORY_PATH_HINT)

/** The model reads a failure as a tool result and can correct itself; absolute paths stay out. */
function report(operation: () => string): string {
  try {
    return operation()
  } catch (err) {
    if (err instanceof MemoryError) return `Error: ${err.message}`
    const code = (err as NodeJS.ErrnoException).code ?? 'unknown'
    return `Error: the filesystem refused this operation (${code}).`
  }
}

/**
 * What the tools can see of `beliefs/` (#129): only the curator, and only while belief notes
 * are switched on, reads or writes there. Hidden, the folder is as if it did not exist.
 */
export interface MemoryToolOptions {
  hideBeliefs?: boolean
}

function withoutBeliefLines(listing: string, empty: string): string {
  const lines = listing.split('\n').filter((line) => !isBeliefPath(line))
  return lines.length > 0 ? lines.join('\n') : empty
}

/** The layout the prompt shows, without `beliefs/` when it is hidden. */
export function memoryLayout(root: string, hideBeliefs: boolean): string {
  const layout = listMemories(root)
  return hideBeliefs ? withoutBeliefLines(layout, '(empty)') : layout
}

export function createMemoryTools(
  root: string,
  onChange: () => void,
  options: MemoryToolOptions = {}
): ToolSet {
  const hidden = (path: string): boolean => {
    if (!options.hideBeliefs) return false
    try {
      return isBeliefPath(memoryRelativePath(root, path))
    } catch {
      return false
    }
  }
  /** A hidden path reads as missing, worded like the store's own refusal. */
  const guard = (operation: () => string, ...paths: string[]): string => {
    const blocked = paths.find(hidden)
    return blocked ? `Error: No such file or directory: ${blocked}` : operation()
  }
  const mutate = (operation: () => string, ...paths: string[]): string =>
    report(() =>
      guard(
        () => {
          const result = operation()
          onChange()
          return result
        },
        ...paths
      )
    )
  const read = (operation: () => string, empty: string, ...paths: string[]): string =>
    report(() =>
      guard(
        () => {
          const result = operation()
          return options.hideBeliefs ? withoutBeliefLines(result, empty) : result
        },
        ...paths
      )
    )

  return {
    memory_ls: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.ls,
      inputSchema: z.object({ path: pathInput }),
      execute: ({ path }) => read(() => listMemories(root, path), '(empty)', path)
    }),
    memory_cat: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.cat,
      inputSchema: z.object({ path: pathInput }),
      execute: ({ path }) => report(() => guard(() => readMemory(root, path), path))
    }),
    memory_grep: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.grep,
      inputSchema: z.object({ text: z.string(), path: pathInput }),
      execute: ({ text, path }) => read(() => grepMemories(root, text, path), '(no matches)', path)
    }),
    memory_write: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.write,
      inputSchema: z.object({ path: pathInput, content: z.string() }),
      execute: ({ path, content }) => mutate(() => writeMemory(root, path, content), path)
    }),
    memory_edit: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.edit,
      inputSchema: z.object({ path: pathInput, old_text: z.string(), new_text: z.string() }),
      execute: ({ path, old_text, new_text }) =>
        mutate(() => editMemory(root, path, old_text, new_text), path)
    }),
    memory_mkdir: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.mkdir,
      inputSchema: z.object({ path: pathInput }),
      execute: ({ path }) => mutate(() => makeMemoryDirectory(root, path), path)
    }),
    memory_mv: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.mv,
      inputSchema: z.object({ from: pathInput, to: pathInput }),
      execute: ({ from, to }) => mutate(() => moveMemory(root, from, to), from, to)
    }),
    memory_rm: tool({
      description: MEMORY_TOOL_DESCRIPTIONS.rm,
      inputSchema: z.object({ path: pathInput, recursive: z.boolean() }),
      execute: ({ path, recursive }) => mutate(() => removeMemory(root, path, recursive), path)
    })
  }
}

export function catalogSaysNoTools(role: RoleId): boolean {
  const resolved = resolveRole(role)
  if (!resolved) return false
  const model = getCachedModel(resolved.connection.providerType, resolved.model)
  return model !== null && !model.toolCall
}

/** Every window shows the indicator: the curator writes with no reply on screen to attach it to. */
export function broadcastMemoryUpdated(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    try {
      win.webContents.send('memory-updated')
    } catch (err) {
      console.warn('Failed to announce a memory update:', err)
    }
  }
}

/**
 * The memory tools for one request. Never throws: memory problems must not be why a
 * message fails. The notes pass and the dream treat `undefined` as nothing to do.
 */
export function memoryAgentFor(mode: MemoryMode): AgentTools | undefined {
  try {
    const curating = mode === 'curator'
    if (catalogSaysNoTools(curating ? 'kb-maintenance' : 'chat')) return undefined
    const root = memoriesDir()
    // Belief notes are the curator's to write and the guidance pass's to read, never the chat's.
    const hideBeliefs = !(curating && loadAppSettings().beliefNotes)
    const tools = createMemoryTools(root, broadcastMemoryUpdated, { hideBeliefs })
    return {
      tools: mode === 'answer' ? readOnly(tools) : tools,
      instructions: buildMemoryPrompt(
        memoryLayout(root, hideBeliefs),
        readAutoLoadedMemories(root),
        mode === 'answer' ? 'assistant' : mode
      ),
      maxSteps: curating
        ? CURATOR_MAX_STEPS
        : mode === 'notes'
          ? NOTES_MAX_STEPS
          : ASSISTANT_MAX_STEPS,
      toolsRequired: mode !== 'answer'
    }
  } catch (err) {
    console.warn('Memory tools are unavailable for this request:', err)
    return undefined
  }
}

/**
 * Adds the auto-loaded memories to an expand request whose model holds no tools. Never throws:
 * memory problems must not be why an expansion fails.
 */
export function withAutoLoadedMemories(messages: ProviderMessage[]): ProviderMessage[] {
  try {
    const prompt = buildExpandMemoryPrompt(readAutoLoadedMemories(memoriesDir()))
    return withInstructions(messages, prompt)
  } catch (err) {
    console.warn('Memories are unavailable for this expansion:', err)
    return messages
  }
}
