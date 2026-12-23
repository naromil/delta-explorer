/**
 * Canvas state: one open canvas, its turns and layout, and its streams.
 *
 * It lives in `App` so answers keep streaming while another view is open. A
 * canvas is a conversation record with `source: 'canvas'`, so main and the
 * curator treat it as one. Unlike a chat, its turns are a pool rather than a
 * line: what a request sends is found by walking a card's session.
 */
import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CanvasAxes,
  CanvasBoardKind,
  CanvasCard,
  CanvasExpansionCard,
  CanvasLayout,
  CanvasLink,
  CanvasMessageCard,
  CanvasRect,
  CanvasWebChat
} from '@delta/core/canvas'
import {
  DEFAULT_EXPANSION_SIZE,
  DEFAULT_MESSAGE_SIZE,
  DEFAULT_PAGE_SIZE,
  cardWidthForAnswerLength,
  cascadeCardIds,
  BOTH_AXES,
  fitCardToAnswer,
  fitCollapsedCard,
  normalizeCanvasLayout,
  openCardSize,
  withoutField,
  withSizeFixed
} from '@delta/core/canvas'
import { answerRoom, besidePictures, estimateWords } from '@delta/core/card-words'
import type { CanvasFrameUpdate } from '@delta/core/canvas-arrange'
import { toFreeBoard, toLinearBoard } from '@delta/core/canvas-board'
import type { CanvasPatch, CanvasPatchDirection } from '@delta/core/canvas-history'
import { applyCanvasPatch, diffCanvas } from '@delta/core/canvas-history'
import type { CanvasContextLink } from '@delta/core/canvas-context'
import type { ConversationMeta, ProviderMessage, Turn } from '@delta/core/conversation'
import { CONVERSATION_TITLE_MAX_LENGTH, buildConversationTitle } from '@delta/core/conversation'
import {
  expansionCardRequest,
  messageCardRequest,
  withAddedCardHistory,
  withGuidanceHistory,
  withSpawnDistances
} from '@delta/core/canvas-request'
import type { CanvasSpawn } from '@delta/core/canvas-spawn'
import {
  VISUAL_WIDTHS,
  settleSpawns,
  soundSpawn,
  spawnRect,
  spawnRole,
  withQuestionRewritten
} from '@delta/core/canvas-spawn'
import type { GuidanceScope } from '@delta/core/guidance'
import {
  placeGuidanceMarks,
  setGuidanceInTurns,
  setGuidanceStatusInTurns,
  beliefFeedbackFor
} from '@delta/core/guidance'
import { guidanceMarkLimit } from '@delta/core/prompts'
import { useBoardPreferences } from '../lib/board-preferences'
import type { ExpansionRange, ExpansionTarget, GuidanceStatus } from '@delta/core/rich-text'
import {
  applyExpansionChunk,
  expansionMessageInput,
  expansionSubtreeIds,
  finalizeTurns,
  findExpansionInTurns,
  flattenMarkdown,
  insertExpansionInTurns,
  maxExpansionId,
  removeExpansionInTurns,
  restartExpansion,
  toggleHighlightInTurns,
  setHighlightNoteInTurns,
  updateExpansion
} from '@delta/core/rich-text'
import type { MaterialRef } from '@delta/core/materials'
import type { PendingTransform, TransformReply, TransformTarget } from '@delta/core/transform'
import {
  targetAfter,
  transformDoneNotice,
  transformUnchangedNotice,
  transformInTurns,
  transformRequest
} from '@delta/core/transform'
import {
  materialIds,
  soundMaterials,
  withCopiedFiles,
  withMaterials,
  withoutMaterial
} from '@delta/core/materials'
import { isAnchoredRange } from '../lib/markdown'
import { guidanceAnchor, guidanceTarget, titleOf } from '../lib/guidance'
import { generateRequestId } from '../lib/request-id'
import type { ExpandOutcome } from '../conversation/expand-outcome'
import type { TransformHandler } from '../conversation/useExpansionContextMenu'
import { cardText } from '../lib/card-text'
import { useUiHost } from '../host'
import type { ExportResult, StreamListener } from '../host'
import type { ActivityLabels, ToolActivity } from '../lib/tool-activity'
import {
  HISTORY_LIMIT,
  PAGE_TEXT_LIMIT,
  SAVE_DELAY_MS,
  allocateTurnId,
  emptyDoc,
  isUntitled,
  newMeta,
  requestBelongsTo,
  snapshotOf
} from './canvas-state'
import type {
  CanvasAskRequest,
  CanvasAsker,
  CanvasCardUpdate,
  CanvasDoc,
  CanvasDocView,
  CanvasExpandPlacement,
  CanvasHistoryStep,
  CanvasImport,
  CanvasMeta,
  CanvasNoun,
  CanvasOpening,
  CanvasPageInput,
  CanvasSpawnedForm,
  CanvasState,
  PendingRequest
} from './canvas-state'
import { useCanvasLayout } from './useCanvasLayout'
import {
  NO_ACTIVITY_LABELS,
  liveActivityLabels,
  resolveToolActivity,
  withActivityLabel,
  withoutActivityLabel
} from '../lib/tool-activity'

export interface CanvasOptions {
  /** Start on a new, empty canvas instead of reopening the newest one (the desktop app). */
  startFresh?: boolean
  /** The board its canvases are on (T100): only those open here, and new ones start on it. */
  board?: CanvasBoardKind
  /** What the interface calls one; a canvas unless given. */
  noun?: CanvasNoun
}

/** One answer's guidance scope as a key: its turn, and its expansion when it is one. */
function scopeKey(scope: GuidanceScope): string {
  return `${scope.turnId}:${scope.expansionId ?? ''}`
}

