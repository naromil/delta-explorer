import { localDate } from '@delta/core/memory-notes'
import { buildNotesInstruction } from '@delta/core/prompts'
import type { ProviderMessage } from '@delta/core/messages'
import { applyContextBudget } from '../context-budget'
import { callProvider } from '../provider'
import { withToolActivity } from '../tool-activity'
import { addInboxNote, memoriesDir } from './store'
import { broadcastMemoryUpdated, catalogSaysNoTools, memoryAgentFor } from './tools'

/** The assistant's model: the notes are about the exchange it just answered. */
const NOTES_ROLE = 'chat'
const NOTES_TIMEOUT_MS = 120_000

/** One pass at a time, so two answers finishing together never edit the same note at once. */
let queue: Promise<unknown> = Promise.resolve()

/** Whether the user can have something remembered: a model the catalog says holds no tools cannot. */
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
    { role: 'user', content: buildNotesInstruction(agent.instructions, localDate(new Date())) }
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
 * Keeps the note the pass after an answer wrote about the user (T91): one dated line in the inbox,
 * written here, so it costs no request. It waits for a running notes pass, which may be editing
 * the same file. Never throws.
 */
export function keepNote(note: string): Promise<void> {
  const pass = queue.then(() => {
    try {
      if (addInboxNote(memoriesDir(), note, localDate(new Date()))) broadcastMemoryUpdated()
    } catch (err) {
      console.warn('Could not keep a note:', err)
    }
  })
  queue = pass
  return pass
}

/**
 * The notes pass (T91), when the pass that marked the answer said the user asked to have
 * something remembered, corrected or forgotten: the assistant's model, with the memory tools. It runs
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
