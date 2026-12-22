/**
 * What the shared UI needs from the app it runs in.
 *
 * The desktop answers over IPC, the extension over runtime messages and Ports. Streams
 * are keyed by a `requestId` the UI chooses: the host reports every event with it, and
 * the UI drops events for an id it no longer holds, so a late chunk cannot land on a
 * card that is gone.
 */
import { createContext, createElement, useContext } from 'react'
import type { ReactNode } from 'react'
import type { TransformReply, TransformRequest } from '@delta/core/transform'
import type {
  ConversationMeta,
  ConversationRecord,
  ConversationTarget,
  ProviderMessage
} from '@delta/core/conversation'
import type { BeliefFeedback, GuidanceResult } from '@delta/core/guidance'
import type { MaterialRef } from '@delta/core/materials'
import type { NoteReply } from '@delta/core/note-replies'

export type ImageSupport = 'yes' | 'no' | 'unknown'

export interface StreamRequest {
  requestId: string
  messages: ProviderMessage[]
  role: 'chat' | 'lookup'
  /**
   * A canvas card's answer, or an expansion's on a canvas (never `explore`): the model may draw
   * and add cards beside it, reported through `card`. A host without the canvas tools ignores
   * this and the answer is plain text.
   */
  canvas?: { explore: boolean }
  /**
   * The ids of the files and folders dropped on the asking canvas or chat, which the assistant
   * may read while it answers (T77). A host without local files leaves them unread.
   */
  materials?: string[]
}

export interface ExpandChunkEvent {
  requestId: string
  delta?: string
  text?: string
  error?: string
  done?: boolean
  cancelled?: boolean
}

/** Every stream event; a send ends with `response` or `error`, an expand with `done` or `error`. */
export interface StreamListener {
  chunk: (data: { requestId: string; delta: string }) => void
  response: (data: { requestId: string; text: string; cancelled?: boolean }) => void
  error: (data: { requestId: string; error: string }) => void
  expandChunk: (data: ExpandChunkEvent) => void
  /** A card the model added beside a canvas answer; `card` is untrusted (`soundSpawn`). */
  card?: (data: { requestId: string; card: unknown }) => void
  /**
   * A send or expand began a tool call (`label` says what it does). It stands until text
   * arrives or the stream ends; a host without tools never reports one.
   */
  activity?: (data: { requestId: string; label: string }) => void
}

export type ExportResult = { ok: true; path: string } | { ok: false; error: string }

/** What a dropped file or folder became: the item the conversation keeps, with its host id. */
export type MaterialsDrop = { ok: true; item: MaterialRef } | { ok: false; error: string }

export interface UiHost {
  listConversations: () => Promise<ConversationMeta[]>
  loadConversation: (id: string) => Promise<ConversationRecord | null>
  saveConversation: (record: ConversationRecord) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
  /** Writes the stored record somewhere the user chooses; the newest state must be saved first. */
  exportConversation: (id: string) => Promise<ExportResult>
  /** Shows a conversation from a history list in whatever view its type opens in. */
  openConversation: (target: ConversationTarget) => void
  /** A model-written title from a conversation's first message; `null` keeps the cut one. */
  generateTitle?: (firstMessage: string) => Promise<string | null>
  imageSupport: (role: 'chat' | 'lookup') => Promise<ImageSupport>
  /**
   * Passages of the answer that ends `messages` worth exploring (gray areas and conflicts), and
   * its title in about ten words (T83); no proposals and no title when guidance is off or
   * failed. A host without it shows no guidance marks, and its cards show their question.
   * `onNotes` hears what the note-taking that may follow is doing (T98), `null` once it is over.
   */
  guidance?: (
    messages: ProviderMessage[],
    onNotes?: (label: string | null) => void
  ) => Promise<GuidanceResult>
  /**
   * A title of about ten words for `answer` alone, '' on failure: for a card whose guidance pass
   * gave none (marks switched off, #156) and for cards answered before titles, the first time
   * the canvas is zoomed out over them (#157). A host without it leaves those cards showing
   * their question.
   */
  titleAnswer?: (answer: string) => Promise<string>
  /**
   * Transform (T90): the passage of the answer ending `request.messages` rewritten by the
   * instruction, '' when it asked for a removal. `onText` hears the whole rewrite so far while it
   * is written (T98). With `request.canvas` the model may add cards beside the card, and `onCard`
   * hears each (untrusted, `soundSpawn`); it may also take notes, which the reply's `done` names
   * (T121). A host without it offers no Transform.
   */
  transform?: (
    request: TransformRequest,
    onText?: (text: string) => void,
    onCard?: (card: unknown) => void
  ) => Promise<TransformReply>
  /**
   * Expand or Silence on a Delta mark that named a belief (#129): the host adds a dated line to
   * that belief note. A host without it keeps no belief notes.
   */
  beliefFeedback?: (feedback: BeliefFeedback) => Promise<boolean>
  /**
   * The host gives a canvas answer the canvas tools (`canvas: { explore }`), so a request says how
   * the cards the model added before were treated, and on the free board where a card beside it
   * would land (`withSpawnDistances`). A host without them hears nothing.
   */
  canvasTools?: boolean
  /**
   * A file or folder dropped on a canvas or the chat box: the host keeps its path and returns an
   * item with an id, which the conversation stores and its requests name (no copy; T77). A host
   * without local files (the extension) leaves it out, and drops do nothing there.
   */
  dropMaterials?: (file: File) => Promise<MaterialsDrop>
  /**
   * The daily dream's replies to the user's notes on highlights (T122, #188). A host without
   * them still keeps the notes; they just get no reply.
   */
  noteReplies?: {
    list: () => Promise<NoteReply[]>
    markSeen: (ids: string[]) => Promise<void>
    /** Hears that a reply was written or read; returns the unsubscribe. */
    subscribe: (listener: () => void) => () => void
  }
  send: (request: StreamRequest) => void
  expand: (request: StreamRequest) => void
  /** Stops a stream; it still ends with its terminal event, carrying the partial text. */
  cancel: (requestId: string) => void
  subscribe: (listener: StreamListener) => () => void
  /**
   * Reports Ctrl/Cmd+E (`prompted` with Shift) where the app takes the key before the page
   * sees it, as the extension's commands do. The desktop leaves it out: the page gets the key.
   */
  onExpandShortcut?: (listener: () => void) => () => void
}

const HostContext = createContext<UiHost | null>(null)

export function UiHostProvider({
  host,
  children
}: {
  host: UiHost
  children: ReactNode
}): React.JSX.Element {
  return createElement(HostContext.Provider, { value: host }, children)
}

export function useUiHost(): UiHost {
  const host = useContext(HostContext)
  if (!host) throw new Error('useUiHost needs a UiHostProvider above it.')
  return host
}
