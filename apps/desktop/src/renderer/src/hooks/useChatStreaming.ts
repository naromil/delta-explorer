import type { AnswerLength } from '@delta/core/answer-length'
import { withAnswerLength } from '@delta/core/answer-length'
import type { MaterialRef } from '@delta/core/materials'
import { materialIds, withCopiedFiles, withMaterials, withoutMaterial } from '@delta/core/materials'
import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import type { ConversationState, Turn, ProviderMessage } from '@delta/core/conversation'
import {
  serializeForChat,
  buildConversationTitle,
  linearStateOf,
  CONVERSATION_TITLE_MAX_LENGTH
} from '@delta/core/conversation'
import type { ImageAttachment } from '@delta/core/attachments'
import type { ExpansionTarget, GuidanceMark, RemovedExpansion } from '@delta/core/rich-text'
import type { GuidanceScope } from '@delta/core/guidance'
import type { PendingTransform, TransformRecord, TransformReply } from '@delta/core/transform'
import {
  transformDoneNotice,
  transformUnchangedNotice,
  redoTransformInTurns,
  transformInTurns,
  transformRequest,
  undoTransformInTurns
} from '@delta/core/transform'
import {
  placeGuidanceMarks,
  setGuidanceInTurns,
  setGuidanceStatusInTurns,
  beliefFeedbackFor
} from '@delta/core/guidance'
import { withGuidanceHistory } from '@delta/core/canvas-request'
import { guidanceMarkLimit } from '@delta/core/prompts'
import { useBoardPreferences } from '@delta/ui/lib/board-preferences'
import {
  expansionMessageInput,
  expansionSubtreeIds,
  finalizeTurns,
  findExpansionInTurns,
  insertExpansionInTurns,
  maxExpansionId,
  removeExpansionInTurns,
  restoreExpansionInTurns,
  takeExpansionFromTurns,
  toggleHighlightInTurns,
  restartExpansion,
  setExpansionFolded,
  updateExpansion
} from '@delta/core/rich-text'
import { isAnchoredRange } from '@delta/ui/lib/markdown'
import { guidanceAnchor, guidanceTarget } from '@delta/ui/lib/guidance'
import type {
  ActivityLabels,
  ExpandOutcome,
  GuidanceAction,
  HighlightRequest,
  ToolActivity,
  TransformHandler
} from '@delta/ui/conversation'
import { NO_ACTIVITY_LABELS, liveActivityLabels, resolveToolActivity } from '@delta/ui/conversation'
import { buildExpandRequest } from '@delta/core/expand-prompt'
import {
  clearRequests,
  createRequests,
  discardExpands,
  discardExpandsForExpansions,
  discardExpandsForTurns,
  generateRequestId,
  registerExpand,
  registerSend
} from './chat/requests'
import { askGuidance, askTransform } from '../desktop-host'
import type { RequestBookkeeping } from './chat/requests'
import { saveConversationState, useConversationPersistence } from './chat/persistence'
import type { ConversationMeta } from './chat/persistence'
import { subscribeChatTransport } from './chat/transport'

let nextTurnId = Date.now()

/** Removed answers kept for undo, as many as the canvas keeps steps. */
const UNDO_LIMIT = 100

/** Expand or Silence a guidance mark in a turn, or in one of its expansions. */
export type GuidanceHandler = (
  scope: GuidanceScope,
  mark: GuidanceMark,
  action: GuidanceAction
) => void

/** A step Ctrl+Z takes back: a removed answer, or a Transform (T90). */
type HistoryEntry =
  { kind: 'removed'; removed: RemovedExpansion } | { kind: 'transform'; record: TransformRecord }

/** A step Ctrl+Shift+Z does again: an answer to remove again, or a Transform. */
type RedoEntry = { kind: 'removed'; id: number } | { kind: 'transform'; record: TransformRecord }

/** The answer in `scope` and the request that ends with it, as a follow-up would send it. */
function answerRequest(
  state: ConversationState,
  scope: GuidanceScope,
  role: 'chat' | 'lookup'
): { source: string; messages: ProviderMessage[] } | null {
  const index = state.turns.findIndex((turn) => turn.id === scope.turnId)
  const turn = state.turns[index]
  if (!turn || turn.role !== 'assistant' || turn.error) return null
  if (scope.expansionId === undefined) {
    if (turn.content.trim() === '') return null
    const upTo = { ...state, turns: state.turns.slice(0, index + 1) }
    // As it was asked: with the length chosen for it (T86), so the cached prefix matches.
    const asked = state.turns[index - 1]?.answerLength
    return {
      source: turn.content,
      messages: withCopiedFiles(
        withAnswerLength(serializeForChat(upTo, role), asked),
        state.materials
      )
    }
  }
  const location = findExpansionInTurns(state.turns, scope.expansionId)
  const node = location?.node
  if (!node || node.status !== 'done' || node.answer.trim() === '') return null
  const request = buildExpandRequest(
    state,
    turn,
    location.parent?.id,
    node,
    role,
    node.prompt,
    node.attachments
  )
  if (!request) return null
  const asked = withAnswerLength(request, node.answerLength)
  return {
    source: node.answer,
    messages: withCopiedFiles(
      [...asked, { role: 'assistant', content: node.answer }],
      state.materials
    )
  }
}

