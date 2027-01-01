import type { BoardPreferences } from '@delta/core/board-preferences'
import type { NoteReply } from '@delta/core/note-replies'
import type {
  ConversationState,
  ConversationRecord,
  ConversationMeta,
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

declare global {
  interface Window {
    api: {
      loadModelConfig: () => Promise<unknown>
      saveModelConfig: (config: unknown) => Promise<{ success: boolean; error?: string }>
      loadModelCatalog: (force?: boolean) => Promise<ModelCatalogState>
      listProviderModels: (connection: Connection) => Promise<DiscoveredModels>
      testProviderConnection: (
        connection: Connection,
        probeModel?: string
      ) => Promise<ConnectionTestResult>
      loadSettings: () => Promise<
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
      >
      /** A partial update: omitted fields keep their stored value. */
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
      ) => Promise<SaveSettingsResult>
      /**
       * A dropped file or folder: main grants it an id, which the conversation it was dropped
       * on keeps and its requests name (no copy, no path in the renderer's hands; T77).
       */
      dropMaterials: (file: File) => Promise<MaterialsDropResult>
      /** A version newer than this app, or `null`; asks GitHub at most once a day. */
      availableUpdate: () => Promise<string | null>
      getHotkeyStatus: () => Promise<{ accelerator: string; mode: 'global' | 'local' }>
      setHotkeyCaptureActive: (active: boolean) => void

      /* Lookup channels */
      lookupOnContext: (cb: (state: { status: string; text: string; hint: string }) => void) => void
      lookupOnError: (cb: (err: string) => void) => void
      lookupOnGrow: (cb: (width: number, height: number) => void) => void
      lookupPasteText: (text: string) => void
      lookupPasteImage: (base64: string) => void
      lookupOcrImage: (base64: string) => Promise<{ text: string; error?: string }>
      lookupInputChanged: (hasText: boolean) => void
      lookupClose: () => void
      lookupTriggerGrow: () => void
      lookupReady: () => void
      lookupTransferToChat: (state: ConversationState, conversationId?: string) => void

      /* Chat streaming channels */
      chatSend: (payload: {
        messages: Array<{
          role: string
          content: string
          images?: Array<{ mediaType: string; data: string }>
        }>
        requestId: string
        role?: string
        canvas?: { explore: boolean }
        /** Ids of the files and folders dropped on the asking conversation (T77). */
        materials?: string[]
      }) => void
      chatImageSupport: (role: string) => Promise<'yes' | 'no' | 'unknown'>
      /**
       * The last answer's title and the passages in it worth exploring (no title and `[]`
       * when off or on any failure).
       */
      chatGuidance: (
        messages: Array<{
          role: string
          content: string
          images?: Array<{ mediaType: string; data: string }>
        }>,
        requestId: string
      ) => Promise<{
        /** The answer's title in about ten words (T83). */
        title?: string
        proposals: Array<{
          quote: string
          kind: 'gray-area' | 'conflict'
          question: string
          /** A conflict's belief, copied from a belief note (belief notes switched on). */
          belief?: { ref: string; quote: string; date: string; kind: 'said' | 'predicted' }
        }>
      }>
      /**
       * What the notes pass after that guidance request is doing (T98); `null` ends it, and comes
       * at once when no pass follows.
       */
      chatOnNotes: (cb: (data: { requestId: string; label: string | null }) => void) => () => void
      /**
       * A title of about ten words for `answer` on its own, for a card the guidance pass did
       * not name (#156 marks off, #157 older cards); '' on any failure.
       */
      chatAnswerTitle: (answer: string) => Promise<string>
      /**
       * Transform (T90): the passage of the answer ending `messages` rewritten by `instruction`
       * (blank simplifies); `text` is '' when the instruction removed it.
       */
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
          /** Asked from a card: the model may add cards beside it (T121). */
          canvas?: { explore: boolean }
        },
        requestId: string
      ) => Promise<{ ok: true; text: string; done?: string[] } | { ok: false; error: string }>
      /** The whole rewrite so far, while a `chatTransform` is being answered (T98). */
      chatOnTransformText: (cb: (data: { requestId: string; text: string }) => void) => () => void
      /** A card a `chatTransform` added beside its card (T121); `card` is untrusted. */
      chatOnTransformCard: (cb: (data: { requestId: string; card: unknown }) => void) => () => void
      /**
       * Expand or Silence on a Delta mark that named a belief: main adds a dated line to that
       * belief note. `false` when belief notes are off or the belief is gone.
       */
      beliefFeedback: (payload: {
        ref: string
        outcome: 'expanded' | 'silenced'
        passage: string
      }) => Promise<boolean>
      chatExpand: (payload: {
        messages: Array<{ role: string; content: string }>
        requestId: string
        role?: string
        canvas?: { explore: boolean }
        materials?: string[]
      }) => void
      chatCancel: (requestId: string) => void
      chatOnActivity: (cb: (data: { requestId: string; label: string }) => void) => () => void
      chatOnChunk: (cb: (data: { requestId: string; delta: string }) => void) => () => void
      /** A card the model added beside a canvas answer through a canvas tool. */
      chatOnCard: (cb: (data: { requestId: string; card: unknown }) => void) => () => void
      chatOnResponse: (
        cb: (data: { requestId: string; text: string; cancelled?: boolean }) => void
      ) => () => void
      chatOnError: (cb: (data: { requestId: string; error: string }) => void) => () => void
      chatOnExpandChunk: (
        cb: (data: {
          requestId: string
          delta?: string
          text?: string
          error?: string
          done?: boolean
          cancelled?: boolean
        }) => void
      ) => () => void
      chatOnReplaceConversation: (
        cb: (data: {
          state: ConversationState
          conversationId: string
          conversationTitle: string
          conversationCreatedAt: string
        }) => void
      ) => () => void

      /* Conversation persistence */
      saveConversation: (record: ConversationRecord) => Promise<void>
      loadConversation: (id: string) => Promise<ConversationRecord | null>
      deleteConversation: (id: string) => Promise<void>
      listConversations: () => Promise<ConversationMeta[]>
      /** A conversation was saved or deleted, by any window or the curator. */
      onConversationListChanged: (cb: () => void) => () => void
      /** Raises the popup holding it, or opens it in the main window's view for its type. */
      openConversation: (target: ConversationTarget) => void
      onConversationOpen: (cb: (target: ConversationTarget) => void) => () => void
      searchConversations: (query: string) => Promise<ConversationSearchResult[]>
      listUnfedConversations: () => Promise<ConversationMeta[]>
      markConversationKbFed: (id: string) => Promise<void>
      exportConversation: (
        id: string
      ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>
      /** Puts the conversation on the clipboard as the markdown Export would write. */
      copyConversation: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
      /** A model-written title from the first message; `null` when none could be made. */
      generateConversationTitle: (firstMessage: string) => Promise<string | null>

      kbAnalyze: () => Promise<KbRunResult>
      kbReanalyze: (n: number) => Promise<KbRunResult>
      kbGetStatus: () => Promise<KbMaintenanceStatus>
      kbOnStatus: (cb: (status: KbMaintenanceStatus) => void) => () => void
      listNoteReplies: () => Promise<NoteReply[]>
      markNoteRepliesSeen: (ids: string[]) => Promise<void>
      onNoteReplies: (cb: () => void) => () => void
      onMemoryUpdated: (cb: () => void) => () => void

      /* The document base, for the Knowledge view; paths are relative to its root. */
      memoryList: () => Promise<MemoryResult<{ files: MemoryFile[] }>>
      memoryRead: (path: string) => Promise<MemoryResult<{ content: string; truncated: boolean }>>
      memoryWrite: (path: string, content: string) => Promise<MemoryResult>
      memoryRemove: (path: string) => Promise<MemoryResult>
      memoryOpenFolder: () => Promise<MemoryResult>

      /* The hidden render window only */
      onMaterialsRender: (cb: (job: MaterialsRenderJob) => void) => void
      materialsRenderReady: () => void
      materialsRenderResult: (result: MaterialsRenderResult) => void
    }
  }
}
