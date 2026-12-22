import { join } from 'path'
import { readFileSync, existsSync, mkdirSync, renameSync } from 'fs'
import { app } from 'electron'
import { emptyKbState, normalizeKbState, type KbPersistedState } from '../../shared/kb'
import { LEARNING_PREFERENCES_FILE } from '@delta/core/prompts'
import {
  correctionOf,
  localDate,
  soundCorrections,
  type MemoryCorrection
} from '@delta/core/memory-notes'
import { soundNoteReplies, type NoteReply } from '@delta/core/note-replies'
import { memoriesDir, writeMemory } from '../memory/store'
import { writeFileAtomicSync } from '../services/atomic-file'

/* ---- KB directory ---- */
function kbDir(): string {
  const dir = join(app.getPath('userData'), 'kb')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/* ---- Maintenance state ---- */
export function loadKbState(): KbPersistedState {
  let statePath = ''
  try {
    statePath = join(kbDir(), 'state.json')
    if (!existsSync(statePath)) return emptyKbState()
    return normalizeKbState(JSON.parse(readFileSync(statePath, 'utf-8')))
  } catch (err) {
    if (statePath) console.warn(`Failed to read KB state at ${statePath}:`, err)
    return emptyKbState()
  }
}

export function saveKbState(state: KbPersistedState): void {
  writeFileAtomicSync(join(kbDir(), 'state.json'), JSON.stringify(normalizeKbState(state), null, 2))
}

/* ---- What the dream has read ---- */

/** Conversation id → keys of the items a dream has read (T91, `buildConversationMaterial`). */
export type ReviewedKeys = Record<string, string[]>

export function loadReviewedKeys(): ReviewedKeys {
  try {
    const path = join(kbDir(), 'reviewed.json')
    if (!existsSync(path)) return {}
    const raw: unknown = JSON.parse(readFileSync(path, 'utf-8'))
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
    const keys: ReviewedKeys = {}
    for (const [id, list] of Object.entries(raw)) {
      if (Array.isArray(list)) keys[id] = list.filter((key) => typeof key === 'string')
    }
    return keys
  } catch (err) {
    console.warn('Failed to read what the dream has reviewed:', err)
    return {}
  }
}

export function saveReviewedKeys(keys: ReviewedKeys): void {
  writeFileAtomicSync(join(kbDir(), 'reviewed.json'), JSON.stringify(keys))
}

/* ---- Replies to the user's notes (T122) ---- */

/**
 * The dream's replies to notes on highlights, apart from the conversations: it writes them while a
 * conversation may be open and saving, which would overwrite a reply stored in the record.
 */
export function loadNoteReplies(): NoteReply[] {
  try {
    const path = join(kbDir(), 'note-replies.json')
    if (!existsSync(path)) return []
    return soundNoteReplies(JSON.parse(readFileSync(path, 'utf-8')))
  } catch (err) {
    console.warn('Failed to read the replies to your notes:', err)
    return []
  }
}

export function saveNoteReplies(replies: NoteReply[]): void {
  writeFileAtomicSync(join(kbDir(), 'note-replies.json'), JSON.stringify(replies, null, 1))
}

/**
 * A deleted conversation takes its passages, the user's notes on them and the replies with it, and
 * what the dream had read of it. True when a reply went.
 */
export function forgetConversation(id: string): boolean {
  const { [id]: read, ...keys } = loadReviewedKeys()
  if (read) saveReviewedKeys(keys)
  const replies = loadNoteReplies()
  const kept = replies.filter((reply) => reply.conversationId !== id)
  if (kept.length === replies.length) return false
  saveNoteReplies(kept)
  return true
}

/* ---- What the user corrected by hand ---- */

/** Changes made on the Memory page since the last dream, which reads them once. */
export function loadCorrections(): MemoryCorrection[] {
  try {
    const path = join(kbDir(), 'corrections.json')
    if (!existsSync(path)) return []
    return soundCorrections(JSON.parse(readFileSync(path, 'utf-8')))
  } catch (err) {
    console.warn('Failed to read what you corrected in memory:', err)
    return []
  }
}

function saveCorrections(corrections: MemoryCorrection[]): void {
  const path = join(kbDir(), 'corrections.json')
  writeFileAtomicSync(path, JSON.stringify(soundCorrections(corrections), null, 1))
}

/** Keeps what a save or a delete (`after` null) changed. Never throws: the change itself stands. */
export function recordCorrection(path: string, before: string, after: string | null): void {
  try {
    const correction = correctionOf(path, before, after, localDate(new Date()))
    if (correction) saveCorrections([...loadCorrections(), correction])
  } catch (err) {
    console.warn('Failed to keep a correction for the next review:', err)
  }
}

/** Drops the corrections a finished pass was given; one made meanwhile waits for the next. */
export function clearCorrections(read: readonly MemoryCorrection[]): void {
  if (read.length === 0) return
  const done = new Set(read.map((item) => JSON.stringify(item)))
  saveCorrections(loadCorrections().filter((item) => !done.has(JSON.stringify(item))))
}

/* ---- Legacy prompt ---- */

/**
 * Carries the learned prompt from older versions into the document base, once. The old
 * file is renamed rather than checked again, so a later "forget this" cannot bring it back.
 */
export function migrateLegacyKbPrompt(): void {
  try {
    const legacyPath = join(kbDir(), 'prompt.txt')
    if (!existsSync(legacyPath)) return
    const root = memoriesDir()
    const learned = readFileSync(legacyPath, 'utf-8').trim()
    if (learned && !existsSync(join(root, LEARNING_PREFERENCES_FILE))) {
      writeMemory(root, LEARNING_PREFERENCES_FILE, `${learned}\n`)
    }
    renameSync(legacyPath, join(kbDir(), 'prompt.migrated.txt'))
  } catch (err) {
    console.warn('Failed to move the learned prompt into memories:', err)
  }
}
