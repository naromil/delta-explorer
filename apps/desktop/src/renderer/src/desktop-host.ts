/**
 * The shared UI's host in the desktop app: every call goes to main over the preload
 * bridge. Stream events arrive on IPC channels for the whole window, so a listener
 * receives every request's events and keeps only the ids it holds.
 */
import type { GuidanceResult } from '@delta/core/guidance'
import type { ProviderMessage } from '@delta/core/messages'
import type { TransformReply, TransformRequest } from '@delta/core/transform'
import type { UiHost } from '@delta/ui/host'
import { generateRequestId } from '@delta/ui/lib/request-id'

/** The guidance pass, and what the notes pass after it is doing, as `UiHost.guidance`. */
export function askGuidance(
  messages: ProviderMessage[],
  onNotes?: (label: string | null) => void
): Promise<GuidanceResult> {
  const requestId = generateRequestId()
  // Main ends every answered request with a `null` label, so the listener never outlives it.
  const unsubscribe = window.api.chatOnNotes((data) => {
    if (data.requestId !== requestId) return
    if (data.label === null) unsubscribe()
    onNotes?.(data.label)
  })
  return window.api.chatGuidance(messages, requestId).catch((err: unknown) => {
    unsubscribe()
    throw err
  })
}

/** Transform, with the rewrite as it is written and the cards it adds, as `UiHost.transform`. */
export function askTransform(
  request: TransformRequest,
  onText?: (text: string) => void,
  onCard?: (card: unknown) => void
): Promise<TransformReply> {
  const requestId = generateRequestId()
  const unsubscribeText = window.api.chatOnTransformText((data) => {
    if (data.requestId === requestId) onText?.(data.text)
  })
  const unsubscribeCard = window.api.chatOnTransformCard((data) => {
    if (data.requestId === requestId) onCard?.(data.card)
  })
  return window.api.chatTransform(request, requestId).finally(() => {
    unsubscribeText()
    unsubscribeCard()
  })
}

export const desktopHost: UiHost = {
  listConversations: () => window.api.listConversations(),
  loadConversation: (id) => window.api.loadConversation(id),
  saveConversation: (record) => window.api.saveConversation(record),
  deleteConversation: (id) => window.api.deleteConversation(id),
  exportConversation: (id) => window.api.exportConversation(id),
  openConversation: (target) => window.api.openConversation(target),
  generateTitle: (firstMessage) => window.api.generateConversationTitle(firstMessage),
  imageSupport: (role) => window.api.chatImageSupport(role),
  guidance: askGuidance,
  titleAnswer: (answer) => window.api.chatAnswerTitle(answer),
  transform: askTransform,
  beliefFeedback: (feedback) => window.api.beliefFeedback(feedback),
  canvasTools: true,
  noteReplies: {
    list: () => window.api.listNoteReplies(),
    markSeen: (ids) => window.api.markNoteRepliesSeen(ids),
    subscribe: (listener) => window.api.onNoteReplies(listener)
  },
  dropMaterials: (file) => window.api.dropMaterials(file),
  send: (request) => window.api.chatSend(request),
  expand: (request) => window.api.chatExpand(request),
  cancel: (requestId) => window.api.chatCancel(requestId),
  subscribe: (listener) => {
    const unsubs = [
      window.api.chatOnChunk(listener.chunk),
      window.api.chatOnResponse(listener.response),
      window.api.chatOnError(listener.error),
      window.api.chatOnExpandChunk(listener.expandChunk),
      ...(listener.card ? [window.api.chatOnCard(listener.card)] : []),
      ...(listener.activity ? [window.api.chatOnActivity(listener.activity)] : [])
    ]
    return () => {
      for (const unsub of unsubs) unsub()
    }
  }
}