/**
 * As `answerRequest`, for an answer the guidance pass has not marked yet, with how the user
 * answered this chat's marks so far, as on the boards.
 */
function guidanceRequest(
  state: ConversationState,
  scope: GuidanceScope,
  role: 'chat' | 'lookup'
): { source: string; messages: ProviderMessage[] } | null {
  const turn = state.turns.find((item) => item.id === scope.turnId)
  const marked =
    scope.expansionId === undefined
      ? turn?.marks
      : findExpansionInTurns(state.turns, scope.expansionId)?.node.marks
  const request = marked === undefined ? answerRequest(state, scope, role) : null
  return request && { ...request, messages: withGuidanceHistory(request.messages, state.turns) }
}

interface UseChatStreamingOptions {
  role?: 'chat' | 'lookup'
  initial?: Partial<ConversationState>
  onGrown?: () => void
  onReplaceConversation?: () => void
}

export function useChatStreaming(options?: UseChatStreamingOptions): {
  state: ConversationState
  /** What the model is doing with its tools, per waiting turn and expansion. */
  toolActivity: ToolActivity
  /** Passages being rewritten now, shown in place but not in `state` until they are whole (T98). */
  rewriting: readonly PendingTransform[]
  loading: boolean
  contextReady: boolean
  conversationId: string | null
  conversationTitle: string
  /** Why the newest autosave of the open conversation failed, if it did. */
  saveError: string | null
  send: (content: string, attachments?: ImageAttachment[]) => void
  stop: () => void
  retry: (turnId: number) => void
  regenerate: (turnId: number) => void
  editMessage: (turnId: number, content: string) => void
  expand: (
    turnId: number,
    target: ExpansionTarget,
    prompt?: string,
    attachments?: ImageAttachment[]
  ) => ExpandOutcome
  retryExpansion: (expansionId: number) => void
  editExpansion: (expansionId: number, prompt: string) => void
  dismissExpansion: (expansionId: number) => void
  /**
   * Brings back the last removed answer or takes back the last Transform; false when there is
   * none or it no longer fits.
   */
  undo: () => boolean
  /** Does again what the last undo took back. */
  redo: () => boolean
  toggleHighlight: HighlightRequest
  /** Rewrites a passage of an answer in place (T90). */
  transform: TransformHandler
  guide: GuidanceHandler
  fold: (id: number) => void
  unfold: (id: number) => void
  renameConversation: (title: string) => void
  newChat: () => void
  deleteConversation: () => Promise<void>
  loadConversation: (id: string) => Promise<void>
  /** Adds files and folders dropped on this chat; its answers may read them (T77). */
  addMaterials: (items: readonly MaterialRef[]) => void
  /** Takes one dropped item off this chat. */
  removeMaterial: (id: string) => void
  setState: React.Dispatch<React.SetStateAction<ConversationState>>
} {
  const role = options?.role ?? 'chat'
  const [state, setState] = useState<ConversationState>({
    context: options?.initial?.context ?? '',
    turns: options?.initial?.turns ?? []
  })
  const [loading, setLoading] = useState(false)
  const [contextReady, setContextReady] = useState(role !== 'lookup')
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState('')
  const [activityLabels, setActivityLabels] = useState<ActivityLabels>(NO_ACTIVITY_LABELS)
  const [rewriting, setRewriting] = useState<readonly PendingTransform[]>([])
  const requestsRef = useRef<RequestBookkeeping>(createRequests())
  /** How many marks an answer gets (#183), read when its guidance comes back. */
  const markDensity = useBoardPreferences().markDensity
  const markDensityRef = useRef(markDensity)
  useEffect(() => {
    markDensityRef.current = markDensity
  }, [markDensity])
  const expansionIdCounterRef = useRef(1)
  const hasSentRef = useRef(false)
  const conversationMetaRef = useRef<ConversationMeta | null>(null)
  /** Answers that finished and wait for their guidance pass. */
  const answeredRef = useRef<GuidanceScope[]>([])
  const [answeredTick, setAnsweredTick] = useState(0)
  /** Removed answers, as on the canvas: per open conversation and in memory only. */
  const undoStackRef = useRef<HistoryEntry[]>([])
  const redoStackRef = useRef<RedoEntry[]>([])
  const stateRef = useRef<ConversationState>({
    context: options?.initial?.context ?? '',
    turns: options?.initial?.turns ?? []
  })

  useEffect(() => {
    stateRef.current = state
  }, [state])

  const { requestSave, saveSnapshot, saveError, reportSaveOutcome, clearSaveError } =
    useConversationPersistence(state, conversationMetaRef)

  const getRequests = useCallback((): RequestBookkeeping => requestsRef.current, [])

  const setRequests = useCallback((book: RequestBookkeeping): void => {
    requestsRef.current = book
  }, [])

  const cancelAllRequests = useCallback((): void => {
    const { book, requestIds } = clearRequests(requestsRef.current)
    requestsRef.current = book
    for (const requestId of requestIds) window.api.chatCancel(requestId)
  }, [])

  useEffect(() => {
    return subscribeChatTransport({
      role,
      getRequests,
      setRequests,
      setState,
      setActivityLabels,
      setLoading,
      setContextReady,
      requestSave,
      onAnswered: (scope) => {
        // The answer lands in state on this same update; guidance reads it once it has.
        answeredRef.current.push(scope)
        setAnsweredTick((tick) => tick + 1)
      },
      onGrown: options?.onGrown,
      onReplaceConversation: (imported) => {
        // The transferred conversation replaces every in-flight request; their
        // late chunks must not land on turns of the imported state.
        cancelAllRequests()
        undoStackRef.current = []
        redoStackRef.current = []
        setState({ ...imported.state, turns: finalizeTurns(imported.state.turns) })
        setLoading(false)
        setConversationId(imported.conversationId)
        setConversationTitle(imported.conversationTitle)
        clearSaveError()
        // Keep the meta so the next message updates the transferred record
        // instead of creating a second conversation under a new id.
        conversationMetaRef.current = {
          id: imported.conversationId,
          source: 'chat',
          title: imported.conversationTitle,
          createdAt: imported.conversationCreatedAt,
          updatedAt: new Date().toISOString(),
          kbFed: false
        }
        expansionIdCounterRef.current = maxExpansionId(imported.state.turns) + 1
        options?.onReplaceConversation?.()
      }
    })
    // Subscriptions are mounted once: the IPC bridge outlives every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Requests leave the book on many paths (stop, navigation, retry); a new one is the moment
   * a dropped request's label could reach a reused id, so that is when they are forgotten.
   */
  const forgetDroppedActivity = useCallback((): void => {
    const live = new Set(requestsRef.current.pending.keys())
    setActivityLabels((prev) => liveActivityLabels(prev, (requestId) => live.has(requestId)))
  }, [])

  const requestCompletion = useCallback(
    (messages: ProviderMessage[], assistantTurnId: number) => {
      const requestId = generateRequestId()
      requestsRef.current = registerSend(requestsRef.current, requestId, assistantTurnId)
      forgetDroppedActivity()
      window.api.chatSend({
        messages: withCopiedFiles(messages, stateRef.current.materials),
        requestId,
        role,
        materials: materialIds(stateRef.current.materials)
      })
      setLoading(true)
    },
    [role, forgetDroppedActivity]
  )

  const stop = useCallback(() => {
    // Expands are cancellable too: drop them *before* cancelling so their
    // pending chunks cannot land on a frame that just became an error.
    const expands = discardExpands(requestsRef.current)
    requestsRef.current = expands.book
    for (const requestId of expands.requestIds) window.api.chatCancel(requestId)
    if (expands.requestIds.length > 0) {
      setState((prev) => ({ ...prev, turns: finalizeTurns(prev.turns) }))
    }

    const activeSendId = expands.book.activeSendId
    if (!activeSendId) {
      // Nothing in flight to abort; make sure the UI cannot stay in a loading state.
      setLoading(false)
      return
    }
    window.api.chatCancel(activeSendId)
  }, [])

  /**
   * Drops the turn at `cutIndex` and everything after it, optionally appends a
   * replacement user turn, and re-sends the conversation for a fresh answer.
   */
  const truncateAndResend = useCallback(
    (cutIndex: number, userTurn?: Turn) => {
      const current = stateRef.current
      // Anything after the cut is being replaced; expand streams attached to
      // those turns must not keep running against state that no longer exists.
      const droppedTurnIds = new Set(current.turns.slice(cutIndex).map((turn) => turn.id))
      const expands = discardExpandsForTurns(requestsRef.current, droppedTurnIds)
      requestsRef.current = expands.book
      for (const requestId of expands.requestIds) window.api.chatCancel(requestId)

      const baseTurns = [...current.turns.slice(0, cutIndex), ...(userTurn ? [userTurn] : [])]
      const baseState: ConversationState = { ...current, turns: baseTurns }
      const assistantTurnId = nextTurnId++
      const messages = withAnswerLength(
        serializeForChat(baseState, role),
        baseTurns.at(-1)?.answerLength
      )
      setState({
        ...baseState,
        turns: [
          ...baseTurns,
          { id: assistantTurnId, role: 'assistant', content: '', expansions: [] }
        ]
      })
      requestCompletion(messages, assistantTurnId)
    },
    [role, requestCompletion]
  )

  const replaceAssistantTurn = useCallback(
    (turnId: number, errorOnly: boolean) => {
      if (loading) return
      const current = stateRef.current
      const turnIndex = current.turns.findIndex((turn) => turn.id === turnId)
      const target = turnIndex >= 0 ? current.turns[turnIndex] : undefined
      if (!target || target.role !== 'assistant') return
      if (errorOnly ? !target.error : target.content.trim() === '') return

      let hasUserTurn = false
      for (let i = turnIndex - 1; i >= 0; i--) {
        if (current.turns[i].role === 'user') {
          hasUserTurn = true
          break
        }
      }
      if (!hasUserTurn) return

      truncateAndResend(turnIndex)
    },
    [loading, truncateAndResend]
  )

  const retry = useCallback(
    (turnId: number) => {
      replaceAssistantTurn(turnId, true)
    },
    [replaceAssistantTurn]
  )

  const regenerate = useCallback(
    (turnId: number) => {
      replaceAssistantTurn(turnId, false)
    },
    [replaceAssistantTurn]
  )

  const editMessage = useCallback(
    (turnId: number, content: string) => {
      const trimmed = content.trim()
      if (loading) return
      const turnIndex = stateRef.current.turns.findIndex((turn) => turn.id === turnId)
      const original = stateRef.current.turns[turnIndex]
      if (turnIndex < 0 || original.role !== 'user') return
      if (trimmed === '' && !original.attachments?.length) return
      // An edit changes the words; the images stay on the message.
      truncateAndResend(turnIndex, {
        id: nextTurnId++,
        role: 'user',
        content: trimmed,
        expansions: [],
        ...(original.attachments?.length ? { attachments: original.attachments } : {}),
        ...(original.answerLength ? { answerLength: original.answerLength } : {})
      })
    },
    [loading, truncateAndResend]
  )

  /** Swaps the title cut from the first message for a model-written one, unless renamed since. */
  const nameConversation = useCallback(
    (id: string, fallback: string, firstMessage: string): void => {
      void window.api.generateConversationTitle(firstMessage).then(
        (generated) => {
          const meta = conversationMetaRef.current
          if (!generated || meta?.id !== id || meta.title !== fallback) return
          meta.title = generated
          setConversationTitle(generated)
          requestSave(false)
        },
        (err: unknown) => console.warn('Could not generate a conversation title:', err)
      )
    },
    [requestSave]
  )

  const send = useCallback(
    (content: string, attachments?: ImageAttachment[], answerLength?: AnswerLength) => {
      const trimmed = content.trim()
      const hasImages = (attachments?.length ?? 0) > 0
      if ((trimmed === '' && !hasImages) || loading) return
      if (role === 'lookup' && !contextReady) return

      if (!conversationMetaRef.current) {
        const id = crypto.randomUUID()
        const title = buildConversationTitle(trimmed || (attachments?.[0]?.name ?? ''))
        const now = new Date().toISOString()
        conversationMetaRef.current = {
          id,
          source: role,
          title,
          createdAt: now,
          updatedAt: now,
          kbFed: false
        }
        setConversationId(id)
        setConversationTitle(title)
        if (trimmed) nameConversation(id, title, trimmed)
      }

      const userTurnId = nextTurnId++
      const assistantTurnId = nextTurnId++
      const userTurn: Turn = {
        id: userTurnId,
        role: 'user',
        content: trimmed,
        expansions: [],
        ...(hasImages ? { attachments } : {}),
        ...(answerLength ? { answerLength } : {})
      }
      const snapshot = stateRef.current
      const messages = withAnswerLength(
        serializeForChat(
          { ...snapshot, turns: [...snapshot.turns, userTurn] },
          role as 'chat' | 'lookup'
        ),
        answerLength
      )

      requestCompletion(messages, assistantTurnId)

      setState((prev) => ({
        ...prev,
        turns: [
          ...prev.turns,
          userTurn,
          { id: assistantTurnId, role: 'assistant', content: '', expansions: [] }
        ]
      }))
      if (role === 'lookup' && !hasSentRef.current) {
        window.api.lookupTriggerGrow()
      }
      hasSentRef.current = true
    },
    [loading, role, contextReady, requestCompletion, nameConversation]
  )

  const startExpansion = useCallback(
    (turnId: number, expansionId: number, messages: ProviderMessage[]): void => {
      const requestId = generateRequestId()
      requestsRef.current = registerExpand(requestsRef.current, requestId, turnId, expansionId)
      forgetDroppedActivity()
      window.api.chatExpand({
        messages: withCopiedFiles(messages, stateRef.current.materials),
        requestId,
        role,
        materials: materialIds(stateRef.current.materials)
      })
    },
    [role, forgetDroppedActivity]
  )

  const expand = useCallback(
    (
      turnId: number,
      target: ExpansionTarget,
      prompt?: string,
      attachments?: ImageAttachment[],
      answerLength?: AnswerLength
    ): ExpandOutcome => {
      const turn = stateRef.current.turns.find((item) => item.id === turnId)
      if (!turn) return { ok: false, reason: 'Message not found.' }

      const input = expansionMessageInput(turn, target.parentExpansionId, target)
      if (!input) return { ok: false, reason: 'Selection is no longer available.' }
      // Re-check the markdown anchoring against the current source: the range
      // was measured on the DOM, which may lag one streamed chunk behind.
      if (!isAnchoredRange(input.answer, target)) {
        return { ok: false, reason: 'Select text inside a single paragraph.' }
      }

      const messages = buildExpandRequest(
        stateRef.current,
        turn,
        target.parentExpansionId,
        target,
        role,
        prompt,
        attachments
      )
      if (!messages) return { ok: false, reason: 'Selection is no longer available.' }
      const asked = withAnswerLength(messages, answerLength)

      const expansionId = expansionIdCounterRef.current
      const insertion = insertExpansionInTurns(
        stateRef.current.turns,
        turnId,
        target,
        expansionId,
        prompt,
        attachments,
        answerLength
      )
      if (!insertion.ok) return { ok: false, reason: insertion.reason }

      expansionIdCounterRef.current += 1
      startExpansion(turnId, expansionId, asked)

      setState((prev) => {
        const result = insertExpansionInTurns(
          prev.turns,
          turnId,
          target,
          expansionId,
          prompt,
          attachments,
          answerLength
        )
        return result.ok ? { ...prev, turns: result.turns } : prev
      })
      return { ok: true }
    },
    [role, startExpansion]
  )

  /** Stops the streams writing to an expansion or anything nested under it. */
  const cancelExpansionStreams = useCallback((expansionId: number): void => {
    const location = findExpansionInTurns(stateRef.current.turns, expansionId)
    if (!location) return
    const { book, requestIds } = discardExpandsForExpansions(
      requestsRef.current,
      new Set(expansionSubtreeIds(location.node))
    )
    requestsRef.current = book
    for (const requestId of requestIds) window.api.chatCancel(requestId)
  }, [])

  /** A fresh answer in place, to `prompt`: Retry and Regenerate keep the question, Edit changes it. */
  const restartExpansionWith = useCallback(
    (expansionId: number, prompt: string | undefined) => {
      const location = findExpansionInTurns(stateRef.current.turns, expansionId)
      if (!location) return
      const parentId = location.parent?.id
      const input = expansionMessageInput(location.turn, parentId, location.node)
      if (!input || !isAnchoredRange(input.answer, location.node)) return

      const messages = buildExpandRequest(
        stateRef.current,
        location.turn as Turn,
        parentId,
        location.node,
        role,
        prompt,
        location.node.attachments
      )
      if (!messages) return

      cancelExpansionStreams(expansionId)
      startExpansion(
        location.turn.id,
        expansionId,
        withAnswerLength(messages, location.node.answerLength)
      )
      setState((prev) => ({
        ...prev,
        turns: restartExpansion(updateExpansion(prev.turns, expansionId, { prompt }), expansionId)
      }))
      requestSave(true)
    },
    [role, startExpansion, cancelExpansionStreams, requestSave]
  )

  const retryExpansion = useCallback(
    (expansionId: number) => {
      const location = findExpansionInTurns(stateRef.current.turns, expansionId)
      if (location) restartExpansionWith(expansionId, location.node.prompt)
    },
    [restartExpansionWith]
  )

  /** A blank question goes back to the plain definition or explanation. */
  const editExpansion = useCallback(
    (expansionId: number, prompt: string) => {
      const question = prompt.trim()
      restartExpansionWith(expansionId, question === '' ? undefined : question)
    },
    [restartExpansionWith]
  )

  const dismissExpansion = useCallback(
    (expansionId: number) => {
      cancelExpansionStreams(expansionId)
      const taken = takeExpansionFromTurns(stateRef.current.turns, expansionId)
      if (!taken) return
      undoStackRef.current = [
        ...undoStackRef.current,
        { kind: 'removed' as const, removed: taken.removed }
      ].slice(-UNDO_LIMIT)
      redoStackRef.current = []
      stateRef.current = { ...stateRef.current, turns: taken.turns }
      setState((prev) => ({
        ...prev,
        turns: removeExpansionInTurns(prev.turns, expansionId)
      }))
      requestSave(true)
    },
    [cancelExpansionStreams, requestSave]
  )

  /** Stops the streams writing to answers a Transform took with its passage. */
  const cancelTransformedStreams = useCallback((record: TransformRecord): void => {
    const ids = new Set(record.removedNodes.flatMap((node) => expansionSubtreeIds(node)))
    if (ids.size === 0) return
    const { book, requestIds } = discardExpandsForExpansions(requestsRef.current, ids)
    requestsRef.current = book
    for (const requestId of requestIds) window.api.chatCancel(requestId)
  }, [])

  /**
   * Applies `step` now, so the next step reads its result before React renders, and again on
   * the state React holds, which may carry chunks not rendered yet.
   */
  const commitTurns = useCallback(
    (turns: Turn[], step: (prev: Turn[]) => Turn[] | null): void => {
      stateRef.current = { ...stateRef.current, turns }
      setState((prev) => ({ ...prev, turns: step(prev.turns) ?? prev.turns }))
      requestSave(true)
    },
    [requestSave]
  )

  /** An entry that no longer fits (its text was edited or regenerated) is dropped. */
  const undo = useCallback((): boolean => {
    while (undoStackRef.current.length > 0) {
      const entry = undoStackRef.current.at(-1) as HistoryEntry
      undoStackRef.current = undoStackRef.current.slice(0, -1)
      if (entry.kind === 'transform') {
        const turns = undoTransformInTurns(stateRef.current.turns, entry.record)
        if (!turns) continue
        redoStackRef.current = [...redoStackRef.current, entry]
        commitTurns(turns, (prev) => undoTransformInTurns(prev, entry.record))
        return true
      }
      const { removed } = entry
      const turns = restoreExpansionInTurns(stateRef.current.turns, removed)
      if (!turns) continue
      redoStackRef.current = [...redoStackRef.current, { kind: 'removed', id: removed.node.id }]
      commitTurns(turns, (prev) => restoreExpansionInTurns(prev, removed))
      return true
    }
    return false
  }, [commitTurns])

  const redo = useCallback((): boolean => {
    while (redoStackRef.current.length > 0) {
      const entry = redoStackRef.current.at(-1) as RedoEntry
      redoStackRef.current = redoStackRef.current.slice(0, -1)
      if (entry.kind === 'transform') {
        const applied = redoTransformInTurns(stateRef.current.turns, entry.record)
        if (!applied) continue
        cancelTransformedStreams(applied.record)
        undoStackRef.current = [
          ...undoStackRef.current,
          { kind: 'transform' as const, record: applied.record }
        ]
        commitTurns(
          applied.turns,
          (prev) => redoTransformInTurns(prev, entry.record)?.turns ?? null
        )
        return true
      }
      const taken = takeExpansionFromTurns(stateRef.current.turns, entry.id)
      if (!taken) continue
      cancelExpansionStreams(entry.id)
      undoStackRef.current = [
        ...undoStackRef.current,
        { kind: 'removed' as const, removed: taken.removed }
      ]
      commitTurns(taken.turns, (prev) => removeExpansionInTurns(prev, entry.id))
      return true
    }
    return false
  }, [cancelExpansionStreams, cancelTransformedStreams, commitTurns])

  const forgetHistory = useCallback((): void => {
    undoStackRef.current = []
    redoStackRef.current = []
  }, [])

  /** A highlight is content for the curator: it marks the conversation for another pass. */
  const toggleHighlight = useCallback<HighlightRequest>(
    (turnId, range, parentExpansionId) => {
      setState((prev) => ({
        ...prev,
        turns: toggleHighlightInTurns(prev.turns, turnId, range, parentExpansionId)
      }))
      requestSave(true)
    },
    [requestSave]
  )

  /**
   * Transform (T90): the assistant's model rewrites the passage, and the new text goes in only if
   * the answer is still the text it was asked on. It is an undo step, and content for the
   * curator, which reads the instruction from the answer's `transforms`.
   */
  const transform = useCallback<TransformHandler>(
    async (target, passage, instruction) => {
      const scope = { turnId: target.turnId, expansionId: target.parentExpansionId }
      const request = answerRequest(stateRef.current, scope, role)
      if (!request) return { ok: false, reason: 'This answer cannot be transformed yet.' }
      const id = generateRequestId()
      setRewriting((prev) => [...prev, { id, target, passage, instruction, text: null }])
      let reply: TransformReply
      try {
        reply = await askTransform(
          transformRequest(request.messages, request.source, target, instruction),
          (text) =>
            setRewriting((prev) => prev.map((item) => (item.id === id ? { ...item, text } : item)))
        )
      } catch (err) {
        reply = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      setRewriting((prev) => prev.filter((item) => item.id !== id))
      if (!reply.ok) return { ok: false, reason: `Could not transform it: ${reply.error}` }
      if (reply.text === passage) return { ok: false, reason: transformUnchangedNotice(reply.done) }
      if (answerRequest(stateRef.current, scope, role)?.source !== request.source) {
        return { ok: false, reason: 'The answer changed while it was being transformed.' }
      }
      const applied = transformInTurns(
        stateRef.current.turns,
        target,
        passage,
        reply.text,
        instruction
      )
      if (!applied) return { ok: false, reason: 'The passage is no longer there.' }
      cancelTransformedStreams(applied.record)
      undoStackRef.current = [
        ...undoStackRef.current,
        { kind: 'transform' as const, record: applied.record }
      ].slice(-UNDO_LIMIT)
      redoStackRef.current = []
      commitTurns(
        applied.turns,
        (prev) => transformInTurns(prev, target, passage, reply.text, instruction)?.turns ?? null
      )
      const notice = transformDoneNotice(reply.done)
      return notice ? { ok: true, notice } : { ok: true }
    },
    [role, cancelTransformedStreams, commitTurns]
  )

  /**
   * After an answer, the guidance pass marks a few of its passages and gives it a title (T83; the
   * title is kept with the answer, though only canvas cards show one). The look-up popup is left out; the reply is placed only
   * if that answer is still the same text.
   */
  useEffect(() => {
    if (answeredRef.current.length === 0) return
    const scopes = answeredRef.current
    answeredRef.current = []
    if (role !== 'chat') return
    for (const scope of scopes) {
      const request = guidanceRequest(state, scope, role)
      if (!request) continue
      const { source, messages } = request
      void askGuidance(messages).then(
        ({ title, proposals }) => {
          if (proposals.length === 0 && !title) return
          setState((prev) => {
            const target = guidanceTarget(prev.turns, scope)
            if (target?.source !== source) return prev
            const marks = placeGuidanceMarks(
              source,
              target.expansions,
              proposals,
              guidanceMarkLimit(source, markDensityRef.current),
              guidanceAnchor(source)
            )
            if (marks.length === 0 && !title) return prev
            return { ...prev, turns: setGuidanceInTurns(prev.turns, scope, marks, title) }
          })
          requestSave(false)
        },
        (err: unknown) => console.warn('Could not mark guidance:', err)
      )
    }
    // Runs once per finished answer; `state` is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answeredTick])

  /** Expand opens an expansion on the passage with the mark's question; both are signals. */
  const guide = useCallback<GuidanceHandler>(
    (scope, mark, action) => {
      if (action === 'expand') {
        const target = { start: mark.start, end: mark.end, parentExpansionId: scope.expansionId }
        if (!expand(scope.turnId, target, mark.question).ok) return
      }
      const status = action === 'expand' ? 'expanded' : 'silenced'
      // A Delta mark that named the user's belief tells that note how the push went.
      const feedback = beliefFeedbackFor(stateRef.current.turns, scope, mark.start, status)
      if (feedback) {
        void window.api
          .beliefFeedback(feedback)
          .catch((err: unknown) => console.warn('Could not update the belief note:', err))
      }
      setState((prev) => ({
        ...prev,
        turns: setGuidanceStatusInTurns(prev.turns, scope, mark.start, status)
      }))
      requestSave(true)
    },
    [expand, requestSave]
  )

  const fold = useCallback(
    (expansionId: number) => {
      setState((prev) => ({ ...prev, turns: setExpansionFolded(prev.turns, expansionId, true) }))
      requestSave(false)
    },
    [requestSave]
  )

  const unfold = useCallback(
    (expansionId: number) => {
      setState((prev) => ({ ...prev, turns: setExpansionFolded(prev.turns, expansionId, false) }))
      requestSave(false)
    },
    [requestSave]
  )

  const renameConversation = useCallback(
    (title: string) => {
      const meta = conversationMetaRef.current
      if (!meta) return
      const trimmed = title.trim().slice(0, CONVERSATION_TITLE_MAX_LENGTH).trimEnd()
      if (trimmed === '' || trimmed === meta.title) return
      meta.title = trimmed
      setConversationTitle(trimmed)
      // A rename is metadata, not content: recents keep their order.
      requestSave(false)
    },
    [requestSave]
  )

  const newChat = useCallback(() => {
    cancelAllRequests()
    forgetHistory()
    saveSnapshot(stateRef.current, false)
    setState({ context: '', turns: [] })
    setLoading(false)
    setConversationId(null)
    setConversationTitle('')
    clearSaveError()
    conversationMetaRef.current = null
  }, [cancelAllRequests, forgetHistory, saveSnapshot, clearSaveError])

  const deleteConversation = useCallback(async (): Promise<void> => {
    const meta = conversationMetaRef.current
    if (!meta) return
    cancelAllRequests()
    forgetHistory()
    // Detach before the delete so no later autosave can recreate the record.
    conversationMetaRef.current = null
    setState({ context: '', turns: [] })
    setLoading(false)
    setConversationId(null)
    setConversationTitle('')
    clearSaveError()
    await window.api.deleteConversation(meta.id)
  }, [cancelAllRequests, forgetHistory, clearSaveError])

  const loadConversation = useCallback(
    async (id: string) => {
      cancelAllRequests()
      setLoading(false)

      const meta = conversationMetaRef.current
      if (meta) {
        const outcome = await saveConversationState(stateRef.current, meta)
        reportSaveOutcome(meta.id, outcome)
        // Stay on the unsaved chat so its error is seen and its content is not lost.
        if (outcome && !outcome.ok) return
      }

      const loaded = await window.api.loadConversation(id)
      // A canvas belongs to the canvas view; saving it from here would lose its layout.
      if (!loaded || loaded.source === 'canvas') return

      const loadedState = linearStateOf(loaded)
      forgetHistory()
      setState({ ...loadedState, turns: finalizeTurns(loadedState.turns) })
      setConversationId(loaded.id)
      setConversationTitle(loaded.title)
      conversationMetaRef.current = {
        id: loaded.id,
        source: loaded.source,
        title: loaded.title,
        createdAt: loaded.createdAt,
        updatedAt: loaded.updatedAt,
        kbFed: loaded.kbFed
      }
      clearSaveError()
      expansionIdCounterRef.current = maxExpansionId(loaded.state.turns) + 1
    },
    [cancelAllRequests, forgetHistory, reportSaveOutcome, clearSaveError]
  )

  /* ---- Dropped materials (T77) ---- */

  // Requests read `stateRef` at once, so a drop that asks right away already names the items.
  const changeMaterials = useCallback(
    (change: (list: MaterialRef[]) => MaterialRef[]): void => {
      const materials = change(stateRef.current.materials ?? [])
      stateRef.current = { ...stateRef.current, materials }
      setState((prev) => ({ ...prev, materials }))
      requestSave(false)
    },
    [requestSave]
  )

  const addMaterials = useCallback(
    (items: readonly MaterialRef[]): void => changeMaterials((list) => withMaterials(list, items)),
    [changeMaterials]
  )

  const removeMaterial = useCallback(
    (id: string): void => changeMaterials((list) => withoutMaterial(list, id)),
    [changeMaterials]
  )

  const toolActivity = useMemo(() => resolveToolActivity(activityLabels), [activityLabels])

  return {
    state,
    toolActivity,
    rewriting,
    loading,
    contextReady,
    conversationId,
    conversationTitle,
    saveError,
    send,
    stop,
    retry,
    regenerate,
    editMessage,
    expand,
    retryExpansion,
    editExpansion,
    dismissExpansion,
    undo,
    redo,
    toggleHighlight,
    transform,
    guide,
    fold,
    unfold,
    renameConversation,
    newChat,
    deleteConversation,
    loadConversation,
    addMaterials,
    removeMaterial,
    setState
  }
}
