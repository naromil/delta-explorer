/* The notes pass, ported from Delta Explorer's src/main/memory/notes.ts.
 *
 * After a chat or canvas answer, the same model reads the exchange once more and, when the user
 * showed something that should change later answers, writes quick notes with the memory tools. It
 * runs in the background once the answer is on screen. The desktop's guidance pass says whether
 * an exchange is worth a note; the extension has none, so this pass decides that itself, and
 * usually ends after one short reply. Look-ups and page expansions wait for the dream (kb.js). */

import { localDate } from '@delta/core/memory-notes';
import { buildNotesInstruction } from '../shared/prompts.js';
import { buildContextBudget } from './context.js';
import { keepAlive } from './keep-alive.js';
import { memoryAgentFor } from './memory-tools.js';
import { callProvider } from './provider.js';

const NOTES_TIMEOUT_MS = 120_000;

/** One pass at a time, so two answers finishing together never edit the same note at once. */
let queue = Promise.resolve();

async function runNotesPass(request, answer, role, target, onMemoryChanged) {
  const { agent } = await memoryAgentFor('notes', target, request, onMemoryChanged);
  if (!agent) return;
  // The rules go in the last message, so the conversation before it stays as it was sent.
  const messages = [
    ...request,
    { role: 'assistant', content: answer },
    { role: 'user', content: buildNotesInstruction(agent.instructions, localDate(new Date()), false) }
  ];
  await callProvider(await buildContextBudget(messages, target), role, {
    target,
    agent: { ...agent, instructions: '' },
    signal: AbortSignal.timeout(NOTES_TIMEOUT_MS)
  });
}

/** Takes notes on a finished answer; `request` is the messages it answered. Never throws. */
export function takeNotes(request, answer, { role, target, onMemoryChanged }) {
  const release = keepAlive();
  queue = queue
    .then(() => runNotesPass(request, answer, role, target, onMemoryChanged))
    .catch((err) => console.warn('Could not take notes:', err))
    .finally(release);
  return queue;
}
