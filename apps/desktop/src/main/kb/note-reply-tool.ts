import { BrowserWindow } from 'electron'
import { tool } from 'ai'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import type { MaterialNote } from '@delta/core/dream-material'
import {
  NOTE_VERDICTS,
  REPLY_LIMIT,
  withNoteReply,
  type NoteVerdict
} from '@delta/core/note-replies'
import { NOTE_REPLY_TOOL_DESCRIPTION } from '@delta/core/prompts'
import { loadNoteReplies, saveNoteReplies } from './store'

/** Every window refreshes its notes: a reply was written or read. */
export function broadcastNoteReplies(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    try {
      win.webContents.send('note-replies-updated')
    } catch (err) {
      console.warn('Failed to announce a reply to a note:', err)
    }
  }
}

/** A note in one dream pass, with the conversation it is in. */
export interface PassNote extends MaterialNote {
  conversationId: string
  title: string
}

/**
 * The dream's `reply_to_note` (T122, #188: the reply goes with the daily curator, never a call of
 * its own): only the notes listed in this pass can be answered, each once.
 */
export function createNoteReplyTool(
  notes: readonly PassNote[],
  save: (reply: Parameters<typeof withNoteReply>[1]) => void = (reply) => {
    saveNoteReplies(withNoteReply(loadNoteReplies(), reply))
    broadcastNoteReplies()
  }
): ToolSet {
  const byId = new Map(notes.map((note) => [note.id, note]))
  const answered = new Set<string>()
  const answer = (id: string, reply: string, verdict?: string): string => {
    const note = byId.get(id.trim())
    if (!note) return `Error: no note with id ${id} in these conversations.`
    if (answered.has(note.id)) return `Error: note ${note.id} already has its reply.`
    const text = reply.trim()
    if (text === '') return 'Error: the reply is empty.'
    // A verdict the reply has no clear use for is simply left off.
    const mark = NOTE_VERDICTS.find((item) => item === verdict?.trim().toLowerCase())
    try {
      save({
        id: note.id,
        conversationId: note.conversationId,
        title: note.title,
        passage: note.passage,
        note: note.note,
        ...(note.question ? { question: note.question } : {}),
        reply: text.slice(0, REPLY_LIMIT),
        ...(mark ? { verdict: mark as NoteVerdict } : {}),
        at: new Date().toISOString()
      })
    } catch (err) {
      console.warn('Failed to save a reply to a note:', err)
      return 'Error: the reply could not be saved.'
    }
    answered.add(note.id)
    return `Saved the reply to note ${note.id}.`
  }
  const replyToNote = tool({
    description: NOTE_REPLY_TOOL_DESCRIPTION,
    inputSchema: z.object({
      id: z.string(),
      reply: z.string(),
      verdict: z.string()
    }),
    execute: (input) => answer(input.id, input.reply, input.verdict)
  })
  return { reply_to_note: replyToNote }
}
