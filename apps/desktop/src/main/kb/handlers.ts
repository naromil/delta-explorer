import { ipcMain } from 'electron'
import { listConversations, listUnfedConversations } from '../conversations'
import { markNoteRepliesSeen, sortNoteReplies } from '@delta/core/note-replies'
import { broadcastNoteReplies } from './note-reply-tool'
import { loadNoteReplies, saveNoteReplies } from './store'
import { getKbMaintenanceStatus, recordManualKbRun, runKbAnalysisExclusive } from './maintenance'

/**
 * Manual controls over the same pipeline the automatic loop runs. The
 * Knowledge view keeps them for deliberate re-learning; normal use never
 * needs them.
 */
export function registerKbIpcHandlers(): void {
  ipcMain.handle('kb-get-status', () => getKbMaintenanceStatus())

  // The dream's replies to notes on highlights (T122): newest unread first.
  ipcMain.handle('note-replies-list', () => sortNoteReplies(loadNoteReplies()))
  ipcMain.handle('note-replies-seen', (_event, ids: unknown) => {
    if (!Array.isArray(ids)) return
    const wanted = ids.filter((id): id is string => typeof id === 'string')
    const replies = loadNoteReplies()
    const marked = markNoteRepliesSeen(replies, wanted, new Date().toISOString())
    if (marked.some((item, index) => item !== replies[index])) {
      saveNoteReplies(marked)
      broadcastNoteReplies()
    }
  })

  ipcMain.handle('kb-analyze', async () => {
    const unfed = await listUnfedConversations()
    const result = await runKbAnalysisExclusive(unfed, { markFed: true })
    await recordManualKbRun(result)
    return result
  })

  ipcMain.handle('kb-reanalyze', async (_event, n: number) => {
    const all = await listConversations()
    const result = await runKbAnalysisExclusive(all.slice(0, n), { markFed: false })
    await recordManualKbRun(result)
    return result
  })
}