export function useCanvas(asker?: CanvasAsker | null, options?: CanvasOptions): CanvasState {
  const startFresh = options?.startFresh ?? false
  const board = options?.board
  const noun = options?.noun ?? 'canvas'
  const isFree = board === 'free'
  const host = useUiHost()
  /** How many marks an answer gets (#183), read when its guidance comes back. */
  const markDensity = useBoardPreferences().markDensity
  const markDensityRef = useRef(markDensity)
  useEffect(() => {
    markDensityRef.current = markDensity
  }, [markDensity])
  const [doc, setDoc] = useState<CanvasDoc>(() => emptyDoc(board))
  const [loaded, setLoaded] = useState(false)
  const [sessions, setSessions] = useState<ConversationMeta[]>([])
  const [meta, setMeta] = useState<CanvasMeta>(() => newMeta(noun))
  const [streamingTurnIds, setStreamingTurnIds] = useState<ReadonlySet<number>>(new Set())
  const [fitCardIds, setFitCardIds] = useState<ReadonlySet<string>>(new Set())
  const [startedPageId, setStartedPageId] = useState<string | null>(null)
  const [opening, setOpening] = useState<CanvasOpening | null>(null)
  const [activityLabels, setActivityLabels] = useState<ActivityLabels>(NO_ACTIVITY_LABELS)
  const [noteLabels, setNoteLabels] = useState<ActivityLabels>(NO_ACTIVITY_LABELS)
  const [rewriting, setRewriting] = useState<readonly PendingTransform[]>([])
  /** Where each passage being rewritten stands now: another rewrite going in may move it. */
  const rewriteTargetsRef = useRef(new Map<string, TransformTarget>())

  // Requests start from event handlers and must see the newest state at once.
  const docRef = useRef(doc)
  const metaRef = useRef(meta)
  const requestsRef = useRef(new Map<string, PendingRequest>())
  const askerRef = useRef(asker ?? null)
  /** Stop handles of the requests an asker took instead of the host. */
  const askerStopsRef = useRef(new Map<string, () => void>())
  /** The stream listener, which an asker's events go through as the host's do. */
  const listenerRef = useRef<StreamListener | null>(null)
  /** Exploration cards an answer asked for, held until it finishes so they see all of it. */
  const pendingExploresRef = useRef(new Map<number, Extract<CanvasSpawn, { kind: 'explore' }>[]>())
  /** Places cards a model added beside a card, set with the stream listener. */
  const addSpawnsRef = useRef<(cardId: string, spawns: CanvasSpawn[]) => void>(() => {})
  /** On the free board: cards the agent placed that the user has not moved, the only ones tidied. */
  const agentPlacedRef = useRef(new Set<string>())
  /** Answers (top cards, not spawned ones) whose cards get tidied once they have all settled. */
  const settlingRef = useRef(new Set<string>())
  const [settleTick, setSettleTick] = useState(0)
  const expansionCounterRef = useRef(1)
  const saveTimerRef = useRef<number | null>(null)
  const loadStartedRef = useRef(false)
  const undoStackRef = useRef<CanvasPatch[]>([])
  const redoStackRef = useRef<CanvasPatch[]>([])
  const [historyLabels, setHistoryLabels] = useState<{
    undo: string | null
    redo: string | null
  }>({ undo: null, redo: null })

  const updateDoc = useCallback((change: (prev: CanvasDoc) => CanvasDoc): void => {
    docRef.current = change(docRef.current)
    setDoc(docRef.current)
  }, [])

  const updateMeta = useCallback((patch: Partial<CanvasMeta>): void => {
    metaRef.current = { ...metaRef.current, ...patch }
    setMeta(metaRef.current)
  }, [])

  const refreshSessions = useCallback((): Promise<ConversationMeta[]> => {
    return host.listConversations().then(
      (list) => {
        setSessions(list)
        return list
      },
      (err: unknown) => {
        console.warn('Failed to list conversations:', err)
        return []
      }
    )
  }, [host])

  /* ---- Persistence ---- */

  const flushSave = useCallback((): Promise<void> => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
    const current = metaRef.current
    const { turns, layout } = docRef.current
    const onFailure = (err: unknown): void => console.warn('Failed to save canvas:', err)

    if (layout.cards.length === 0 && layout.frames.length === 0) {
      if (!current.persisted) return Promise.resolve()
      updateMeta({ persisted: false })
      return host.deleteConversation(current.id).then(() => {
        void refreshSessions()
      }, onFailure)
    }
    const firstSave = !current.persisted
    updateMeta({ persisted: true })
    return host
      .saveConversation({
        id: current.id,
        title: current.title,
        createdAt: current.createdAt,
        updatedAt: current.updatedAt,
        source: 'canvas',
        kbFed: current.kbFed,
        state: { turns: finalizeTurns(turns) },
        canvas: layout,
        ...(current.materials.length > 0 ? { materials: current.materials } : {})
      })
      .then(() => {
        if (firstSave) void refreshSessions()
      }, onFailure)
  }, [host, refreshSessions, updateMeta])

  /** `touchContent` is for content only: moving or panning never reorders the canvas list. */
  const requestSave = useCallback(
    (touchContent: boolean): void => {
      if (touchContent) updateMeta({ updatedAt: new Date().toISOString(), kbFed: false })
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => void flushSave(), SAVE_DELAY_MS)
    },
    [flushSave, updateMeta]
  )

  /* ---- Dropped materials (T77) ---- */

  // Not undoable content: a chip's × is its own way back, and answers already given stay.
  const addMaterials = useCallback(
    (items: readonly MaterialRef[]): void => {
      updateMeta({ materials: withMaterials(metaRef.current.materials, items) })
      requestSave(false)
    },
    [requestSave, updateMeta]
  )

  const removeMaterial = useCallback(
    (id: string): void => {
      updateMeta({ materials: withoutMaterial(metaRef.current.materials, id) })
      requestSave(false)
    },
    [requestSave, updateMeta]
  )

  /* ---- Undo and redo ---- */

  const syncHistory = useCallback((): void => {
    setHistoryLabels({
      undo: undoStackRef.current.at(-1)?.label ?? null,
      redo: redoStackRef.current.at(-1)?.label ?? null
    })
  }, [])

  /** Runs one user action and remembers what it changed, so it can be taken back. */
  const recorded = useCallback(
    (label: string, action: () => void): void => {
      const before = snapshotOf(docRef.current)
      action()
      const patch = diffCanvas(label, before, snapshotOf(docRef.current))
      if (!patch) return
      undoStackRef.current = [...undoStackRef.current, patch].slice(-HISTORY_LIMIT)
      redoStackRef.current = []
      syncHistory()
    },
    [syncHistory]
  )

  const stepHistory = useCallback(
    (direction: CanvasPatchDirection): CanvasHistoryStep | null => {
      const undoing = direction === 'undo'
      const from = undoing ? undoStackRef : redoStackRef
      const to = undoing ? redoStackRef : undoStackRef
      const patch = from.current.at(-1)
      if (!patch) return null
      const result = applyCanvasPatch(snapshotOf(docRef.current), patch, direction)
      if (!result.ok) {
        // That answer has moved on, so this step can never apply again.
        from.current = from.current.slice(0, -1)
        syncHistory()
        return { ok: false, reason: `“${patch.label}” can no longer be taken back.` }
      }
      from.current = from.current.slice(0, -1)
      to.current = [...to.current, patch]
      const { turns, cards, frames, links } = result.snapshot
      const turnsBefore = docRef.current.turns
      updateDoc((prev) => ({ turns, layout: { ...prev.layout, cards, frames, links } }))
      requestSave(patch.turns.length > 0)
      // An answer whose text went back is fitted to it again: a Transform changed its height.
      const changed = new Set(
        turns.filter((turn) => !turnsBefore.includes(turn)).map((turn) => turn.id)
      )
      const refit = cards.filter((card) => card.kind !== 'note' && changed.has(card.turnId))
      if (refit.length > 0) setFitCardIds((prev) => new Set([...prev, ...refit.map((c) => c.id)]))
      syncHistory()
      return { ok: true, label: patch.label }
    },
    [requestSave, syncHistory, updateDoc]
  )

  const undo = useCallback(() => stepHistory('undo'), [stepHistory])
  const redo = useCallback(() => stepHistory('redo'), [stepHistory])

  /* ---- Requests ---- */

  const syncStreaming = useCallback((): void => {
    const ids = new Set<number>()
    for (const request of requestsRef.current.values()) {
      if (request.kind === 'send') ids.add(request.turnId)
    }
    setStreamingTurnIds(ids)
    // A settled or dropped request's label must not outlive it.
    const live = new Set(requestsRef.current.keys())
    setActivityLabels((prev) => liveActivityLabels(prev, (requestId) => live.has(requestId)))
  }, [])

  const toolActivity = useMemo(
    (): ToolActivity => resolveToolActivity(activityLabels, noteLabels),
    [activityLabels, noteLabels]
  )

  const cancelStream = useCallback(
    (requestId: string): void => {
      const stop = askerStopsRef.current.get(requestId)
      if (stop) stop()
      else host.cancel(requestId)
    },
    [host]
  )

  const cancelRequests = useCallback(
    (matches: (request: PendingRequest) => boolean): void => {
      for (const [requestId, request] of [...requestsRef.current]) {
        if (!matches(request)) continue
        // Forgotten first, so a late chunk cannot land on what is being removed.
        requestsRef.current.delete(requestId)
        // Its settling answer will never arrive, so the explorations it asked for go with it.
        if (request.kind === 'send') pendingExploresRef.current.delete(request.turnId)
        cancelStream(requestId)
        askerStopsRef.current.delete(requestId)
      }
      syncStreaming()
    },
    [cancelStream, syncStreaming]
  )

  /** Whether this canvas's questions go to the asker rather than the host. */
  const asksElsewhere = useCallback((): boolean => {
    const current = askerRef.current
    return current !== null && current.handles(docRef.current.layout)
  }, [])

  const picturesRefused = useCallback(
    (): string | null => (asksElsewhere() ? 'Pictures cannot be sent to this web chat.' : null),
    [asksElsewhere]
  )

  /** Hands a request to the asker; its events reach the canvas as the host's would. */
  const askElsewhere = useCallback(
    (requestId: string, request: CanvasAskRequest): void => {
      const current = askerRef.current
      if (!current) return
      const send = request.kind === 'send'
      const listener = (): StreamListener | null => listenerRef.current
      const handle = current.ask(request, () => docRef.current, {
        live: () => requestsRef.current.has(requestId),
        text: (full) => {
          const pending = requestsRef.current.get(requestId)
          if (!pending) return
          if (pending.kind === 'send') {
            updateDoc((prev) => ({
              ...prev,
              turns: prev.turns.map((turn) =>
                turn.id === pending.turnId ? { ...turn, content: full } : turn
              )
            }))
          } else {
            listener()?.expandChunk({ requestId, text: full })
          }
        },
        done: (text, cancelled) => {
          if (send) listener()?.response({ requestId, text, cancelled })
          else listener()?.expandChunk({ requestId, text, done: true, cancelled })
        },
        error: (message, partial) => {
          if (send) listener()?.error({ requestId, error: message })
          else listener()?.expandChunk({ requestId, error: message, text: partial })
        }
      })
      // An asker may settle at once; only a request still waiting keeps its handle.
      if (requestsRef.current.has(requestId)) askerStopsRef.current.set(requestId, handle.stop)
    },
    [updateDoc]
  )

  const startSend = useCallback(
    (card: CanvasMessageCard, messages: ProviderMessage[] | null): void => {
      const requestId = generateRequestId()
      requestsRef.current.set(requestId, { kind: 'send', turnId: card.turnId })
      syncStreaming()
      if (messages) {
        // A card the model added may still draw, but does not branch further on its own.
        host.send({
          messages: withCopiedFiles(messages, metaRef.current.materials),
          requestId,
          role: 'chat',
          canvas: { explore: !card.spawned },
          materials: materialIds(metaRef.current.materials)
        })
      } else {
        askElsewhere(requestId, { kind: 'send', cardId: card.id })
      }
    },
    [askElsewhere, host, syncStreaming]
  )

  /** The words a card's answer is asked for: what its size holds, on the free board only (T149). */
  const wordsFor = useCallback(
    (card: CanvasCard, question: string, pictures = 0): number | undefined =>
      isFree
        ? estimateWords(
            besidePictures(answerRoom(card), pictures),
            flattenMarkdown(question).length,
            cardText()
          )
        : undefined,
    [isFree]
  )

  const sendCard = useCallback(
    (card: CanvasCard): void => {
      if (card.kind !== 'message') return
      if (asksElsewhere()) {
        startSend(card, null)
        return
      }
      const { turns, layout } = docRef.current
      const asked = turns.find((turn) => turn.id === card.userTurnId)
      const messages = messageCardRequest(
        layout.cards,
        layout.links,
        turns,
        card,
        wordsFor(card, asked?.content ?? '', asked?.attachments?.length)
      )
      // The model hears how the user has treated the cards it added before, to judge whether one is
      // welcome, and on the free board how far each side would place it: the linear board picks the
      // side by the traffic there (T142), so its requests carry no distances.
      startSend(
        card,
        host.canvasTools && !card.spawned
          ? withAddedCardHistory(
              isFree ? withSpawnDistances(messages, layout.cards, card.id) : messages,
              layout.cards,
              turns,
              card.id
            )
          : messages
      )
    },
    [asksElsewhere, host, isFree, startSend, wordsFor]
  )

  /** An expansion's request, to the asker or the host. */
  const startExpand = useCallback(
    (
      expansionId: number,
      messages: ProviderMessage[] | null,
      asked: Extract<CanvasAskRequest, { kind: 'expand' }>
    ): void => {
      const requestId = generateRequestId()
      requestsRef.current.set(requestId, { kind: 'expand', expansionId })
      if (messages) {
        // It may draw, in its answer or in a card of its own, but does not branch further.
        host.expand({
          messages: withCopiedFiles(messages, metaRef.current.materials),
          requestId,
          role: 'chat',
          canvas: { explore: false },
          materials: materialIds(metaRef.current.materials)
        })
      } else askElsewhere(requestId, asked)
    },
    [askElsewhere, host]
  )

  const expansionMessages = useCallback(
    (
      turn: Turn,
      target: ExpansionTarget,
      prompt: string | undefined,
      answerLength: AnswerLength | undefined,
      words: number | undefined,
      pictures: ImageAttachment[] | undefined
    ): ProviderMessage[] | null => {
      const { turns, layout } = docRef.current
      return expansionCardRequest(
        layout.cards,
        layout.links,
        turns,
        turn,
        target,
        prompt,
        answerLength,
        words,
        pictures
      )
    },
    []
  )

  const expand = useCallback(
    (
      turnId: number,
      target: ExpansionTarget,
      prompt: string | undefined,
      placement: CanvasExpandPlacement,
      answerLength?: AnswerLength,
      pictures?: ImageAttachment[]
    ): ExpandOutcome => {
      const turn = docRef.current.turns.find((item) => item.id === turnId)
      if (!turn) return { ok: false, reason: 'turn-not-found' }
      const input = expansionMessageInput(turn, target.parentExpansionId, target)
      if (!input) return { ok: false, reason: 'out-of-bounds' }
      if (!isAnchoredRange(input.answer, target)) return { ok: false, reason: 'not-anchored' }

      const expansionId = expansionCounterRef.current
      const insertion = insertExpansionInTurns(
        docRef.current.turns,
        turnId,
        target,
        expansionId,
        prompt,
        pictures,
        answerLength
      )
      if (!insertion.ok) return { ok: false, reason: insertion.reason }
      const cardId = crypto.randomUUID()
      const card: CanvasExpansionCard = {
        kind: 'expansion',
        id: cardId,
        rect: placement.rect,
        turnId,
        expansionId,
        hostId: placement.hostId,
        ...(placement.side ? { side: placement.side } : {}),
        ...(placement.unfixed?.w || placement.unfixed?.h
          ? { unfixed: { ...placement.unfixed } }
          : {}),
        ...(isFree ? { drawnHeight: placement.rect.h } : {})
      }
      const elsewhere = asksElsewhere()
      const messages = elsewhere
        ? null
        : expansionMessages(
            turn,
            target,
            prompt,
            answerLength,
            wordsFor(card, prompt ?? '', pictures?.length),
            pictures
          )
      if (!elsewhere && !messages) return { ok: false, reason: 'turn-not-found' }

      expansionCounterRef.current += 1
      updateDoc((prev) => ({
        turns: insertion.turns,
        layout: {
          ...prev.layout,
          cards: [...prev.layout.cards, card]
        }
      }))
      startExpand(expansionId, messages, {
        kind: 'expand',
        cardId,
        turnId,
        target,
        prompt
      })
      requestSave(true)
      return { ok: true, cardId }
    },
    [asksElsewhere, expansionMessages, isFree, requestSave, startExpand, updateDoc, wordsFor]
  )

  /**
   * The request that ends with the answer in `scope`, as the card asked it; null when gone.
   * `placed` adds what only the guidance pass needs: where a card on each side would land, and how
   * the user answered the marks of this canvas so far.
   */
  const guidanceMessages = useCallback(
    (scope: GuidanceScope, source: string, placed = true): ProviderMessage[] | null => {
      const { turns, layout } = docRef.current
      const turn = turns.find((item) => item.id === scope.turnId)
      if (!turn) return null
      let asked: ProviderMessage[] | null = null
      if (scope.expansionId === undefined) {
        const card = layout.cards.find(
          (item) => item.kind === 'message' && item.turnId === scope.turnId
        )
        if (card?.kind !== 'message') return null
        // Asked again as it was first asked: with its answer still blank.
        const before = turns.map((item) => (item.id === turn.id ? { ...item, content: '' } : item))
        const question = turns.find((item) => item.id === card.userTurnId)
        asked = messageCardRequest(
          layout.cards,
          layout.links,
          before,
          card,
          wordsFor(card, question?.content ?? '', question?.attachments?.length)
        )
      } else {
        const location = findExpansionInTurns(turns, scope.expansionId)
        const card = layout.cards.find(
          (item) => item.kind === 'expansion' && item.expansionId === scope.expansionId
        )
        if (!location || !card) return null
        const { node, parent } = location
        const target = { start: node.start, end: node.end, parentExpansionId: parent?.id }
        asked = expansionCardRequest(
          layout.cards,
          layout.links,
          turns,
          turn,
          target,
          node.prompt,
          node.answerLength,
          wordsFor(card, node.prompt ?? '', node.attachments?.length),
          node.attachments
        )
      }
      if (!asked) return null
      asked = withCopiedFiles(asked, metaRef.current.materials)
      if (!placed) return [...asked, { role: 'assistant', content: source }]
      // On the free board the guidance pass picks each mark's side, so it hears how far each lands.
      const owner = layout.cards.find((item) =>
        scope.expansionId === undefined
          ? item.kind === 'message' && item.turnId === scope.turnId
          : item.kind === 'expansion' && item.expansionId === scope.expansionId
      )
      const withDistances =
        isFree && owner ? withSpawnDistances(asked, layout.cards, owner.id) : asked
      return [...withGuidanceHistory(withDistances, turns), { role: 'assistant', content: source }]
    },
    [isFree, wordsFor]
  )

  /** Answers already sent to `host.titleAnswer` this session, by scope and text: asked once. */
  const titleAskedRef = useRef(new Set<string>())
  /**
   * Answers whose guidance pass is still out, by scope: that pass brings their title, and asks
   * for one on its own only if it brings none, so zooming out meanwhile does not pay twice.
   */
  const guidancePendingRef = useRef(new Set<string>())

  /** Fits the card that shows the answer in `scope` again, after its text changed. */
  const refitScope = useCallback((scope: GuidanceScope): void => {
    const card = docRef.current.layout.cards.find((item) =>
      scope.expansionId === undefined
        ? item.kind === 'message' && item.turnId === scope.turnId
        : item.kind === 'expansion' && item.expansionId === scope.expansionId
    )
    if (card) setFitCardIds((prev) => new Set(prev).add(card.id))
  }, [])

  /**
   * Names the answer in `scope` on its own (#156, #157), when it has text and no title yet.
   * Each answer is asked once a session, so a failure is not retried on every zoom; the title
   * is kept only if the answer is still the same text.
   */
  const askTitle = useCallback(
    (scope: GuidanceScope): void => {
      const titleAnswer = host.titleAnswer
      if (!titleAnswer || asksElsewhere()) return
      if (guidancePendingRef.current.has(scopeKey(scope))) return
      const target = guidanceTarget(docRef.current.turns, scope)
      if (!target || target.source.trim() === '' || titleOf(docRef.current.turns, scope)) return
      const { source } = target
      const key = `${scope.turnId}:${scope.expansionId ?? ''}:${source.length}:${source.slice(0, 64)}`
      if (titleAskedRef.current.has(key)) return
      titleAskedRef.current.add(key)
      void titleAnswer(source).then(
        (answerTitle) => {
          if (!answerTitle || guidanceTarget(docRef.current.turns, scope)?.source !== source) return
          updateDoc((prev) => ({
            ...prev,
            turns: setGuidanceInTurns(prev.turns, scope, [], answerTitle)
          }))
          refitScope(scope)
          requestSave(false)
        },
        (err: unknown) => console.warn('Could not title the answer:', err)
      )
    },
    [asksElsewhere, host, refitScope, requestSave, updateDoc]
  )

  const titleCards = useCallback(
    (cardIds: readonly string[]): void => {
      const { cards } = docRef.current.layout
      for (const id of cardIds) {
        const card = cards.find((item) => item.id === id)
        if (card?.kind === 'message') askTitle({ turnId: card.turnId })
        else if (card?.kind === 'expansion') {
          askTitle({ turnId: card.turnId, expansionId: card.expansionId })
        }
      }
    },
    [askTitle]
  )

  /**
   * After an answer, the host's guidance pass marks a few of its passages and gives it a title
   * (T83). Both are kept only when that answer is still the same text, and never twice on one
   * answer. When it brings no title (marks switched off, #156, or a reply without one), the
   * answer is named on its own.
   */
  const askGuidance = useCallback(
    (scope: GuidanceScope): void => {
      const guidance = host.guidance
      if (!guidance || asksElsewhere()) return
      const target = guidanceTarget(docRef.current.turns, scope)
      if (!target || target.source.trim() === '') return
      const { source } = target
      const messages = guidanceMessages(scope, source)
      if (!messages) return
      const pending = scopeKey(scope)
      guidancePendingRef.current.add(pending)
      const notesId = generateRequestId()
      const canvasId = metaRef.current.id
      const onNotes = (label: string | null): void => {
        // A pass still running for a canvas left since must not show on this one's cards.
        const here = label !== null && metaRef.current.id === canvasId
        const of =
          scope.expansionId !== undefined
            ? { expansionId: scope.expansionId }
            : { turnId: scope.turnId }
        setNoteLabels((prev) =>
          here ? withActivityLabel(prev, notesId, label, of) : withoutActivityLabel(prev, notesId)
        )
      }
      void guidance(messages, onNotes).then(
        ({ title: answerTitle, proposals }) => {
          guidancePendingRef.current.delete(pending)
          const current = guidanceTarget(docRef.current.turns, scope)
          if (current?.source !== source) return
          if (!answerTitle) askTitle(scope)
          const titled = answerTitle && !titleOf(docRef.current.turns, scope)
          const marks = placeGuidanceMarks(
            source,
            current.expansions,
            proposals,
            guidanceMarkLimit(source, markDensityRef.current),
            guidanceAnchor(source)
          )
          if (marks.length === 0 && !answerTitle) return
          updateDoc((prev) => ({
            ...prev,
            turns: setGuidanceInTurns(prev.turns, scope, marks, answerTitle)
          }))
          // On a narrow card a title may take a second line of the bar.
          if (titled) refitScope(scope)
          requestSave(false)
        },
        (err: unknown) => {
          guidancePendingRef.current.delete(pending)
          console.warn('Could not mark guidance:', err)
          askTitle(scope)
        }
      )
    },
    [askTitle, asksElsewhere, guidanceMessages, host, refitScope, requestSave, updateDoc]
  )
  const askGuidanceRef = useRef(askGuidance)
  useEffect(() => {
    askGuidanceRef.current = askGuidance
  }, [askGuidance])

  /** Expand or Silence on a guidance mark; either is a signal for the curator. */
  const setGuidanceStatus = useCallback(
    (scope: GuidanceScope, start: number, status: GuidanceStatus): void => {
      // A Delta mark that named the user's belief tells that note how the push went.
      const feedback =
        status === 'open' ? null : beliefFeedbackFor(docRef.current.turns, scope, start, status)
      if (feedback && host.beliefFeedback) {
        void host
          .beliefFeedback(feedback)
          .catch((err: unknown) => console.warn('Could not update the belief note:', err))
      }
      updateDoc((prev) => ({
        ...prev,
        turns: setGuidanceStatusInTurns(prev.turns, scope, start, status)
      }))
      requestSave(true)
    },
    [host, requestSave, updateDoc]
  )

  /** A highlight is content for the curator; like an expansion it is not an undo step. */
  const toggleHighlight = useCallback(
    (turnId: number, range: ExpansionRange, parentExpansionId?: number): void => {
      updateDoc((prev) => ({
        ...prev,
        turns: toggleHighlightInTurns(prev.turns, turnId, range, parentExpansionId)
      }))
      requestSave(true)
    },
    [requestSave, updateDoc]
  )

  /** The user's note on a highlight (T122); like the highlight, content and not an undo step. */
  const setHighlightNote = useCallback(
    (
      turnId: number,
      offset: number,
      note: string | undefined,
      parentExpansionId?: number
    ): void => {
      let changed = false
      updateDoc((prev) => {
        const turns = setHighlightNoteInTurns(prev.turns, turnId, offset, note, parentExpansionId)
        if (turns === prev.turns) return prev
        changed = true
        return { ...prev, turns }
      })
      if (changed) requestSave(true)
    },
    [requestSave, updateDoc]
  )

  /** Swaps the title cut from the first question for a model-written one, unless renamed since. */
  const nameCanvas = useCallback(
    (question: string): void => {
      const fallback = buildConversationTitle(question)
      updateMeta({ title: fallback })
      if (!host.generateTitle || question.trim() === '') return
      const id = metaRef.current.id
      void host.generateTitle(question).then(
        (generated) => {
          if (!generated || metaRef.current.id !== id || metaRef.current.title !== fallback) return
          updateMeta({ title: generated })
          requestSave(false)
        },
        (err: unknown) => console.warn('Could not generate a canvas title:', err)
      )
    },
    [host, requestSave, updateMeta]
  )

  const ask = useCallback(
    (
      rect: CanvasRect,
      question: string,
      parentId: string | undefined,
      sources: readonly string[] = [],
      context: readonly CanvasContextLink[] = [],
      spawned: CanvasSpawnedForm = {},
      unfixed: CanvasAxes = BOTH_AXES,
      centred = false,
      answerLength?: AnswerLength,
      pictures?: ImageAttachment[]
    ): string => {
      const userTurnId = allocateTurnId()
      const turnId = allocateTurnId()
      const card: CanvasCard = {
        kind: 'message',
        id: crypto.randomUUID(),
        rect,
        userTurnId,
        turnId,
        ...(parentId !== undefined ? { parentId } : {}),
        ...(sources.length > 0 ? { sources: [...sources] } : {}),
        ...(spawned.spawned ? { spawned: true as const } : {}),
        ...(spawned.relation ? { relation: spawned.relation } : {}),
        ...(unfixed.w || unfixed.h ? { unfixed: { ...unfixed } } : {}),
        ...(centred && (unfixed.w || unfixed.h) ? { centred: true as const } : {}),
        ...(isFree ? { drawnHeight: rect.h } : {})
      }
      if (isUntitled(metaRef.current.title)) nameCanvas(question)
      updateDoc((prev) => ({
        turns: [
          ...prev.turns,
          {
            id: userTurnId,
            role: 'user',
            content: question,
            expansions: [],
            ...(answerLength ? { answerLength } : {}),
            ...(pictures?.length ? { attachments: pictures } : {})
          },
          { id: turnId, role: 'assistant', content: '', expansions: [] }
        ],
        layout: {
          ...prev.layout,
          cards: [...prev.layout.cards, card],
          links: [
            ...prev.layout.links,
            ...context.map((link): CanvasLink => ({
              ...link,
              id: crypto.randomUUID(),
              to: card.id
            }))
          ]
        }
      }))
      sendCard(card)
      requestSave(true)
      return card.id
    },
    [isFree, nameCanvas, requestSave, sendCard, updateDoc]
  )
  // The stream listener asks exploration cards; it reads `ask` through this.
  const askRef = useRef(ask)
  useEffect(() => {
    askRef.current = ask
  }, [ask])

  const addPage = useCallback(
    (rect: CanvasRect | undefined, page: CanvasPageInput): string => {
      const turnId = allocateTurnId()
      const card: CanvasCard = {
        kind: 'page',
        id: crypto.randomUUID(),
        rect: rect ?? { x: 0, y: 0, ...DEFAULT_PAGE_SIZE },
        turnId,
        title: page.title.slice(0, 300),
        url: page.url.slice(0, 2000)
      }
      if (isUntitled(metaRef.current.title)) {
        updateMeta({ title: buildConversationTitle(card.title || card.url || 'Web page') })
      }
      recorded('Add page', () => {
        updateDoc((prev) => ({
          turns: [
            ...prev.turns,
            {
              id: turnId,
              role: 'user',
              content: page.text.slice(0, PAGE_TEXT_LIMIT),
              expansions: []
            }
          ],
          layout: { ...prev.layout, cards: [...prev.layout.cards, card] }
        }))
      })
      requestSave(true)
      return card.id
    },
    [recorded, requestSave, updateDoc, updateMeta]
  )

  const stopCard = useCallback(
    (id: string): void => {
      const card = docRef.current.layout.cards.find((item) => item.id === id)
      if (!card) return
      // Stays in the book: main answers with the partial text, which settles it.
      for (const [requestId, request] of [...requestsRef.current]) {
        if (requestBelongsTo(request, card)) cancelStream(requestId)
      }
    },
    [cancelStream]
  )

  const removeCards = useCallback(
    (doomed: ReadonlySet<string>): void => {
      const { turns, layout } = docRef.current
      const doomedCards = layout.cards.filter((card) => doomed.has(card.id))
      const doomedTurns = new Set<number>()
      const doomedExpansions = new Set<number>()
      for (const card of doomedCards) {
        if (card.kind === 'note') continue
        if (card.kind === 'message') {
          doomedTurns.add(card.userTurnId)
          doomedTurns.add(card.turnId)
          continue
        }
        if (card.kind === 'page') {
          doomedTurns.add(card.turnId)
          continue
        }
        const location = findExpansionInTurns(turns, card.expansionId)
        if (location) {
          for (const nodeId of expansionSubtreeIds(location.node)) doomedExpansions.add(nodeId)
        }
      }
      cancelRequests((request) =>
        request.kind === 'send'
          ? doomedTurns.has(request.turnId)
          : doomedExpansions.has(request.expansionId)
      )
      updateDoc((prev) => {
        let nextTurns = prev.turns.filter((turn) => !doomedTurns.has(turn.id))
        for (const card of doomedCards) {
          if (card.kind === 'expansion') {
            nextTurns = removeExpansionInTurns(nextTurns, card.expansionId)
          }
        }
        return {
          turns: nextTurns,
          layout: {
            ...prev.layout,
            cards: prev.layout.cards.filter((card) => !doomed.has(card.id)),
            links: prev.layout.links.filter(
              (link) => !doomed.has(link.from) && !doomed.has(link.to)
            )
          }
        }
      })
    },
    [cancelRequests, updateDoc]
  )

  /**
   * Transform (T90): the host's model rewrites the passage, and the new text goes in only if the
   * answer is still the text it was asked on. Expansions inside the passage go with it, their
   * cards (and what continues them) too. One undo step; content for the curator, which reads
   * the instruction from the answer's `transforms`. The rewrite shows in place as it is written
   * (`rewriting`, T98), over the document and never in it, so an undo or a save meanwhile sees
   * the answer as it was.
   */
  const transform = useCallback<TransformHandler>(
    async (target, passage, instruction) => {
      const request = host.transform
      if (!request) return { ok: false, reason: 'Transform is not available here.' }
      const scope: GuidanceScope = {
        turnId: target.turnId,
        ...(target.parentExpansionId !== undefined ? { expansionId: target.parentExpansionId } : {})
      }
      const source = guidanceTarget(docRef.current.turns, scope)?.source
      const messages = source ? guidanceMessages(scope, source, false) : null
      if (!source || !messages)
        return { ok: false, reason: 'This answer cannot be transformed yet.' }
      const id = generateRequestId()
      // Asked on a board card, the model may add cards beside it, as its answer could (T121): the
      // card that shows the passage, which for an expansion's answer is the expansion.
      const card = docRef.current.layout.cards.find((item) =>
        scope.expansionId === undefined
          ? item.kind === 'message' && item.turnId === scope.turnId
          : item.kind === 'expansion' && item.expansionId === scope.expansionId
      )
      const canvasTools =
        host.canvasTools && card
          ? { explore: !(card.kind === 'message' && card.spawned) }
          : undefined
      const spawns: CanvasSpawn[] = []
      const onCard = (raw: unknown): void => {
        const spawn = soundSpawn(raw)
        if (spawn) spawns.push(spawn)
      }
      rewriteTargetsRef.current.set(id, target)
      setRewriting((prev) => [...prev, { id, target, passage, instruction, text: null }])
      const onText = (text: string): void => {
        setRewriting((prev) => prev.map((item) => (item.id === id ? { ...item, text } : item)))
        // Only to make room: shrinking with the first words would pull up the cards below, and
        // the finished rewrite is fitted anyway.
        if (text.length > passage.length) refitScope(scope)
      }
      let reply: TransformReply
      try {
        reply = await request(
          {
            ...transformRequest(messages, source, target, instruction),
            ...(canvasTools ? { canvas: canvasTools } : {})
          },
          onText,
          onCard
        )
      } catch (err) {
        reply = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      const now = rewriteTargetsRef.current.get(id) ?? target
      rewriteTargetsRef.current.delete(id)
      setRewriting((prev) => prev.filter((item) => item.id !== id))
      // The cards stand whatever became of the passage: the model was told they were added.
      if (card) addSpawnsRef.current(card.id, spawns)
      if (!reply.ok) {
        refitScope(scope)
        return { ok: false, reason: `Could not transform it: ${reply.error}` }
      }
      if (reply.text === passage) {
        refitScope(scope)
        return { ok: false, reason: transformUnchangedNotice(reply.done) }
      }
      const { text } = reply
      // Another passage of the answer may have been rewritten meanwhile; this one must not have.
      const applied = transformInTurns(docRef.current.turns, now, passage, text, instruction)
      if (!applied) {
        return { ok: false, reason: 'The passage changed while it was being transformed.' }
      }
      const gone = new Set(applied.record.removedNodes.flatMap((node) => expansionSubtreeIds(node)))
      const { cards } = docRef.current.layout
      const doomed = new Set<string>()
      for (const card of cards) {
        if (card.kind === 'expansion' && gone.has(card.expansionId)) {
          for (const id of cascadeCardIds(cards, card.id)) doomed.add(id)
        }
      }
      recorded('Transform', () => {
        cancelRequests((item) => item.kind !== 'send' && gone.has(item.expansionId))
        if (doomed.size > 0) removeCards(doomed)
        updateDoc((prev) => ({
          ...prev,
          turns: transformInTurns(prev.turns, now, passage, text, instruction)?.turns ?? prev.turns
        }))
      })
      for (const [other, at] of rewriteTargetsRef.current) {
        rewriteTargetsRef.current.set(other, targetAfter(at, applied.record))
      }
      setRewriting((prev) =>
        prev.map((item) => ({ ...item, target: targetAfter(item.target, applied.record) }))
      )
      refitScope(scope)
      requestSave(true)
      const notice = transformDoneNotice(reply.done)
      return notice ? { ok: true, notice } : { ok: true }
    },
    [
      cancelRequests,
      guidanceMessages,
      host,
      recorded,
      refitScope,
      removeCards,
      requestSave,
      updateDoc
    ]
  )

  const removeItems = useCallback(
    (ids: ReadonlySet<string>): void => {
      const { cards } = docRef.current.layout
      const doomed = new Set<string>()
      for (const card of cards) {
        if (ids.has(card.id)) {
          for (const id of cascadeCardIds(cards, card.id)) doomed.add(id)
        }
      }
      recorded('Delete', () => {
        if (doomed.size > 0) removeCards(doomed)
        updateDoc((prev) => ({
          ...prev,
          layout: {
            ...prev.layout,
            frames: prev.layout.frames.filter((frame) => !ids.has(frame.id)),
            links: prev.layout.links.filter((link) => !ids.has(link.id))
          }
        }))
      })
      requestSave(doomed.size > 0)
    },
    [recorded, removeCards, requestSave, updateDoc]
  )

  /**
   * A fresh answer sized by the card as it is now, for Retry and Regenerate alike.
   * What depends on the old answer goes first: expansions are anchored in its text
   * and continuations were written after it.
   */
  const regenerateCard = useCallback(
    (id: string): void => {
      const { turns, layout } = docRef.current
      const found = layout.cards.find((item) => item.id === id)
      if (!found || found.kind === 'note' || found.kind === 'page') return
      const dependents = cascadeCardIds(layout.cards, id)
      dependents.delete(id)
      // Kept from here on, or the marks for the new answer would be asked with another length.
      const card = isFree ? { ...found, drawnHeight: answerRoom(found).h } : found
      if (isFree) {
        updateDoc((prev) => ({
          ...prev,
          layout: {
            ...prev.layout,
            cards: prev.layout.cards.map((item) => (item.id === id ? card : item))
          }
        }))
      }

      if (card.kind === 'message') {
        removeCards(dependents)
        cancelRequests((request) => requestBelongsTo(request, card))
        updateDoc((prev) => ({
          ...prev,
          turns: prev.turns.map((turn) => {
            if (turn.id !== card.turnId) return turn
            return { id: turn.id, role: turn.role, content: '', expansions: [] }
          })
        }))
        sendCard(card)
      } else {
        const location = findExpansionInTurns(turns, card.expansionId)
        if (!location) return
        const target: ExpansionTarget = {
          start: location.node.start,
          end: location.node.end,
          ...(location.parent ? { parentExpansionId: location.parent.id } : {})
        }
        const elsewhere = asksElsewhere()
        const messages = elsewhere
          ? null
          : expansionMessages(
              location.turn,
              target,
              location.node.prompt,
              location.node.answerLength,
              wordsFor(card, location.node.prompt ?? '', location.node.attachments?.length),
              location.node.attachments
            )
        if (!elsewhere && !messages) return
        removeCards(dependents)
        cancelRequests((request) => requestBelongsTo(request, card))
        updateDoc((prev) => ({ ...prev, turns: restartExpansion(prev.turns, card.expansionId) }))
        startExpand(card.expansionId, messages, {
          kind: 'expand',
          cardId: card.id,
          turnId: location.turn.id,
          target,
          prompt: location.node.prompt
        })
      }
      requestSave(true)
    },
    [
      asksElsewhere,
      cancelRequests,
      expansionMessages,
      isFree,
      removeCards,
      requestSave,
      sendCard,
      startExpand,
      updateDoc,
      wordsFor
    ]
  )

  const editCard = useCallback(
    (id: string, question: string, pictures?: ImageAttachment[]): void => {
      const card = docRef.current.layout.cards.find((item) => item.id === id)
      if (!card || card.kind === 'note' || card.kind === 'page') return
      // Left out, the pictures sent with the question stay; an empty list takes them off.
      const sent = pictures && { attachments: pictures.length > 0 ? pictures : undefined }
      updateDoc((prev) => ({
        ...prev,
        turns:
          card.kind === 'expansion'
            ? updateExpansion(prev.turns, card.expansionId, { prompt: question, ...sent })
            : prev.turns.map((turn) =>
                turn.id === card.userTurnId ? { ...turn, content: question, ...sent } : turn
              ),
        layout: {
          ...prev.layout,
          cards: withQuestionRewritten(prev.layout.cards, prev.turns, id, question)
        }
      }))
      regenerateCard(id)
    },
    [regenerateCard, updateDoc]
  )

  /**
   * Asks a card's question again as a card of its own beside it (T131): a branch under the same
   * parent, or another expansion of the same passage, with the same width, length and context.
   * The card asked again keeps its answer and all that hangs from it. Null when it cannot.
   */
  const branchCard = useCallback(
    (id: string, question: string, pictures?: ImageAttachment[]): string | null => {
      const { turns, layout } = docRef.current
      const card = layout.cards.find((item) => item.id === id)
      if (!card || card.kind === 'note' || card.kind === 'page') return null
      const { x, y } = card.rect
      const { w } = openCardSize(card)
      if (card.kind === 'message') {
        const asked = turns.find((turn) => turn.id === card.userTurnId)
        return ask(
          { x, y, w, h: DEFAULT_MESSAGE_SIZE.h },
          question,
          card.parentId,
          card.sources,
          layout.links.flatMap((link) =>
            link.to === id && link.context !== undefined
              ? [{ ...withoutField(link, 'to'), context: link.context }]
              : []
          ),
          {},
          BOTH_AXES,
          false,
          asked?.answerLength,
          pictures ?? asked?.attachments
        )
      }
      const location = findExpansionInTurns(turns, card.expansionId)
      if (!location) return null
      const { node, parent, turn } = location
      const result = expand(
        turn.id,
        {
          start: node.start,
          end: node.end,
          ...(parent ? { parentExpansionId: parent.id } : {})
        },
        question,
        {
          hostId: card.hostId,
          rect: { x, y, w, h: DEFAULT_EXPANSION_SIZE.h },
          unfixed: BOTH_AXES,
          ...(card.side ? { side: card.side } : {})
        },
        node.answerLength,
        pictures ?? node.attachments
      )
      return result.ok ? (result.cardId ?? null) : null
    },
    [ask, expand]
  )

  /* ---- Layout ---- */

  const {
    setViewport,
    updateCards,
    raiseCards,
    moveItems: moveLayoutItems,
    addNote,
    moveBeside,
    updateNote,
    addFrame,
    renameFrame,
    addLink,
    labelLink,
    reverseLink,
    setLinkContext,
    setColor,
    setCollapsed,
    duplicate
  } = useCanvasLayout({ docRef, requestsRef, updateDoc, requestSave, recorded })

  /** A move the user made: whatever it moved is theirs now, and the settling tidy leaves it. */
  const moveItems = useCallback(
    (label: string, cards: CanvasCardUpdate[], frames?: CanvasFrameUpdate[]): void => {
      for (const card of cards) agentPlacedRef.current.delete(card.id)
      moveLayoutItems(label, cards, frames)
    },
    [moveLayoutItems]
  )

  /**
   * The free board only: tidies each settling answer once nothing in its family is still being answered, waiting
   * for an exploration, or waiting to fit its text: the answer stays put, and the cards the
   * agent placed under it that nobody moved are laid out around it, as one step to undo.
   */
  useEffect(() => {
    if (!isFree) return
    const { cards, frames, links } = docRef.current.layout
    for (const rootId of [...settlingRef.current]) {
      if (!cards.some((card) => card.id === rootId)) {
        settlingRef.current.delete(rootId)
        continue
      }
      const family = new Set([rootId])
      for (let grew = true; grew;) {
        grew = false
        for (const card of cards) {
          if (card.kind !== 'message' || family.has(card.id)) continue
          if (card.parentId === undefined || !family.has(card.parentId)) continue
          family.add(card.id)
          grew = true
        }
      }
      const turnIds = new Set(
        cards.flatMap((card) =>
          card.kind === 'message' && family.has(card.id) ? [card.turnId] : []
        )
      )
      const busy =
        [...requestsRef.current.values()].some(
          (request) => request.kind === 'send' && turnIds.has(request.turnId)
        ) ||
        [...turnIds].some((turnId) => pendingExploresRef.current.has(turnId)) ||
        [...family].some((id) => fitCardIds.has(id))
      if (busy) continue
      settlingRef.current.delete(rootId)
      const result = settleSpawns({ cards, frames, links }, rootId, agentPlacedRef.current)
      if (result.ok) {
        moveLayoutItems('Arrange answer', result.cards, result.frames)
        requestSave(false)
      }
    }
  }, [isFree, settleTick, fitCardIds, moveLayoutItems, requestSave])

  const requestFit = useCallback((id: string): void => {
    setFitCardIds((prev) => new Set(prev).add(id))
  }, [])

  /** Sizes a finished answer's card to show it whole; its size is fixed from then on. */
  const fitCard = useCallback(
    (id: string, measure: ((width: number) => number | null) | null): void => {
      setFitCardIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      const card = docRef.current.layout.cards.find((item) => item.id === id)
      if (measure === null || !card || card.kind === 'note') return
      if (card.collapsedFrom !== undefined) {
        if (isFree) return
        const cards = fitCollapsedCard(docRef.current.layout.cards, id, measure)
        if (cards === docRef.current.layout.cards) return
        updateDoc((prev) => ({ ...prev, layout: { ...prev.layout, cards } }))
        return
      }
      const updates = fitCardToAnswer(docRef.current.layout.cards, id, measure)
      if (updates.length > 0) updateCards(updates)
      updateDoc((prev) => ({
        ...prev,
        layout: {
          ...prev.layout,
          cards: prev.layout.cards.map((card) => (card.id === id ? withSizeFixed(card) : card))
        }
      }))
    },
    [isFree, updateCards, updateDoc]
  )

  const exportCanvas = useCallback(async (): Promise<ExportResult> => {
    // The host reads the stored record, so the newest state has to be there first.
    await flushSave()
    return host.exportConversation(metaRef.current.id)
  }, [flushSave, host])

  const rename = useCallback(
    (title: string): void => {
      const next = title.trim().slice(0, CONVERSATION_TITLE_MAX_LENGTH)
      if (next === '' || next === metaRef.current.title) return
      updateMeta({ title: next })
      requestSave(false)
    },
    [requestSave, updateMeta]
  )

  /* ---- Opening canvases ---- */

  const replaceDoc = useCallback(
    (nextDoc: CanvasDoc, nextMeta: CanvasMeta): void => {
      if (saveTimerRef.current !== null) void flushSave()
      cancelRequests(() => true)
      setFitCardIds(new Set())
      agentPlacedRef.current.clear()
      settlingRef.current.clear()
      setNoteLabels(NO_ACTIVITY_LABELS)
      setRewriting([])
      rewriteTargetsRef.current.clear()
      undoStackRef.current = []
      redoStackRef.current = []
      syncHistory()
      metaRef.current = nextMeta
      setMeta(nextMeta)
      docRef.current = nextDoc
      setDoc(nextDoc)
      expansionCounterRef.current = maxExpansionId(nextDoc.turns) + 1
    },
    [cancelRequests, flushSave, syncHistory]
  )

  const newCanvas = useCallback((): void => {
    // Counts as loaded: the newest canvas must not be opened over it.
    loadStartedRef.current = true
    replaceDoc(emptyDoc(board), newMeta(noun))
    setLoaded(true)
    void refreshSessions()
  }, [board, noun, refreshSessions, replaceDoc])

  const moveToOtherBoard = useCallback(async (): Promise<string | null> => {
    // A passage being rewritten would find its answer gone, so it is waited for as an answer is.
    if (requestsRef.current.size > 0 || rewriteTargetsRef.current.size > 0) return null
    const { id } = metaRef.current
    updateDoc((prev) => ({
      ...prev,
      layout: isFree ? toLinearBoard(prev.layout) : toFreeBoard(prev.layout)
    }))
    const saved = flushSave()
    // Left at once, so this board cannot write it again while the other one holds it.
    newCanvas()
    await saved
    return id
  }, [flushSave, isFree, newCanvas, updateDoc])

  const beginAt = useCallback((next: CanvasOpening): void => setOpening(next), [])
  const clearOpening = useCallback((): void => setOpening(null), [])

  const setWebChat = useCallback(
    (change: (prev: CanvasWebChat | undefined) => CanvasWebChat | undefined): void => {
      updateDoc((prev) => {
        const webChat = change(prev.layout.webChat)
        const rest = withoutField(prev.layout, 'webChat')
        return { ...prev, layout: webChat ? { ...rest, webChat } : rest }
      })
      requestSave(false)
    },
    [requestSave, updateDoc]
  )

  const addImported = useCallback(
    (build: (current: CanvasDocView) => CanvasImport): CanvasImport => {
      const imported = build(docRef.current)
      const { turns, cards, webChat } = imported
      const firstQuestion = turns.find((turn) => turn.role === 'user')
      if (isUntitled(metaRef.current.title) && firstQuestion) {
        updateMeta({ title: buildConversationTitle(firstQuestion.content) })
      }
      updateDoc((prev) => ({
        turns: [...prev.turns, ...turns],
        layout: {
          ...prev.layout,
          cards: [...prev.layout.cards, ...cards],
          ...(webChat ? { webChat } : {})
        }
      }))
      if (cards.length > 0) {
        setFitCardIds((prev) => {
          const next = new Set(prev)
          for (const card of cards) next.add(card.id)
          return next
        })
      }
      requestSave(cards.length > 0)
      return imported
    },
    [requestSave, updateDoc, updateMeta]
  )

  const startFromPage = useCallback(
    (page: CanvasPageInput): void => {
      // Counts as loaded: the newest canvas must not be opened over it.
      loadStartedRef.current = true
      replaceDoc(emptyDoc(board), newMeta(noun))
      setStartedPageId(addPage(undefined, page))
      setLoaded(true)
      void refreshSessions()
    },
    [addPage, board, noun, refreshSessions, replaceDoc]
  )

  const clearStartedPage = useCallback((): void => setStartedPageId(null), [])

  const openCanvas = useCallback(
    (id: string): Promise<boolean> => {
      // Opened from another view's history: the first visit must not pick the newest instead.
      if (!loadStartedRef.current) {
        loadStartedRef.current = true
        void refreshSessions()
      }
      return host.loadConversation(id).then((record) => {
        const layout =
          record?.source === 'canvas' ? (record.canvas as CanvasLayout | undefined) : undefined
        if (record?.source !== 'canvas' || layout?.board !== board) {
          void refreshSessions()
          setLoaded(true)
          return false
        }
        const turns = finalizeTurns(record.state.turns)
        replaceDoc(
          { turns, layout: normalizeCanvasLayout(record.canvas, turns) },
          {
            id: record.id,
            title: record.title,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
            kbFed: record.kbFed,
            persisted: true,
            materials: soundMaterials(record.materials)
          }
        )
        setLoaded(true)
        return true
      })
    },
    [board, host, refreshSessions, replaceDoc]
  )

  const deleteCanvas = useCallback((): void => {
    const { id, persisted } = metaRef.current
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
    replaceDoc(emptyDoc(board), newMeta(noun))
    if (persisted) void host.deleteConversation(id).then(refreshSessions)
  }, [board, host, noun, refreshSessions, replaceDoc])

  const ensureLoaded = useCallback((): void => {
    if (loadStartedRef.current) return
    loadStartedRef.current = true
    void host
      .listConversations()
      .then((list) => {
        setSessions(list)
        const newest = startFresh
          ? undefined
          : list.find((item) => item.source === 'canvas' && item.board === board)
        if (newest) void openCanvas(newest.id)
        else setLoaded(true)
      })
      .catch((err: unknown) => {
        console.warn('Failed to load canvases:', err)
        setLoaded(true)
      })
  }, [board, host, openCanvas, startFresh])

  /* ---- Streaming ---- */

  useEffect(() => {
    askerRef.current = asker ?? null
  }, [asker])

  useEffect(() => {
    const settle = (requestId: string): void => {
      requestsRef.current.delete(requestId)
      askerStopsRef.current.delete(requestId)
      syncStreaming()
      requestSave(true)
    }
    const fitAnswered = (matches: (card: CanvasCard) => boolean): void => {
      const card = docRef.current.layout.cards.find(matches)
      if (card) requestFit(card.id)
    }
    const answeringCard = (turnId: number): CanvasCard | undefined =>
      docRef.current.layout.cards.find((card) => card.kind === 'message' && card.turnId === turnId)
    /** A visual card holds what the model wrote, so it stands finished the moment it arrives. */
    const addVisual = (
      parent: CanvasCard,
      spawn: Extract<CanvasSpawn, { kind: 'visual' }>
    ): void => {
      const rect = spawnRect(
        docRef.current.layout.cards,
        parent.id,
        'visual',
        'visual',
        spawn.width && VISUAL_WIDTHS[spawn.width]
      )
      if (!rect) return
      const userTurnId = allocateTurnId()
      const turnId = allocateTurnId()
      const card: CanvasCard = {
        kind: 'message',
        id: crypto.randomUUID(),
        rect,
        userTurnId,
        turnId,
        parentId: parent.id,
        spawned: true,
        // Laid out as an expansion of its parent, shown whole beside it (#170): on the left, whatever
        // its width, as expansions mostly stand on the right.
        visual: true,
        ...(board === 'free' ? {} : { side: 'left' as const }),
        ...(spawn.relation ? { relation: spawn.relation } : {}),
        unfixed: { ...BOTH_AXES }
      }
      agentPlacedRef.current.add(card.id)
      updateDoc((prev) => ({
        turns: [
          ...prev.turns,
          { id: userTurnId, role: 'user', content: spawn.title, expansions: [] },
          { id: turnId, role: 'assistant', content: spawn.content, expansions: [] }
        ],
        layout: { ...prev.layout, cards: [...prev.layout.cards, card] }
      }))
      requestFit(card.id)
      requestSave(true)
    }
    /** Once the answer is whole, each exploration it asked for gets its card and its question. */
    const growExplores = (turnId: number): void => {
      const explores = pendingExploresRef.current.get(turnId) ?? []
      pendingExploresRef.current.delete(turnId)
      const parent = answeringCard(turnId)
      if (parent) placeExplores(parent, explores)
    }
    const placeExplores = (
      parent: CanvasCard,
      explores: Extract<CanvasSpawn, { kind: 'explore' }>[]
    ): void => {
      for (const spawn of explores) {
        const rect = spawnRect(
          docRef.current.layout.cards,
          parent.id,
          'explore',
          spawnRole(spawn),
          spawn.length && cardWidthForAnswerLength(spawn.length)
        )
        if (!rect) return
        // The length the model chose is asked of the card's answer, as a user's pick is (T123).
        const id = askRef.current(
          rect,
          spawn.question,
          parent.id,
          [],
          [],
          { spawned: true, ...(spawn.relation ? { relation: spawn.relation } : {}) },
          BOTH_AXES,
          false,
          spawn.length
        )
        agentPlacedRef.current.add(id)
      }
    }
    /** The answer's family is tidied when it settles; a spawned card's family is its parent's. */
    const settleFamilyOf = (turnId: number): void => {
      const cards = docRef.current.layout.cards
      let card = answeringCard(turnId)
      while (card?.kind === 'message' && card.spawned && card.parentId !== undefined) {
        const parentId: string = card.parentId
        card = cards.find((other) => other.id === parentId)
      }
      if (!card) return
      settlingRef.current.add(card.id)
      setSettleTick((tick) => tick + 1)
    }
    // A transform's cards (T121): its answer is whole, so explorations get their cards at once.
    addSpawnsRef.current = (cardId, spawns) => {
      const parent = docRef.current.layout.cards.find((card) => card.id === cardId)
      if (!parent || spawns.length === 0) return
      const explores: Extract<CanvasSpawn, { kind: 'explore' }>[] = []
      for (const spawn of spawns) {
        if (spawn.kind === 'visual') addVisual(parent, spawn)
        else explores.push(spawn)
      }
      placeExplores(parent, explores)
      if (parent.kind === 'message') settleFamilyOf(parent.turnId)
    }
    const editTurn = (turnId: number, change: (turn: Turn) => Turn): void => {
      updateDoc((prev) => ({
        ...prev,
        turns: prev.turns.map((turn) => (turn.id === turnId ? change(turn) : turn))
      }))
    }

    // Text means the model is answering again, so whatever it was doing is over.
    const clearActivity = (requestId: string): void =>
      setActivityLabels((prev) => withoutActivityLabel(prev, requestId))

    const listener: StreamListener = {
      activity: ({ requestId, label }) => {
        const request = requestsRef.current.get(requestId)
        if (!request) return
        const target =
          request.kind === 'send'
            ? { turnId: request.turnId }
            : { expansionId: request.expansionId }
        setActivityLabels((prev) => withActivityLabel(prev, requestId, label, target))
      },
      chunk: ({ requestId, delta }) => {
        const request = requestsRef.current.get(requestId)
        if (request?.kind !== 'send') return
        clearActivity(requestId)
        editTurn(request.turnId, (turn) => ({ ...turn, content: turn.content + delta }))
        // The height follows the answer as it streams (T85), once per batch of chunks.
        fitAnswered((card) => card.kind === 'message' && card.turnId === request.turnId)
      },
      response: ({ requestId, text, cancelled }) => {
        const request = requestsRef.current.get(requestId)
        if (request?.kind !== 'send') return
        editTurn(request.turnId, (turn) => ({ ...turn, content: text }))
        settle(requestId)
        // A stopped answer is not what the rectangle was for, so it keeps its size.
        if (!cancelled && text.trim() !== '') {
          fitAnswered((card) => card.kind === 'message' && card.turnId === request.turnId)
          growExplores(request.turnId)
          askGuidanceRef.current({ turnId: request.turnId })
        } else {
          pendingExploresRef.current.delete(request.turnId)
        }
        settleFamilyOf(request.turnId)
      },
      error: ({ requestId, error }) => {
        const request = requestsRef.current.get(requestId)
        if (request?.kind !== 'send') return
        editTurn(request.turnId, (turn) => ({ ...turn, content: error, error: true }))
        pendingExploresRef.current.delete(request.turnId)
        settle(requestId)
        settleFamilyOf(request.turnId)
      },
      card: ({ requestId, card: raw }) => {
        const request = requestsRef.current.get(requestId)
        const spawn = soundSpawn(raw)
        if (!request || !spawn) return
        const parent =
          request.kind === 'send'
            ? answeringCard(request.turnId)
            : docRef.current.layout.cards.find(
                (card) => card.kind === 'expansion' && card.expansionId === request.expansionId
              )
        if (!parent) return
        if (spawn.kind === 'visual') {
          addVisual(parent, spawn)
          return
        }
        if (request.kind !== 'send') return
        const held = pendingExploresRef.current.get(request.turnId) ?? []
        pendingExploresRef.current.set(request.turnId, [...held, spawn])
      },
      expandChunk: (data) => {
        const request = requestsRef.current.get(data.requestId)
        if (request?.kind !== 'expand') return
        const { delta, text, done, error, cancelled } = data
        clearActivity(data.requestId)
        updateDoc((prev) => ({
          ...prev,
          turns: applyExpansionChunk(prev.turns, request.expansionId, {
            ...(delta !== undefined ? { delta } : {}),
            ...(text !== undefined ? { text } : {}),
            ...(done !== undefined ? { done } : {}),
            ...(error !== undefined ? { error } : {})
          })
        }))
        if (error !== undefined || done) settle(data.requestId)
        if (delta !== undefined && !done && error === undefined) {
          fitAnswered(
            (card) => card.kind === 'expansion' && card.expansionId === request.expansionId
          )
        }
        if (done && error === undefined && !cancelled) {
          fitAnswered(
            (card) => card.kind === 'expansion' && card.expansionId === request.expansionId
          )
          const location = findExpansionInTurns(docRef.current.turns, request.expansionId)
          if (location) {
            askGuidanceRef.current({ turnId: location.turn.id, expansionId: request.expansionId })
          }
        }
      }
    }
    listenerRef.current = listener
    const unsubscribe = host.subscribe(listener)
    return () => {
      unsubscribe()
      listenerRef.current = null
    }
  }, [board, host, requestFit, requestSave, syncStreaming, updateDoc])

  return {
    noun,
    loaded,
    sessions,
    canvasId: meta.id,
    title: meta.title,
    turns: doc.turns,
    cards: doc.layout.cards,
    frames: doc.layout.frames,
    links: doc.layout.links,
    stack: doc.layout.stack,
    viewport: doc.layout.viewport,
    undoLabel: historyLabels.undo,
    redoLabel: historyLabels.redo,
    streamingTurnIds,
    toolActivity,
    rewriting,
    fitCardIds,
    startedPageId,
    opening,
    webChat: doc.layout.webChat,
    materials: meta.materials,
    addMaterials,
    removeMaterial,
    ensureLoaded,
    refreshSessions,
    newCanvas,
    moveToOtherBoard,
    startFromPage,
    clearStartedPage,
    beginAt,
    clearOpening,
    setWebChat,
    addImported,
    openCanvas,
    flushSave,
    deleteCanvas,
    rename,
    setViewport,
    moveItems,
    raiseCards,
    undo,
    redo,
    addNote,
    moveBeside,
    updateNote,
    addFrame,
    renameFrame,
    addLink,
    toggleHighlight,
    setHighlightNote,
    transform,
    setGuidanceStatus,
    titleCards,
    labelLink,
    reverseLink,
    setLinkContext,
    setColor,
    setCollapsed,
    duplicate,
    requestFit,
    fitCard,
    exportCanvas,
    ask,
    addPage,
    expand,
    stopCard,
    regenerateCard,
    editCard,
    branchCard,
    picturesRefused,
    removeItems
  }
}
