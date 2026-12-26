import type { ConversationMeta, ConversationRecord } from '@delta/core/conversation'
import { normalizeKbChanges } from '../../shared/kb'
import type { KbChange, KbRunResult } from '../../shared/kb'
import { callProvider } from '../provider'
import { loadConversation, markConversationKbFed } from '../conversations'
import { isDemoAnswer } from '../demo-model'
import { memoryAgentFor } from '../memory/tools'
import { loadAppSettings } from '../config'
import {
  buildConversationMaterial,
  buildKbMemoryMessages,
  MATERIAL_SEPARATOR,
  type ConversationMaterial
} from './analysis'
import { packDreamBatches } from '@delta/core/dream-schedule'
import type { MemoryCorrection } from '@delta/core/memory-notes'
import { clearCorrections, loadCorrections, loadReviewedKeys, saveReviewedKeys } from './store'
import { createNoteReplyTool, type PassNote } from './note-reply-tool'

export const CURATOR_UNAVAILABLE_ERROR =
  'The Memory Maintenance model cannot use tools, so it cannot update memories. Assign one that supports tool calling.'

export interface KbAnalysisOptions {
  /**
   * Mark each processed conversation so it is not curated again, and read only what is new
   * since the last dream. Without it (a manual re-analysis), every conversation is read whole.
   */
  markFed: boolean
  /** Aborts between passes and mid-request, so a shutdown wins over a running pass. */
  signal?: AbortSignal
  /** Curator passes at most; the rest stays unfed for the next run. */
  maxPasses?: number
}

/** A conversation ready for a pass, and what its material weighs. */
interface Prepared {
  record: ConversationRecord
  material: ConversationMaterial
  chars: number
}

/**
 * Whether a record contains anything a preference model can learn from:
 * prose in any turn, or an expansion (the term the user drilled into is a
 * signal even when the surrounding text is blank).
 */
function hasLearningMaterial(record: ConversationRecord): boolean {
  // The demo model's subjects are not the user's, nor is what they tried on them (T151).
  const answers = record.state.turns.filter(
    (turn) => turn.role === 'assistant' && turn.content.trim() !== ''
  )
  if (answers.length > 0 && answers.every((turn) => isDemoAnswer(turn.content))) return false
  return record.state.turns.some((turn) => turn.content.trim() !== '' || turn.expansions.length > 0)
}

/**
 * What matters is what the model's tools wrote; its reply is one line saying so, kept
 * for the Knowledge view. Without tools nothing can be saved, so this throws and the
 * conversations stay unfed.
 */
async function updateMemories(
  material: string,
  beliefs: boolean,
  notes: readonly PassNote[],
  corrections: readonly MemoryCorrection[],
  signal?: AbortSignal
): Promise<string> {
  const memory = memoryAgentFor('curator')
  if (!memory) throw new Error(CURATOR_UNAVAILABLE_ERROR)
  // Replies to notes go with the dream (#188: "we won't have more than 2 calls per cards").
  const agent =
    notes.length > 0
      ? { ...memory, tools: { ...memory.tools, ...createNoteReplyTool(notes) } }
      : memory
  return await callProvider(
    buildKbMemoryMessages(material, beliefs, corrections),
    'kb-maintenance',
    signal,
    agent,
    'dream'
  )
}

/**
 * Loads each conversation and builds its material. Empty records and records with nothing new
 * carry no learning signal, so they are marked fed (keeping what was read) and skipped rather
 * than being retried forever.
 */
async function prepare(
  metas: Array<Pick<ConversationMeta, 'id'>>,
  options: KbAnalysisOptions,
  beliefs: boolean,
  reviewed: Record<string, string[]>
): Promise<Prepared[]> {
  const prepared: Prepared[] = []
  for (const meta of metas) {
    if (options.signal?.aborted) break
    const record = await loadConversation(meta.id)
    if (!record) continue
    // The caller's list may predate the queue wait: a manual or automatic pass
    // that won the queue already curated this conversation.
    if (options.markFed && record.kbFed) continue
    if (!hasLearningMaterial(record)) {
      if (options.markFed) await markConversationKbFed(meta.id)
      continue
    }
    const material = buildConversationMaterial(record, {
      beliefs,
      // Only the dream answers notes; a manual re-analysis reads them without replying.
      replies: options.markFed,
      ...(options.markFed ? { reviewed: new Set(reviewed[record.id] ?? []) } : {})
    })
    if (!material.fresh) {
      if (options.markFed) await markConversationKbFed(meta.id, record.updatedAt)
      continue
    }
    prepared.push({ record, material, chars: material.text.length })
  }
  return prepared
}

/**
 * Curates conversations into the document base: their material is packed into a few passes
 * (T91, several conversations share one), and each conversation of a finished pass is marked
 * fed, with the keys of what was read, so an interrupted run keeps its progress and the next
 * dream reads only what came after.
 */
export async function runKbAnalysis(
  metas: Array<Pick<ConversationMeta, 'id'>>,
  options: KbAnalysisOptions
): Promise<KbRunResult> {
  let analyzed = 0
  const changes: KbChange[] = []
  // Belief notes (#129): the fifth step, and the conversation id its quotes cite.
  const beliefs = loadAppSettings().beliefNotes
  const reviewed = options.markFed ? loadReviewedKeys() : {}
  const prepared = await prepare(metas, options, beliefs, reviewed)
  const batches = packDreamBatches(prepared).slice(0, options.maxPasses ?? Infinity)

  for (const batch of batches) {
    if (options.signal?.aborted) break
    const notes = batch.flatMap(({ record, material }) =>
      material.notes.map((note) => ({ ...note, conversationId: record.id, title: record.title }))
    )
    // What the user corrected by hand goes with the first pass, whatever its conversations.
    const corrections = loadCorrections()
    const summary = await updateMemories(
      batch.map((item) => item.material.text).join(MATERIAL_SEPARATOR),
      beliefs,
      notes,
      corrections,
      options.signal
    )
    clearCorrections(corrections)
    changes.push({ title: batch.map((item) => item.record.title).join(', '), summary })
    if (options.markFed) {
      for (const { record, material } of batch) {
        reviewed[record.id] = material.keys
        await markConversationKbFed(record.id, record.updatedAt)
      }
      saveReviewedKeys(reviewed)
    }
    analyzed += batch.length
  }

  if (options.signal?.aborted) return { conversationsAnalyzed: 0, changes: [] }
  return { conversationsAnalyzed: analyzed, changes: normalizeKbChanges(changes) }
}
