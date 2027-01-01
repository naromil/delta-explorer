import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { BoardPreferences } from '@delta/core/board-preferences'
import type { NoteReply } from '@delta/core/note-replies'
import type {
  ConversationState,
  ConversationRecord,
  ConversationSearchResult,
  ConversationTarget
} from '@delta/core/conversation'
import type { Connection } from '../shared/models'
import type { KbMaintenanceStatus, KbRunResult } from '../shared/kb'
import type { SaveSettingsResult } from '../main/config'
import type { MemoryResult } from '../main/memory/handlers'
import type { MemoryFile } from '../main/memory/store'
import type { ModelCatalogState } from '../shared/model-catalog'
import type { ConnectionTestResult, DiscoveredModels } from '../main/services/model-discovery'
import type { MaterialsRenderJob, MaterialsRenderResult } from '../shared/materials-render'
import type { MaterialsDropResult } from '../shared/materials'

const api = {
  loadModelConfig: (): Promise<unknown> => ipcRenderer.invoke('load-model-config'),
  saveModelConfig: (config: unknown): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('save-model-config', config),
  loadModelCatalog: (force = false): Promise<ModelCatalogState> =>
    ipcRenderer.invoke('load-model-catalog', force),
  listProviderModels: (connection: Connection): Promise<DiscoveredModels> =>
    ipcRenderer.invoke('provider-models', connection),
  testProviderConnection: (
    connection: Connection,
    probeModel?: string
  ): Promise<ConnectionTestResult> => ipcRenderer.invoke('provider-test', connection, probeModel),
  loadSettings: (): Promise<
    {
      chatEnabled: boolean
      lookupEnabled: boolean
      hotkey: string
      closeToTray: boolean
      lookupContextMode: string
      kbAutoMaintain: boolean
      guidanceMarks: boolean
      beliefNotes: boolean
      updateCheck: boolean
      theme: string
    } & BoardPreferences
  > => ipcRenderer.invoke('load-settings'),
  saveSettings: (
    settings: {
      chatEnabled?: boolean
      lookupEnabled?: boolean
      hotkey?: string
      closeToTray?: boolean
      lookupContextMode?: string
      kbAutoMaintain?: boolean
      guidanceMarks?: boolean
      beliefNotes?: boolean
      updateCheck?: boolean
      theme?: string
    } & Partial<BoardPreferences>
  ): Promise<SaveSettingsResult> => ipcRenderer.invoke('save-settings', settings),
  /*
   * The path comes from the dropped `File` itself, never from a string the page passes, so only
   * something the user dragged in from disk can become the materials (a made-up `File` has none).
   */
  dropMaterials: (file: File): Promise<MaterialsDropResult> => {
    let path = ''
    try {
      path = webUtils.getPathForFile(file)
    } catch {
      path = ''
    }
    if (path === '') {
      return Promise.resolve({
        ok: false,
        error: 'Only a file or folder from this computer can be dropped.'
      })
    }
    return ipcRenderer.invoke('materials-drop', path)
  },
  availableUpdate: (): Promise<string | null> => ipcRenderer.invoke('available-update'),
  getHotkeyStatus: (): Promise<{ accelerator: string; mode: 'global' | 'local' }> =>
    ipcRenderer.invoke('hotkey-status'),
  setHotkeyCaptureActive: (active: boolean) => ipcRenderer.send('hotkey-capture-active', active),

  /* Lookup-overlay channels */
  lookupOnContext: (cb: (state: { status: string; text: string; hint: string }) => void) =>
    ipcRenderer.on('lookup-context', (_e, state) => cb(state)),
  lookupOnError: (cb: (err: string) => void) => ipcRenderer.on('ai-error', (_e, err) => cb(err)),
  lookupOnGrow: (cb: (width: number, height: number) => void) =>
    ipcRenderer.on('lookup-grow', (_e, width, height) => cb(width, height)),
  lookupPasteText: (text: string) => ipcRenderer.send('lookup-paste-text', text),
  lookupPasteImage: (base64: string) => ipcRenderer.send('lookup-paste-image', base64),
  lookupOcrImage: (base64: string): Promise<{ text: string; error?: string }> =>
    ipcRenderer.invoke('lookup-ocr-image', base64),
  lookupInputChanged: (hasText: boolean) => ipcRenderer.send('lookup-input-changed', hasText),
  lookupClose: () => ipcRenderer.send('lookup-close'),
  lookupTriggerGrow: () => ipcRenderer.send('lookup-trigger-grow'),
  lookupReady: () => ipcRenderer.send('lookup-ready'),
  lookupTransferToChat: (state: ConversationState, conversationId?: string) =>
    ipcRenderer.send('lookup-transfer', { state, conversationId }),

  /* Chat streaming channels (correlated by requestId) */
  chatSend: (payload: {
    messages: Array<{
      role: string
      content: string
      images?: Array<{ mediaType: string; data: string }>
    }>
    requestId: string
    role?: string
    canvas?: { explore: boolean }
    materials?: string[]
  }) => ipcRenderer.send('chat-send', payload),
  chatImageSupport: (role: string): Promise<'yes' | 'no' | 'unknown'> =>
    ipcRenderer.invoke('chat-image-support', role),
  chatGuidance: (
    messages: Array<{
      role: string
      content: string
      images?: Array<{ mediaType: string; data: string }>
    }>,
    requestId: string
  ): Promise<{
    title?: string
    proposals: Array<{
      quote: string
      kind: 'gray-area' | 'conflict'
      question: string
      belief?: { ref: string; quote: string; date: string; kind: 'said' | 'predicted' }
    }>
  }> => ipcRenderer.invoke('chat-guidance', messages, requestId),
  chatOnNotes: (cb: (data: { requestId: string; label: string | null }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; label: string | null }
    ): void => cb(data)
    ipcRenderer.on('chat-notes', handler)
    return () => ipcRenderer.removeListener('chat-notes', handler)
  },
  chatAnswerTitle: (answer: string): Promise<string> =>
    ipcRenderer.invoke('chat-answer-title', answer),
  chatTransform: (
    request: {
      messages: Array<{
        role: string
        content: string
        images?: Array<{ mediaType: string; data: string }>
      }>
      passage: string
      instruction: string
      before?: string
      after?: string
      canvas?: { explore: boolean }
    },
    requestId: string
  ): Promise<{ ok: true; text: string; done?: string[] } | { ok: false; error: string }> =>
    ipcRenderer.invoke('chat-transform', request, requestId),
  chatOnTransformText: (cb: (data: { requestId: string; text: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; text: string }
    ): void => cb(data)
    ipcRenderer.on('chat-transform-text', handler)
    return () => ipcRenderer.removeListener('chat-transform-text', handler)
  },
  chatOnTransformCard: (cb: (data: { requestId: string; card: unknown }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; card: unknown }
    ): void => cb(data)
    ipcRenderer.on('chat-transform-card', handler)
    return () => ipcRenderer.removeListener('chat-transform-card', handler)
  },
  beliefFeedback: (payload: {
    ref: string
    outcome: 'expanded' | 'silenced'
    passage: string
  }): Promise<boolean> => ipcRenderer.invoke('belief-feedback', payload),
  chatExpand: (payload: {
    messages: Array<{ role: string; content: string }>
    requestId: string
    role?: string
    canvas?: { explore: boolean }
    materials?: string[]
  }) => ipcRenderer.send('chat-expand', payload),
  chatCancel: (requestId: string) => ipcRenderer.send('chat-cancel', requestId),
  chatOnCard: (cb: (data: { requestId: string; card: unknown }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; card: unknown }
    ): void => cb(data)
    ipcRenderer.on('chat-card', handler)
    return () => ipcRenderer.removeListener('chat-card', handler)
  },
  chatOnActivity: (cb: (data: { requestId: string; label: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; label: string }
    ): void => cb(data)
    ipcRenderer.on('chat-activity', handler)
    return () => ipcRenderer.removeListener('chat-activity', handler)
  },
  chatOnChunk: (cb: (data: { requestId: string; delta: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; delta: string }
    ): void => cb(data)
    ipcRenderer.on('chat-chunk', handler)
    return () => ipcRenderer.removeListener('chat-chunk', handler)
  },
  chatOnResponse: (
    cb: (data: { requestId: string; text: string; cancelled?: boolean }) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; text: string; cancelled?: boolean }
    ): void => cb(data)
    ipcRenderer.on('chat-response', handler)
    return () => ipcRenderer.removeListener('chat-response', handler)
  },
  chatOnError: (cb: (data: { requestId: string; error: string }) => void) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { requestId: string; error: string }
    ): void => cb(data)
    ipcRenderer.on('chat-error', handler)
    return () => ipcRenderer.removeListener('chat-error', handler)
  },
  chatOnExpandChunk: (
    cb: (data: {
      requestId: string
      delta?: string
      text?: string
      error?: string
      done?: boolean
      cancelled?: boolean
    }) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: {
        requestId: string
        delta?: string
        text?: string
        error?: string
        done?: boolean
        cancelled?: boolean
      }
    ): void => cb(data)
    ipcRenderer.on('chat-expand-chunk', handler)
    return () => ipcRenderer.removeListener('chat-expand-chunk', handler)
  },
  chatOnReplaceConversation: (
    cb: (data: {
      state: ConversationState
      conversationId: string
      conversationTitle: string
      conversationCreatedAt: string
    }) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: {
        state: ConversationState
        conversationId: string
        conversationTitle: string
        conversationCreatedAt: string
      }
    ): void => cb(data)
    ipcRenderer.on('chat-replace-conversation', handler)
    return () => ipcRenderer.removeListener('chat-replace-conversation', handler)
  },

  /* Conversation persistence */
  saveConversation: (record: ConversationRecord) => ipcRenderer.invoke('conversation-save', record),
  loadConversation: (id: string): Promise<ConversationRecord | null> =>
    ipcRenderer.invoke('conversation-load', id),
  deleteConversation: (id: string): Promise<void> => ipcRenderer.invoke('conversation-delete', id),
  listConversations: () => ipcRenderer.invoke('conversation-list'),
  onConversationListChanged: (cb: () => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('conversation-list-changed', handler)
    return () => ipcRenderer.removeListener('conversation-list-changed', handler)
  },
  openConversation: (target: ConversationTarget): void =>
    ipcRenderer.send('conversation-open', target),
  onConversationOpen: (cb: (target: ConversationTarget) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, target: ConversationTarget): void => cb(target)
    ipcRenderer.on('conversation-open', handler)
    return () => ipcRenderer.removeListener('conversation-open', handler)
  },
  searchConversations: (query: string): Promise<ConversationSearchResult[]> =>
    ipcRenderer.invoke('conversation-search', query),
  listUnfedConversations: () => ipcRenderer.invoke('conversation-list-unfed'),
  markConversationKbFed: (id: string): Promise<void> =>
    ipcRenderer.invoke('conversation-kb-fed', id),
  exportConversation: (
    id: string
  ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke('conversation-export', id),
  copyConversation: (id: string): Promise<{ ok: true } | { ok: false; error: string }> =>
    ipcRenderer.invoke('conversation-copy', id),
  generateConversationTitle: (firstMessage: string): Promise<string | null> =>
    ipcRenderer.invoke('conversation-generate-title', firstMessage),

  kbAnalyze: (): Promise<KbRunResult> => ipcRenderer.invoke('kb-analyze'),
  kbReanalyze: (n: number): Promise<KbRunResult> => ipcRenderer.invoke('kb-reanalyze', n),
  kbGetStatus: (): Promise<KbMaintenanceStatus> => ipcRenderer.invoke('kb-get-status'),
  kbOnStatus: (cb: (status: KbMaintenanceStatus) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: KbMaintenanceStatus): void => cb(status)
    ipcRenderer.on('kb-status', handler)
    return () => ipcRenderer.removeListener('kb-status', handler)
  },
  listNoteReplies: (): Promise<NoteReply[]> => ipcRenderer.invoke('note-replies-list'),
  markNoteRepliesSeen: (ids: string[]): Promise<void> =>
    ipcRenderer.invoke('note-replies-seen', ids),
  onNoteReplies: (cb: () => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('note-replies-updated', handler)
    return () => ipcRenderer.removeListener('note-replies-updated', handler)
  },
  onMemoryUpdated: (cb: () => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('memory-updated', handler)
    return () => ipcRenderer.removeListener('memory-updated', handler)
  },
  memoryList: (): Promise<MemoryResult<{ files: MemoryFile[] }>> =>
    ipcRenderer.invoke('memory-list'),
  memoryRead: (path: string): Promise<MemoryResult<{ content: string; truncated: boolean }>> =>
    ipcRenderer.invoke('memory-read', path),
  memoryWrite: (path: string, content: string): Promise<MemoryResult> =>
    ipcRenderer.invoke('memory-write', path, content),
  memoryRemove: (path: string): Promise<MemoryResult> => ipcRenderer.invoke('memory-remove', path),
  memoryOpenFolder: (): Promise<MemoryResult> => ipcRenderer.invoke('memory-open-folder'),

  /* The hidden render window only: main ignores these from any other window */
  onMaterialsRender: (cb: (job: MaterialsRenderJob) => void) =>
    ipcRenderer.on('materials-render', (_e, job: MaterialsRenderJob) => cb(job)),
  materialsRenderReady: () => ipcRenderer.send('materials-render-ready'),
  materialsRenderResult: (result: MaterialsRenderResult) =>
    ipcRenderer.send('materials-render-result', result)
}

// Both windows are sandboxed and context-isolated; only the typed bridge is
// exposed, never a raw ipcRenderer.
contextBridge.exposeInMainWorld('api', api)
