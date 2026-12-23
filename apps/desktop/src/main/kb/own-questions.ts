import { listConversations, loadConversation, reopenForDream } from '../conversations'
import { buildConversationMaterial } from './analysis'
import { loadKbState, loadReviewedKeys, saveKbState, saveReviewedKeys } from './store'

/**
 * Once per profile, before a dream: earlier dreams read the questions the model wrote itself (on a
 * guidance mark, on a card it added) as the user's own words, and quoted them so in the notes. The
 * conversations holding one go back in the queue, and only those questions count as unread, so the
 * next dream sees them under their right name and can correct what was inferred from them. Never
 * throws: a failure is tried again before the next dream.
 */
export async function reopenModelQuestions(): Promise<void> {
  try {
    if (loadKbState().questionsSorted) return
    const reviewed = loadReviewedKeys()
    const reopened: string[] = []
    for (const meta of await listConversations()) {
      // One still waiting is read with the right names anyway.
      if (!meta.kbFed) continue
      const record = await loadConversation(meta.id)
      if (!record) continue
      const { keys, offered } = buildConversationMaterial(record)
      if (offered.length === 0) continue
      const byModel = new Set(offered)
      // Read before keys were stored (T91), it would otherwise be read whole again.
      reviewed[meta.id] ??= keys.filter((key) => !byModel.has(key))
      reopened.push(meta.id)
    }
    if (reopened.length > 0) saveReviewedKeys(reviewed)
    for (const id of reopened) await reopenForDream(id)
    saveKbState({ ...loadKbState(), questionsSorted: true })
  } catch (err) {
    console.warn('Could not put the questions the assistant wrote back for review:', err)
  }
}
