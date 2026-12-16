import { buildNotesInstruction } from '@delta/core/prompts'
import type { ProviderMessage } from '@delta/core/messages'
import { applyContextBudget } from '../context-budget'
import { callProvider } from '../provider'
import { withToolActivity } from '../tool-activity'
import { catalogSaysNoTools, memoryAgentFor } from './tools'

/** The assistant's model: the notes are about the exchange it just answered. */
const NOTES_ROLE = 'chat'
const NOTES_TIMEOUT_MS = 120_000

/** One pass at a time, so two answers finishing together never edit the same note at once. */
let queue: Promise<unknown> = Promise.resolve()

/** Whether the notes pass could run at all: a model the catalog says holds no tools cannot. */
export function canTakeNotes(): boolean {
  try {
    return !catalogSaysNoTools(NOTES_ROLE)
  } catch {
    return false
  }
}

async function runNotesPass(
  request: ProviderMessage[],
  reply: string,
  report: (label: string) => void
): Promise<void> {
  const agent = withToolActivity(memoryAgentFor('notes'), report)
  if (!agent) return
  report('Taking notes')
  // The rules go in the last message, so the request before it is the guidance request
  // unchanged and the provider's prompt cache reuses it.
  const messages: ProviderMessage[] = [
    ...request,
    { role: 'assistant', content: reply },
    { role: 'user', content: buildNotesInstruction(agent.instructions) }
  ]
  await callProvider(
    applyContextBudget(messages, NOTES_ROLE),
    NOTES_ROLE,
    AbortSignal.timeout(NOTES_TIMEOUT_MS),
    { ...agent, instructions: '' },
    'notes'
  )
}

/**
 * The notes pass (T91), after the pass that marked the answer said the exchange is worth a
 * note: the assistant's model, with the memory tools, writes quick notes about the user. It runs
 * in the background, after the marks and title have gone to the window, and nothing of it enters
 * the conversation. `report` hears what it is doing, its tool calls included (T98). Never throws.
 */
export function takeNotes(
  request: ProviderMessage[],
  reply: string,
  report: (label: string) => void = () => {}
): Promise<void> {
  const pass = queue.then(() =>
    runNotesPass(request, reply, report).catch((err) => console.warn('Could not take notes:', err))
  )
  queue = pass
  return pass
}
