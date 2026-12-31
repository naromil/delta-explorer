import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  CanvasCard,
  CanvasLinkContext,
  CanvasPoint,
  CanvasRect,
  CanvasSide,
  CanvasViewport,
  SnapResult
} from '@delta/core/canvas'
import {
  CLICK_DRAG_LIMIT,
  DEFAULT_EXPANSION_SIZE,
  BOTH_AXES,
  FREE_MESSAGE_SIZE,
  DEFAULT_NOTE_SIZE,
  FAR_ZOOM,
  MIN_EXPANSION_SIZE,
  MIN_FRAME_SIZE,
  MIN_MESSAGE_SIZE,
  MIN_NOTE_SIZE,
  adjacentSlot,
  cardRects,
  cardStackRanks,
  cascadeCardIds,
  containsPoint,
  continuationCandidates,
  continueHandleBlocked,
  fitViewport,
  fitsOnScreen,
  gridSpacing,
  nearestCardInDirection,
  clickRectAt,
  draftGrowth,
  minCardSize,
  successorSize,
  rectAgainst,
  rectCenteredAt,
  rectFromCorner,
  rectClearOf,
  rectFromPoints,
  rectsOverlap,
  resizeCard,
  resizeFollowerIds,
  resizeDraftRect,
  resizeCorner,
  resizeKeyStep,
  resolveMove,
  sessionCardIds,
  turnsThroughCard,
  screenToWorld,
  snapEdges,
  snapMove,
  unionRect,
  visibleWorldRect,
  zoomAt,
  QUOTE_TEXT_LIMIT
} from '@delta/core/canvas'
import type { CanvasArrangeResult } from '@delta/core/canvas-arrange'
import {
  alignSelection,
  distributeSelection,
  selectionBlockCount
} from '@delta/core/canvas-arrange'
import { tidySelection } from '@delta/core/canvas-tidy'
import { canvasOutline } from '@delta/core/canvas-outline'
import {
  boundsOf,
  cardAtPoint,
  cardsInsideFrame,
  marqueeHits,
  movingBounds,
  movingForSelection,
  selectedCards,
  selectionMarkdown,
  sessionAncestorIds,
  sharedColor
} from '@delta/core/canvas-selection'
import type { CanvasContextLink } from '@delta/core/canvas-context'
import { contextExcerpts, sessionContextLinks } from '@delta/core/canvas-context'
import { guidanceCardRect } from '@delta/core/canvas-spawn'
import { estimateTokens } from '@delta/core/context-budget'
import type { GuidanceMark } from '@delta/core/rich-text'
import { findExpansionInTurns, flattenMarkdown } from '@delta/core/rich-text'
import ContextMenu from '../../conversation/ContextMenu'
import type { ContextMenuItem, ContextMenuState } from '../../conversation/ContextMenu'
import ExpandPrompt from '../../conversation/ExpandPrompt'
import ExpandSelectionBar from '../../conversation/ExpandSelectionBar'
import { ToolActivityContext } from '../../lib/tool-activity'
import { useExpansionContextMenu } from '../../conversation/useExpansionContextMenu'
import type { ExpandRequest, SelectedPassage } from '../../conversation/useExpansionContextMenu'
import { isEditableTarget } from '../../lib/editable'
import { guidanceTarget } from '../../lib/guidance'
import type { GuidanceAction } from '../../conversation/useGuidanceHover'
import type { ConversationMeta, Turn } from '@delta/core/conversation'
import type { ViewportMotion } from '../../lib/viewport-motion'
import { createViewportMotion } from '../../lib/viewport-motion'
import CanvasCardView from './CanvasCardView'
import { CanvasTitleBar } from '../CanvasChrome'
import type { CanvasViewProps } from '../CanvasView'
import { CanvasEmpty, CanvasHint, CanvasZoomBar } from './CanvasChrome'
import type { CanvasExportState } from '../CanvasChrome'
import type { CanvasCardActions } from './CanvasCardView'
import type { CanvasDraftContext } from '../CanvasDraft'
import CanvasDraft from '../CanvasDraft'
import { useKeepComposer, type KeptComposer } from '../kept-drafts'
import { useKept } from '../../lib/kept'
import CanvasFrameView from './CanvasFrames'
import CanvasLinks from './CanvasLinks'
import type { CanvasMinimapHandle } from './CanvasMinimap'
import CanvasMinimap from './CanvasMinimap'
import CanvasNoteView, { CanvasNoteDraft } from './CanvasNoteView'
import CanvasOutline from '../CanvasOutline'
import CanvasSelectionBar from './CanvasSelectionBar'
import CanvasShortcuts from './CanvasShortcuts'
import ConfirmDialog from '../../conversation/ConfirmDialog'
import type { ConfirmRequest } from '../../conversation/ConfirmDialog'
import type { CanvasTool } from './CanvasToolRail'
import CanvasToolRail from './CanvasToolRail'
import {
  cascadeConfirmation,
  deletedNotice,
  dependentsPhrase,
  cardHeightAt,
  releaseFocus
} from '../board-helpers'
import { cornerName, readMinimapPreference, saveMinimapPreference } from './board-helpers'
import { cardContent } from '../card-content'
import { cardsToTitle, farFade, paintFarFade } from './far-face'
import { createRightDrag } from './right-drag'
import { historyMenuItems, linkMenuItems } from '../canvas-menus'
import { cardMenuItems, frameMenuItems, planeMenuItems } from './canvas-menus'
import { useFocusOnPlane, useWheelOnPlane } from './useBoardSurface'
import { useBoardNavigation } from './useBoardNavigation'
import { useBoardNotice } from '../useBoardNotice'
import { useCanvasKeyboard } from './useCanvasKeyboard'
import { useEdgePan } from './useEdgePan'
import { useUiHost } from '../../host'
import { useBoardPreferences } from '../../lib/board-preferences'
import { startingAnswerLength } from '@delta/core/board-preferences'
import { answerRoom, besidePictures, estimateWords } from '@delta/core/card-words'
import { cardText } from '../../lib/card-text'
import { useMaterialsDrop } from '../../lib/materials-drop'
import type { DropPoint } from '../../lib/materials-drop'
import type { BoardFiles } from '../../lib/draft-pictures'
import { useDraftPictures } from '../../lib/draft-pictures'
import MaterialChips from '../../conversation/MaterialChips'
import type { MaterialRef } from '@delta/core/materials'
import { dropQuestion } from '@delta/core/materials'

import type { CanvasNotice, Draft, DrawKind, DrawOutcome, Gesture, Placing } from './board-model'
import {
  ALREADY_TIDY,
  ARROW_SIDES,
  CONNECT_ANOTHER,
  DEFAULT_FRAME_SIZE,
  DOUBLE_PRESS_MS,
  draftLinkKey,
  DRAG_START_PX,
  EXPORT_SAVED_MS,
  MINIMAP_DRAG_PACE,
  EXTEND_HINT,
  FAILED_PARENT,
  FRAME_PADDING,
  LINK_IN_HISTORY,
  NARROW_VIEW_PX,
  NEW_SESSION_GAP,
  NO_CARD_TO_CONNECT,
  NO_CONTINUE_FAILED,
  NUDGE,
  NUDGE_LARGE,
  OUTLINE_WIDTH,
  PASSAGE_ANOTHER,
  PASSAGE_NO_TARGET,
  PASSAGE_SOURCE_GONE,
  REFUSE_ARRANGE,
  REFUSE_TOO_SMALL,
  SIZE_HINT,
  SNAP_SCREEN_PX,
  TOOL_HINTS,
  VIEWPORT_TRANSITION_MS,
  WAITING_CONTEXT,
  WAITING_PARENT,
  withDraftRect
} from './board-model'

/** A right click, or the Menu key's stand-in for one: where the menu opens and what was under it. */
interface MenuEvent {
  clientX: number
  clientY: number
  target?: EventTarget | null
  preventDefault?: () => void
  stopPropagation?: () => void
}

/** How far inside a card, frame or connection the Menu key opens its menu, in screen pixels. */
const MENU_KEY_INSET = 12

/**
 * The free board (T100): the canvas of v0.10.1, where cards are drawn, moved, sized and framed by
 * hand. `CanvasView` is the linear one; both show the same cards, answers and history.
 */
function FreeBoard({
  canvas,
  onOpenSearch,
  toolbarExtras,
  historyExtras,
  onEscapeIdle,
  offerOtherBoard = false,
  focusExpansion
}: CanvasViewProps): React.JSX.Element {
  const host = useUiHost()
  const preferences = useBoardPreferences()
  const { cards, frames, links, stack, viewport, turns, setViewport, moveItems, raiseCards } =
    canvas
  const surfaceRef = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<CanvasTool>(cards.length === 0 ? 'answer' : 'select')
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const keptComposer = useKept<KeptComposer<Draft>>(`composer:${canvas.canvasId}`)
  const restoredTyped = keptComposer.restored?.typed
  const [draft, setDraft] = useState<Draft | null>(keptComposer.restored?.draft ?? null)
  const { onTyped, hasText: hasDraftText } = useKeepComposer(draft, keptComposer)
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  const [placing, setPlacing] = useState<Placing | null>(null)
  /** A passage chosen with Link…, waiting for a click on the card that receives it. */
  const [linkingPassage, setLinkingPassage] = useState<{ from: string; quote: string } | null>(null)
  const { notice, showNotice, clearNotice } = useBoardNotice()
  /*
   * Files and folders dragged in from the desktop belong to this canvas, and a card at the drop
   * point starts reading them at once, with no step after the drop (T77, #144-#146), unless a
   * question is being written: they go with that one.
   */
  const materialsDroppedRef = useRef<
    (items: MaterialRef[], point: DropPoint, joining: boolean) => void
  >(() => {})
  const onMaterialsDropped = useCallback(
    (items: MaterialRef[], point: DropPoint, joining: boolean): void =>
      materialsDroppedRef.current(items, point, joining),
    []
  )
  /* Pictures go with the question being written, or start one there (T147). */
  const draftPictures = useDraftPictures()
  const picturesDroppedRef = useRef<(files: File[], point: DropPoint) => void>(() => {})
  const onPicturesDropped = useCallback(
    (files: File[], point: DropPoint): void => picturesDroppedRef.current(files, point),
    []
  )
  const materialsDrop = useMaterialsDrop(onMaterialsDropped, showNotice, onPicturesDropped)
  const { onFiles } = materialsDrop
  const boardFiles = useMemo(
    (): BoardFiles => ({
      pictures: draftPictures,
      ...(host.dropMaterials ? { take: (files, point) => onFiles(files, point, true) } : {})
    }),
    [draftPictures, host, onFiles]
  )
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [noteDraft, setNoteDraft] = useState<{ key: number; rect: CanvasRect } | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingFrameId, setEditingFrameId] = useState<string | null>(null)
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlineFocus, setOutlineFocus] = useState(0)
  const [searchMatches, setSearchMatches] = useState<ReadonlySet<string> | null>(null)
  const [minimapOpen, setMinimapOpen] = useState(readMinimapPreference)
  const [hoverCardId, setHoverCardId] = useState<string | null>(null)
  const outlineOpenRef = useRef(outlineOpen)
  useEffect(() => {
    outlineOpenRef.current = outlineOpen
  }, [outlineOpen])
  const [animating, setAnimating] = useState(false)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [listMenu, setListMenu] = useState<ContextMenuState | null>(null)
  const [exportState, setExportState] = useState<CanvasExportState>('idle')
  const [helpOpen, setHelpOpen] = useState(false)
  /** The one confirmation on screen, answered by `finishConfirm`. */
  const [confirming, setConfirming] = useState<ConfirmRequest | null>(null)
  const confirmingRef = useRef<ConfirmRequest | null>(null)
  const [surfaceBox, setSurfaceBox] = useState({ width: 0, height: 0 })
  const draftKeyRef = useRef(restoredTyped?.key ?? 0)
  /** The card Enter replies to when no card has focus: the last one touched or asked. */
  const currentIdRef = useRef<string | null>(null)
  /* The Menu key's handler is made after the keyboard hook, so the hook reaches it through here. */
  const menuFromKeysRef = useRef<() => void>(() => {})
  /**
   * Like a chat pinned to its bottom: while true, the viewport keeps the waiting
   * draft and the answer it follows on screen. Moving the view by hand lets go.
   */
  const followRef = useRef(true)
  const animationTimerRef = useRef<number | null>(null)
  const exportTimerRef = useRef<number | null>(null)

  const worldRef = useRef<HTMLDivElement>(null)
  const zoomValueRef = useRef<HTMLSpanElement>(null)
  const minimapRef = useRef<CanvasMinimapHandle>(null)
  /** Where the pointer last was on the surface: for edge panning and pasting. */
  const lastPointerRef = useRef<{ clientX: number; clientY: number } | null>(null)
  /** Where the gesture under way began: a press that has not moved does not edge-pan. */
  const pressRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const lastPressRef = useRef<{ key: string; at: number } | null>(null)
  const doublePressedRef = useRef(false)
  const lastCopyRef = useRef<{ text: string; ids: ReadonlySet<string> } | null>(null)
  const zoomToItemRef = useRef<(id: string) => void>(() => undefined)
  const motionRef = useRef<ViewportMotion | null>(null)

  const viewportRef = useRef(viewport)
  /** The fade last painted, so a frame that does not change it restyles no card. */
  const farFadeRef = useRef(-1)
  const paintViewport = useCallback((next: CanvasViewport): void => {
    viewportRef.current = next
    const { x, y, zoom } = next
    const grid = gridSpacing(zoom)
    if (worldRef.current) {
      worldRef.current.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`
    }
    if (surfaceRef.current) {
      surfaceRef.current.style.backgroundSize = `${grid}px ${grid}px`
      surfaceRef.current.style.backgroundPosition = `${x}px ${y}px`
      // Frame by frame, unlike `data-far`: zooming out, the answers fade into their faces.
      const fade = farFade(zoom)
      if (fade !== farFadeRef.current) {
        farFadeRef.current = fade
        paintFarFade(surfaceRef.current, fade)
      }
    }
    if (zoomValueRef.current) zoomValueRef.current.textContent = `${Math.round(zoom * 100)}%`
    minimapRef.current?.paint(next)
  }, [])

  // The plane's position is never a React style prop: frames in motion are written
  // directly, and React's diff would skip a viewport equal to the one it last rendered.
  useLayoutEffect(() => {
    paintViewport(viewport)
    // Inherited by every card, so it is restyled only at rest, never frame by frame.
    worldRef.current?.style.setProperty('--canvas-zoom', String(viewport.zoom))
    surfaceRef.current?.toggleAttribute('data-far', viewport.zoom < FAR_ZOOM)
  }, [paintViewport, viewport])

  /*
   * Zoomed out far enough that faces show, the finished cards on screen that have no title
   * yet (answered before titles, or while the pass failed) are named once (#157), so the
   * cost comes only for cards the user looks at this way.
   */
  const titleCards = canvas.titleCards
  useEffect(() => {
    const ids = cardsToTitle(cards, viewport, surfaceBox, (card) => cardContent(card, canvas))
    if (ids.length > 0) titleCards(ids)
  }, [canvas, cards, titleCards, surfaceBox, viewport])

  useEffect(() => {
    const motion = createViewportMotion({
      read: () => viewportRef.current,
      paint: paintViewport,
      commit: setViewport,
      setMoving: (moving) => surfaceRef.current?.toggleAttribute('data-moving', moving)
    })
    motionRef.current = motion
    return () => motion.cancel()
  }, [paintViewport, setViewport])

  // Callbacks read the turns through this, so card actions stay stable while text streams.
  const canvasRef = useRef(canvas)
  useEffect(() => {
    canvasRef.current = canvas
  }, [canvas])

  const unfollow = useCallback((): void => {
    followRef.current = false
  }, [])

  useEffect(() => {
    return () => {
      for (const timer of [animationTimerRef, exportTimerRef]) {
        if (timer.current !== null) window.clearTimeout(timer.current)
      }
    }
  }, [])

  const surfaceSize = useCallback((): { width: number; height: number } => {
    const box = surfaceRef.current?.getBoundingClientRect()
    return { width: box?.width ?? 0, height: box?.height ?? 0 }
  }, [])

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const observer = new ResizeObserver(() => {
      const box = surface.getBoundingClientRect()
      setSurfaceBox((prev) =>
        prev.width === box.width && prev.height === box.height
          ? prev
          : { width: box.width, height: box.height }
      )
    })
    observer.observe(surface)
    return () => observer.disconnect()
  }, [])

  /** Eases to a viewport; panning and wheel zoom go through `motionRef` instead. */
  const glideTo = useCallback(
    (next: CanvasViewport): void => {
      motionRef.current?.settle()
      setAnimating(true)
      setViewport(next)
      if (animationTimerRef.current !== null) window.clearTimeout(animationTimerRef.current)
      animationTimerRef.current = window.setTimeout(
        () => setAnimating(false),
        VIEWPORT_TRANSITION_MS
      )
    },
    [setViewport]
  )

  const pointerOnSurface = useCallback((e: { clientX: number; clientY: number }): CanvasPoint => {
    const box = surfaceRef.current?.getBoundingClientRect()
    return { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) }
  }, [])

  const pointerInWorld = useCallback(
    (e: { clientX: number; clientY: number }): CanvasPoint =>
      screenToWorld(viewportRef.current, pointerOnSurface(e)),
    [pointerOnSurface]
  )

  /* ---- Expansions: choose a term, then draw its size ---- */

  const cardsRef = useRef(cards)
  const stackRef = useRef(stack)
  const framesRef = useRef(frames)
  const linksRef = useRef(links)
  const selectedRef = useRef(selectedIds)
  useEffect(() => {
    cardsRef.current = cards
    framesRef.current = frames
    linksRef.current = links
    stackRef.current = stack
    selectedRef.current = selectedIds
  }, [cards, frames, links, selectedIds, stack])

  // However a card came to be chosen, by key, outline or marquee, it should be visible.
  useEffect(() => raiseCards(selectedIds), [raiseCards, selectedIds])

  const select = useCallback((ids: Iterable<string>): void => {
    const next = new Set(ids)
    selectedRef.current = next
    setSelectedIds(next)
  }, [])

  // Undo, a cascade or a canvas load can take away what was selected.
  useEffect(() => {
    const known = new Set([
      ...cards.map((card) => card.id),
      ...frames.map((frame) => frame.id),
      ...links.map((link) => link.id)
    ])
    const kept = [...selectedRef.current].filter((id) => known.has(id))
    if (kept.length !== selectedRef.current.size) select(kept)
  }, [cards, frames, links, select])

  const placeSelection = useCallback<ExpandRequest>(
    (turnId, target, prompt, pictures, answerLength) => {
      const host = cardsRef.current.find((card) =>
        target.parentExpansionId !== undefined
          ? card.kind === 'expansion' && card.expansionId === target.parentExpansionId
          : (card.kind === 'message' || card.kind === 'page') && card.turnId === turnId
      )
      if (!host) return { ok: false as const, reason: 'turn-not-found' }
      window.getSelection()?.removeAllRanges()
      setDraft(null)
      setPlacing({
        turnId,
        target,
        ...(prompt !== undefined ? { prompt } : {}),
        ...(answerLength ? { answerLength } : {}),
        ...(pictures?.length ? { pictures } : {}),
        hostId: host.id,
        label: flattenMarkdown(target.selection ?? '').slice(0, 40)
      })
      return { ok: true as const }
    },
    []
  )

  /**
   * Expand on a guidance mark places its card itself, on the side and at the size the guidance
   * pass chose, and brings it on screen; Silence just hides the mark. Both are kept for the curator.
   */
  const setGuidanceStatus = canvas.setGuidanceStatus
  const expandCanvas = canvas.expand
  const revealRef = useRef<(rect: CanvasRect) => void>(() => {})
  const handleGuidance = useCallback(
    (id: string, mark: GuidanceMark, action: GuidanceAction): void => {
      const card = cardsRef.current.find((item) => item.id === id)
      if (card?.kind !== 'message' && card?.kind !== 'expansion') return
      const scope =
        card.kind === 'message'
          ? { turnId: card.turnId }
          : { turnId: card.turnId, expansionId: card.expansionId }
      if (action === 'silence') {
        setGuidanceStatus(scope, mark.start, 'silenced')
        return
      }
      const source = guidanceTarget(canvasRef.current.turns, scope)?.source
      const rect = guidanceCardRect(cardsRef.current, card.id, mark)
      if (source === undefined || !rect) return
      const target = {
        start: mark.start,
        end: mark.end,
        selection: source.slice(mark.start, mark.end),
        ...(scope.expansionId !== undefined ? { parentExpansionId: scope.expansionId } : {})
      }
      const result = expandCanvas(
        scope.turnId,
        target,
        mark.question,
        // The size the pass chose sets the length, as a size the user draws does (T149).
        { hostId: card.id, rect, unfixed: BOTH_AXES }
      )
      if (!result.ok) {
        showNotice('That passage is no longer available.')
        return
      }
      setGuidanceStatus(scope, mark.start, 'expanded')
      revealRef.current(rect)
    },
    [expandCanvas, setGuidanceStatus, showNotice]
  )

  // A page's text is a user turn, and as expandable as an answer.
  const pageTurnIds = useMemo(
    () => new Set(cards.flatMap((card) => (card.kind === 'page' ? [card.turnId] : []))),
    [cards]
  )
  const canExpandTurn = useCallback(
    (turn: Turn): boolean => turn.role === 'assistant' || pageTurnIds.has(turn.id),
    [pageTurnIds]
  )
  /** The card showing a passage: its turn's card, or the expansion card holding the answer. */
  const passageCardId = useCallback(
    ({ turnId, parentExpansionId }: SelectedPassage): string | undefined =>
      cardsRef.current.find((card) =>
        parentExpansionId !== undefined
          ? card.kind === 'expansion' && card.expansionId === parentExpansionId
          : (card.kind === 'message' || card.kind === 'page') && card.turnId === turnId
      )?.id,
    []
  )

  /** With the composer open the passage joins what it sends; otherwise a click picks the card. */
  const linkPassage = useCallback(
    (passage: SelectedPassage): void => {
      const from = passageCardId(passage)
      const quote = passage.text.trim().slice(0, QUOTE_TEXT_LIMIT)
      if (!from) {
        showNotice(PASSAGE_SOURCE_GONE)
        return
      }
      if (quote === '') return
      if (draftRef.current) {
        const link: CanvasContextLink = { from, context: 'card', quote }
        setDraft(
          (prev) =>
            prev && {
              ...prev,
              context: [
                ...(prev.context ?? []).filter((item) => draftLinkKey(item) !== draftLinkKey(link)),
                link
              ]
            }
        )
        return
      }
      clearNotice()
      setLinkingPassage({ from, quote })
    },
    [clearNotice, passageCardId, showNotice]
  )

  const selection = useExpansionContextMenu({
    turns,
    onExpand: placeSelection,
    onUnfold: () => {},
    canExpandTurn,
    onHighlight: canvas.toggleHighlight,
    // Only where the host can ask a model for it: the desktop, not the extension (T90).
    ...(host.transform ? { onTransform: canvas.transform } : {}),
    onLinkSelection: linkPassage,
    allowImages: true,
    imagesRefused: canvas.picturesRefused,
    boardFiles,
    // A selection may hold terms already expanded, drawn inside the new term (T120).
    nestExpansions: true
  })

  /* ---- Drawing ---- */

  const drawnRect = useCallback(
    (what: DrawKind, start: CanvasPoint, end: CanvasPoint): DrawOutcome => {
      const threshold = SNAP_SCREEN_PX / viewport.zoom
      const others = cardRects(cards)
      const raw = rectFromPoints(start, end)
      const isClick = raw.w < CLICK_DRAG_LIMIT && raw.h < CLICK_DRAG_LIMIT

      if (what === 'frame') {
        const snapped = snapEdges(
          isClick ? rectFromCorner(start, DEFAULT_FRAME_SIZE) : raw,
          others,
          threshold
        )
        const tooSmall = snapped.rect.w < MIN_FRAME_SIZE.w || snapped.rect.h < MIN_FRAME_SIZE.h
        return { ...snapped, refusal: tooSmall ? REFUSE_TOO_SMALL.frame : null, sized: !isClick }
      }

      const min = placing ? MIN_EXPANSION_SIZE : what === 'note' ? MIN_NOTE_SIZE : MIN_MESSAGE_SIZE
      const clickSize = placing
        ? DEFAULT_EXPANSION_SIZE
        : what === 'note'
          ? DEFAULT_NOTE_SIZE
          : FREE_MESSAGE_SIZE
      const snapped: SnapResult = snapEdges(
        isClick ? clickRectAt(start, clickSize, others, threshold) : raw,
        others,
        threshold
      )
      const tooSmall = snapped.rect.w < min.w || snapped.rect.h < min.h
      return { ...snapped, refusal: tooSmall ? REFUSE_TOO_SMALL[what] : null, sized: !isClick }
    },
    [cards, placing, viewport.zoom]
  )

  const finishDraw = useCallback(
    (what: DrawKind, start: CanvasPoint, end: CanvasPoint, continues?: string): void => {
      const outcome = drawnRect(what, start, end)
      if (outcome.refusal) {
        showNotice(outcome.refusal)
        return
      }
      if (what === 'frame') {
        const id = canvas.addFrame(outcome.rect, '')
        select([id])
        setEditingFrameId(id)
        setTool('select')
        return
      }
      if (what === 'note') {
        setNoteDraft({ key: ++draftKeyRef.current, rect: outcome.rect })
        setTool('select')
        return
      }
      if (placing) {
        const result = canvas.expand(
          placing.turnId,
          placing.target,
          placing.prompt,
          {
            hostId: placing.hostId,
            rect: outcome.rect,
            ...(outcome.sized ? {} : { unfixed: BOTH_AXES })
          },
          placing.answerLength,
          placing.pictures
        )
        if (!result.ok) showNotice('That selection is no longer available. Select it again.')
        setPlacing(null)
        setTool('select')
        return
      }
      const touching = continuationCandidates(outcome.rect, cards).map((card) => card.id)
      const sessions = continues
        ? [continues, ...touching.filter((id) => id !== continues)]
        : touching
      followRef.current = true
      setDraft({
        key: ++draftKeyRef.current,
        rect: outcome.rect,
        ...(sessions.length > 0 ? { parentId: sessions[0] } : {}),
        sessions,
        ...(outcome.sized ? {} : { unfixed: BOTH_AXES }),
        ...(!outcome.sized && sessions.length === 0 ? { centred: true as const } : {})
      })
      setTool('select')
    },
    [canvas, cards, drawnRect, placing, select, showNotice]
  )

  /* ---- Pointer gestures ---- */

  const drawKind: DrawKind | null =
    tool === 'answer' || tool === 'note' || tool === 'frame' ? tool : null
  const isDrawMode = drawKind !== null || placing !== null

  /*
   * A gesture owns its press from here. It cannot cancel pointerdown for that: doing so
   * also suppresses mousedown, which is how open menus and prompts notice an outside click.
   */
  const claimedPressRef = useRef(false)
  const claimPress = useCallback((e: React.PointerEvent): void => {
    claimedPressRef.current = true
    pressRef.current = { clientX: e.clientX, clientY: e.clientY }
    lastPointerRef.current = pressRef.current
    motionRef.current?.settle()
    surfaceRef.current?.setPointerCapture(e.pointerId)
  }, [])

  // Stops text selection and middle-click autoscroll. Runs after a closing menu has
  // handed focus back, so that focus is released too.
  const handleSurfaceMouseDown = (e: React.MouseEvent): void => {
    if (doublePressedRef.current) {
      // The press already opened an editor; focusing what it landed on would close it.
      doublePressedRef.current = false
      e.preventDefault()
      return
    }
    if (!claimedPressRef.current) return
    claimedPressRef.current = false
    e.preventDefault()
    releaseFocus(e.target as Element)
  }

  /**
   * Whether this press and the one before it, on the same thing, make a double click.
   * It is counted by hand: a claimed press captures the pointer, so `dblclick` would
   * reach the surface rather than what was pressed.
   */
  const isDoublePress = useCallback((key: string, at: number): boolean => {
    const last = lastPressRef.current
    const double = last !== null && last.key === key && at - last.at < DOUBLE_PRESS_MS
    lastPressRef.current = double ? null : { key, at }
    doublePressedRef.current = double
    return double
  }, [])

  const [rightDrag] = useState(createRightDrag)

  const focusDraftInput = (): void => {
    surfaceRef.current
      ?.querySelector<HTMLTextAreaElement>('.canvas-card--draft textarea')
      ?.focus({ preventScroll: true })
  }

  /** Adds cards to what the composer sends; one already in its history has nothing to add. */
  const linkToDraft = (ids: string[]): void => {
    if (!draft) return
    const context = draft.context ?? []
    const history = sessionCardIds(cards, draft.parentId)
    if (ids.some((id) => history.includes(id))) showNotice(LINK_IN_HISTORY)
    const added = ids
      .filter(
        (id) => !history.includes(id) && context.every((link) => link.from !== id || link.quote)
      )
      .map((from): CanvasContextLink => {
        const isNote = cards.some((card) => card.id === from && card.kind === 'note')
        return { from, context: isNote ? 'card' : 'branch' }
      })
    if (added.length > 0) setDraft({ ...draft, context: [...context, ...added] })
    focusDraftInput()
  }

  /*
   * While a dropped `+` is being sized, a press belongs to it whatever it lands on, so it is
   * taken before a card's own handlers. Any other button gives up.
   */
  /** A press on a card that something covers brings it forward, whatever the press goes on to do. */
  const raisePressedCard = (e: React.PointerEvent): void => {
    if (tool !== 'select' || placing || spaceHeld || e.button === 1) return
    const id = (e.target as Element).closest('[data-canvas-card]')?.getAttribute('data-canvas-card')
    if (id) raiseCards([id])
  }

  /** The click that ends Link…: the card under it receives the passage as context. */
  const finishPassageLink = (e: React.PointerEvent): void => {
    if (!linkingPassage) return
    e.preventDefault()
    e.stopPropagation()
    setLinkingPassage(null)
    if (e.button !== 0) return
    const target = cardAtPoint(cards, pointerInWorld(e), stack)
    if (!target || target.id === linkingPassage.from) {
      showNotice(target ? PASSAGE_ANOTHER : PASSAGE_NO_TARGET)
      if (target) setLinkingPassage(linkingPassage)
      return
    }
    const id = canvas.addLink(linkingPassage.from, target.id, linkingPassage.quote)
    if (id !== null) select([id])
  }

  const handleSizingPress = (e: React.PointerEvent): void => {
    if (linkingPassage) {
      finishPassageLink(e)
      return
    }
    raisePressedCard(e)
    if (gesture?.type !== 'draw' || !gesture.unheld) return
    if (e.button !== 0) {
      setGesture(null)
      return
    }
    e.stopPropagation()
    const { what, start, continues } = gesture
    claimPress(e)
    setGesture({
      type: 'draw',
      what,
      start,
      end: pointerInWorld(e),
      ...(continues ? { continues } : {})
    })
  }

  const handleSurfaceDown = (e: React.PointerEvent): void => {
    rightDrag.onPress(e)
    const target = e.target as Element
    const startPan = e.button === 1 || (e.button === 0 && (spaceHeld || tool === 'hand'))
    if (startPan) {
      window.getSelection()?.removeAllRanges()
      claimPress(e)
      unfollow()
      setGesture({ type: 'pan', pointer: pointerOnSurface(e), origin: viewportRef.current })
      return
    }
    if (e.button !== 0) return
    if (isDrawMode) {
      const start = pointerInWorld(e)
      claimPress(e)
      setGesture({
        type: 'draw',
        what: placing ? 'answer' : (drawKind as DrawKind),
        start,
        end: start
      })
      return
    }
    if (tool === 'connect') {
      const start = pointerInWorld(e)
      const from = cardAtPoint(cardsRef.current, start, stackRef.current)
      if (!from) {
        showNotice(NO_CARD_TO_CONNECT)
        return
      }
      claimPress(e)
      setGesture({ type: 'connect', from: from.id, pointer: start })
      return
    }
    // Links, labels, cards and frame titles each deal with their own press.
    if (
      target.closest(
        '.canvas-link-hit, .canvas-connector-label, .canvas-card, .canvas-frame-title, .canvas-frame-resize'
      )
    ) {
      return
    }
    const start = pointerInWorld(e)
    window.getSelection()?.removeAllRanges()
    if (isDoublePress('plane', e.timeStamp)) {
      askAt(start)
      return
    }
    claimPress(e)
    setGesture({
      type: 'marquee',
      start,
      end: start,
      base: e.shiftKey || e.ctrlKey || e.metaKey ? selectedRef.current : new Set()
    })
  }

  const moveGesture = (at: { clientX: number; clientY: number }): void => {
    if (!gesture) return
    if (gesture.type === 'pan') {
      const pointer = pointerOnSurface(at)
      const next = {
        ...gesture.origin,
        x: gesture.origin.x + pointer.x - gesture.pointer.x,
        y: gesture.origin.y + pointer.y - gesture.pointer.y
      }
      motionRef.current?.steer(() => next, true)
    } else if (gesture.type === 'draw' || gesture.type === 'marquee') {
      setGesture({ ...gesture, end: pointerInWorld(at) })
    } else {
      setGesture({ ...gesture, pointer: pointerInWorld(at) })
    }
  }

  const handleSurfaceMove = (e: React.PointerEvent): void => {
    lastPointerRef.current = { clientX: e.clientX, clientY: e.clientY }
    const rightPress = rightDrag.onMove(e)
    if (rightPress) {
      window.getSelection()?.removeAllRanges()
      motionRef.current?.settle()
      surfaceRef.current?.setPointerCapture(rightPress.pointerId)
      unfollow()
      setGesture({
        type: 'pan',
        pointer: pointerOnSurface(rightPress),
        origin: viewportRef.current
      })
      return
    }
    if (gesture) {
      moveGesture(e)
    } else if (tool === 'connect') {
      setHoverCardId(cardAtPoint(cardsRef.current, pointerInWorld(e), stackRef.current)?.id ?? null)
    }
  }

  useEdgePan({
    active: gesture !== null && gesture.type !== 'pan' && gesture.type !== 'frameResize',
    surfaceRef,
    pressRef,
    pointerRef: lastPointerRef,
    onPan: useCallback(
      (dx: number, dy: number, at: { clientX: number; clientY: number }): void => {
        followRef.current = false
        motionRef.current?.steer((view) => ({ ...view, x: view.x + dx, y: view.y + dy }), true)
        const world = pointerInWorld(at)
        setGesture((current) => {
          if (!current || current.type === 'pan') return current
          if (current.type === 'draw' || current.type === 'marquee') {
            return { ...current, end: world }
          }
          return { ...current, pointer: world }
        })
      },
      [pointerInWorld]
    )
  })

  const dragDelta = useMemo((): {
    dx: number
    dy: number
    guidesX: number[]
    guidesY: number[]
  } => {
    const still = { dx: 0, dy: 0, guidesX: [], guidesY: [] }
    if (gesture?.type !== 'drag') return still
    const items = { cards, frames }
    const single = cards.find((item) => item.id === gesture.id)
    const subject =
      gesture.group || !single
        ? movingBounds(items, { cards: gesture.ids, frames: gesture.frameIds })
        : single.rect
    if (!subject) return still
    const travelX = gesture.pointer.x - gesture.start.x
    const travelY = gesture.pointer.y - gesture.start.y
    if (Math.hypot(travelX, travelY) * viewport.zoom < DRAG_START_PX) return still
    const moved = { ...subject, x: subject.x + travelX, y: subject.y + travelY }
    const snap = snapMove(moved, cardRects(cards, gesture.ids), SNAP_SCREEN_PX / viewport.zoom)
    return {
      dx: snap.rect.x - subject.x,
      dy: snap.rect.y - subject.y,
      guidesX: snap.guidesX,
      guidesY: snap.guidesY
    }
  }, [cards, frames, gesture, viewport.zoom])

  const resizedRect = useMemo((): CanvasRect | null => {
    if (gesture?.type !== 'resize') return null
    const card = cards.find((item) => item.id === gesture.id)
    if (!card) return null
    const min = minCardSize(card)
    const { corner } = gesture
    const w = Math.max(card.rect.w + corner.x * (gesture.pointer.x - gesture.start.x), min.w)
    const h = Math.max(card.rect.h + corner.y * (gesture.pointer.y - gesture.start.y), min.h)
    // The handle's corner moves; the opposite one stays.
    const right = card.rect.x + card.rect.w
    const bottom = card.rect.y + card.rect.h
    const rect = {
      x: corner.x < 0 ? right - w : card.rect.x,
      y: corner.y < 0 ? bottom - h : card.rect.y,
      w,
      h
    }
    // A card that follows the moving edge is not a target: it would hold the edge in place.
    const carried = new Set([card.id, ...resizeFollowerIds(cards, card.id, corner)])
    const snapped = snapEdges(rect, cardRects(cards, carried), SNAP_SCREEN_PX / viewport.zoom).rect
    return {
      ...rect,
      w: corner.x < 0 ? right - snapped.x : snapped.x + snapped.w - rect.x,
      h: corner.y < 0 ? bottom - snapped.y : snapped.y + snapped.h - rect.y
    }
  }, [cards, gesture, viewport.zoom])

  const resizedDraft = useMemo(() => {
    if (gesture?.type !== 'draftResize') return null
    const grow = draftGrowth(gesture.side)
    return resizeDraftRect(
      gesture.rect,
      gesture.side,
      {
        dw: grow.x * (gesture.pointer.x - gesture.start.x),
        dh: grow.y * (gesture.pointer.y - gesture.start.y)
      },
      cardRects(cards),
      SNAP_SCREEN_PX / viewport.zoom
    )
  }, [cards, gesture, viewport.zoom])

  const resizedFrameRect = useMemo((): CanvasRect | null => {
    if (gesture?.type !== 'frameResize') return null
    const frame = frames.find((item) => item.id === gesture.id)
    if (!frame) return null
    return {
      ...frame.rect,
      w: Math.max(frame.rect.w + gesture.pointer.x - gesture.start.x, MIN_FRAME_SIZE.w),
      h: Math.max(frame.rect.h + gesture.pointer.y - gesture.start.y, MIN_FRAME_SIZE.h)
    }
  }, [frames, gesture])

  // What the box being dragged would select, shown live and committed when it is let go.
  const marqueeSelection =
    gesture?.type === 'marquee'
      ? new Set([
          ...gesture.base,
          ...marqueeHits({ cards, frames }, rectFromPoints(gesture.start, gesture.end))
        ])
      : null
  const liveSelection = marqueeSelection ?? selectedIds

  const dragResult = useMemo(
    () =>
      gesture?.type === 'drag' ? resolveMove(cards, gesture.ids, dragDelta.dx, dragDelta.dy) : null,
    [cards, dragDelta, gesture]
  )

  // Each card's resize handle sits on its free corner, the way its free sides resize.
  const resizeCorners = useMemo(
    () => new Map(cards.map((card) => [card.id, cornerName(resizeCorner(cards, card.id))])),
    [cards]
  )

  const resizeUpdates = useMemo(
    () =>
      gesture?.type === 'resize' && resizedRect
        ? resizeCard(cards, gesture.id, { w: resizedRect.w, h: resizedRect.h }, 'free')
        : null,
    [cards, gesture, resizedRect]
  )

  const focusCardElement = (id: string): void => {
    surfaceRef.current
      ?.querySelector<HTMLElement>(`[data-canvas-card="${id}"]`)
      ?.focus({ preventScroll: true })
  }

  const finishConnect = (from: string, at: CanvasPoint): void => {
    const target = cardAtPoint(cards, at, stack)
    if (!target || target.id === from) {
      showNotice(CONNECT_ANOTHER)
      return
    }
    const id = canvas.addLink(from, target.id)
    if (id === null) return
    select([id])
    setEditingLinkId(id)
    setTool('select')
  }

  const handleDragStart = useCallback<CanvasCardActions['onDragStart']>(
    (e, id) => {
      const target = e.target as Element
      if (e.button !== 0 || (target.closest('button') && !target.closest('.canvas-frame-handle'))) {
        return
      }
      if (isDoublePress(id, e.timeStamp)) {
        if (framesRef.current.some((frame) => frame.id === id)) setEditingFrameId(id)
        else if (cardsRef.current.some((card) => card.id === id && card.kind === 'note')) {
          setEditingNoteId(id)
        } else zoomToItemRef.current(id)
        return
      }
      const start = pointerInWorld(e)
      const items = { cards: cardsRef.current, frames: framesRef.current }
      const additive = e.ctrlKey || e.metaKey
      const shiftPress = e.shiftKey && !additive
      const carrying = e.altKey ? 'pulled' : e.shiftKey ? 'descendants' : 'detached'
      let chosen = selectedRef.current
      if (additive) {
        const next = new Set(chosen)
        if (!next.delete(id)) next.add(id)
        chosen = next
        select(next)
        if (!next.has(id)) return
      } else if (!chosen.has(id)) {
        chosen = new Set([id])
        if (!shiftPress) select(chosen)
      }
      const moving = movingForSelection(items, chosen, carrying)
      claimPress(e)
      currentIdRef.current = id
      setGesture({
        type: 'drag',
        id,
        ids: moving.cards,
        frameIds: moving.frames,
        group: chosen.size > 1 || moving.frames.size > 0,
        plainPress: !additive && !shiftPress,
        shiftPress,
        start,
        pointer: start
      })
    },
    [claimPress, isDoublePress, pointerInWorld, select]
  )

  const handleResizeStart = useCallback<CanvasCardActions['onResizeStart']>(
    (e, id) => {
      if (e.button !== 0) return
      const start = pointerInWorld(e)
      claimPress(e)
      setGesture({
        type: 'resize',
        id,
        start,
        pointer: start,
        corner: resizeCorner(cardsRef.current, id)
      })
    },
    [claimPress, pointerInWorld]
  )

  const handleFrameResizeStart = useCallback<CanvasCardActions['onResizeStart']>(
    (e, id) => {
      if (e.button !== 0) return
      const start = pointerInWorld(e)
      claimPress(e)
      setGesture({ type: 'frameResize', id, start, pointer: start })
    },
    [claimPress, pointerInWorld]
  )

  /* ---- Wheel: pan, or zoom with Ctrl/pinch; a card with more text scrolls first ---- */

  useWheelOnPlane(surfaceRef, followRef, motionRef)

  /* ---- Fitting heights to finished answers ---- */

  const { fitCardIds, fitCard } = canvas

  // Before paint, so the card eases to its size from the frame the text settled in.
  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface || gesture || fitCardIds.size === 0) return
    for (const id of fitCardIds) {
      fitCard(id, cardHeightAt(surface, id))
    }
  }, [fitCard, fitCardIds, gesture])

  /* ---- Card actions ---- */

  const { stopCard, regenerateCard, editCard, removeItems, exportCanvas, setCollapsed } = canvas
  const { undo, redo, addLink, setColor, duplicate, addNote, updateNote, addFrame } = canvas
  const { labelLink, reverseLink, setLinkContext, renameFrame } = canvas

  /** Deletes, asking only about cards it would take along that were not chosen. */
  /** Asks in the canvas's own dialog; resolves false when cancelled or replaced by another. */
  const askConfirm = useCallback(
    (text: { message: string; detail: string }, confirmLabel: string): Promise<boolean> =>
      new Promise((resolve) => {
        confirmingRef.current?.resolve(false)
        const request = { ...text, confirmLabel, resolve }
        confirmingRef.current = request
        setConfirming(request)
      }),
    []
  )
  const finishConfirm = useCallback((confirmed: boolean): void => {
    const request = confirmingRef.current
    confirmingRef.current = null
    setConfirming(null)
    request?.resolve(confirmed)
  }, [])

  const deleteItems = useCallback(
    (ids: ReadonlySet<string>): void => {
      if (ids.size === 0) return
      const all = cardsRef.current
      const takenAlong = new Set<string>()
      for (const id of ids) {
        if (all.some((card) => card.id === id)) {
          for (const dependent of cascadeCardIds(all, id)) {
            if (!ids.has(dependent)) takenAlong.add(dependent)
          }
        }
      }
      const remove = (): void => {
        removeItems(ids)
        select([])
        showNotice(deletedNotice(ids.size + takenAlong.size), true)
      }
      if (takenAlong.size === 0) {
        remove()
        return
      }
      void askConfirm(
        cascadeConfirmation(
          `Delete this and ${dependentsPhrase(takenAlong.size)}?`,
          takenAlong.size,
          true
        ),
        'Delete'
      ).then((confirmed) => {
        if (confirmed) remove()
      })
    },
    [askConfirm, removeItems, select, showNotice]
  )

  const handleDelete = useCallback(
    (id: string): void => {
      deleteItems(selectedRef.current.has(id) ? selectedRef.current : new Set([id]))
    },
    [deleteItems]
  )

  /** `always`: ask even when no later card would go (Shift+R, since a key is easy to hit by accident). */
  const confirmReplacing = useCallback(
    (id: string, always = false): Promise<boolean> => {
      const dependents = cascadeCardIds(cardsRef.current, id).size - 1
      if (dependents === 0) {
        if (!always) return Promise.resolve(true)
        return askConfirm(
          { message: 'Replace this answer?', detail: 'The old answer cannot be brought back.' },
          'Replace'
        )
      }
      return askConfirm(
        cascadeConfirmation(
          `This replaces the answer and removes ${dependentsPhrase(dependents)}. Continue?`,
          dependents,
          false
        ),
        'Replace'
      )
    },
    [askConfirm]
  )

  const handleRegenerate = useCallback(
    (id: string, viaKey = false): void => {
      void confirmReplacing(id, viaKey).then((confirmed) => {
        if (!confirmed) return
        // The rectangle decides the answer's length, so it needs its real height back.
        setCollapsed(new Set([id]), false)
        regenerateCard(id)
      })
    },
    [confirmReplacing, regenerateCard, setCollapsed]
  )

  const handleEdit = useCallback(
    async (id: string, question: string, pictures: ImageAttachment[]): Promise<boolean> => {
      if (!(await confirmReplacing(id))) return false
      editCard(id, question, pictures)
      return true
    },
    [confirmReplacing, editCard]
  )

  const handleUndo = useCallback(
    (step: typeof undo): void => {
      const result = step()
      if (result && !result.ok) showNotice(result.reason)
    },
    [showNotice]
  )

  const handleCollapse = useCallback(
    (ids: ReadonlySet<string>): void => {
      const chosen = cardsRef.current.filter((card) => ids.has(card.id) && card.kind !== 'note')
      const allCollapsed = chosen.every(
        (card) => card.kind !== 'note' && card.collapsedFrom !== undefined
      )
      setCollapsed(ids, !allCollapsed)
    },
    [setCollapsed]
  )

  const handleToggleCollapse = useCallback(
    (id: string): void => handleCollapse(new Set([id])),
    [handleCollapse]
  )

  const applyArrangement = useCallback(
    (label: string, result: CanvasArrangeResult): void => {
      if (result.ok) moveItems(label, result.cards, result.frames)
      else showNotice(REFUSE_ARRANGE)
    },
    [moveItems, showNotice]
  )

  const applyTidy = useCallback(
    (result: CanvasArrangeResult): void => {
      if (result.ok) moveItems('Tidy up', result.cards, result.frames)
      else showNotice(ALREADY_TIDY)
    },
    [moveItems, showNotice]
  )

  const handleDuplicate = useCallback(
    (ids: ReadonlySet<string>): void => {
      const copies = duplicate(ids)
      if (copies.length > 0) select(copies)
      else showNotice('Nothing here can be copied yet.')
    },
    [duplicate, select, showNotice]
  )

  const handleCopy = useCallback(
    (ids: ReadonlySet<string>): void => {
      const items = { cards: cardsRef.current, frames: framesRef.current }
      const covered = new Set(selectedCards(items, ids).map((card) => card.id))
      const text = selectionMarkdown(items.cards, canvasRef.current.turns, covered)
      if (text === '') return
      lastCopyRef.current = { text, ids }
      navigator.clipboard.writeText(text).then(
        () => showNotice('Copied as markdown.'),
        () => showNotice('The clipboard is not available.')
      )
    },
    [showNotice]
  )

  /** A frame around the selection, with its title ready to type. */
  const frameSelection = useCallback(
    (ids: ReadonlySet<string>): void => {
      const bounds = boundsOf(
        [...cardsRef.current, ...framesRef.current]
          .filter((item) => ids.has(item.id))
          .map((item) => item.rect)
      )
      if (!bounds) return
      const id = addFrame(
        {
          x: bounds.x - FRAME_PADDING,
          y: bounds.y - FRAME_PADDING,
          w: bounds.w + FRAME_PADDING * 2,
          h: bounds.h + FRAME_PADDING * 2
        },
        ''
      )
      select([id])
      setEditingFrameId(id)
    },
    [addFrame, select]
  )

  const handleExport = async (): Promise<void> => {
    if (exportState === 'exporting') return
    if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current)
    setExportState('exporting')
    try {
      const result = await exportCanvas()
      if (result.ok) {
        setExportState('saved')
        exportTimerRef.current = window.setTimeout(() => setExportState('idle'), EXPORT_SAVED_MS)
        return
      }
      if (result.error !== 'Canceled.') showNotice(result.error)
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err))
    }
    setExportState('idle')
  }

  /* ---- Moving between cards ---- */

  const {
    pulseId,
    pulseTerm,
    openArea,
    revealOnScreen,
    rememberView,
    travelViewHistory,
    focusCard,
    goToSource,
    handleOpenExpansion,
    handleFollowLink,
    handleFollowRelation,
    zoomToRects,
    zoomToItem,
    goToItem
  } = useBoardNavigation({
    surfaceRef,
    viewportRef,
    outlineOpenRef,
    cardsRef,
    framesRef,
    selectedRef,
    currentIdRef,
    followRef,
    surfaceSize,
    glideTo,
    unfollow,
    pointerInWorld,
    select
  })

  // An expansion asked for from outside (Explored): its card, or the card whose answer holds it.
  const focusedExpansionKeyRef = useRef<number | null>(null)
  useEffect(() => {
    if (!focusExpansion || focusExpansion.canvasId !== canvas.canvasId) return
    if (focusedExpansionKeyRef.current === focusExpansion.key) return
    const { expansionId } = focusExpansion
    const hostTurnId = findExpansionInTurns(turns, expansionId)?.turn.id
    const card =
      cards.find((item) => item.kind === 'expansion' && item.expansionId === expansionId) ??
      cards.find((item) => item.kind === 'message' && item.turnId === hostTurnId)
    if (!card) return
    focusedExpansionKeyRef.current = focusExpansion.key
    focusCard(card.id, true)
  }, [focusExpansion, canvas.canvasId, cards, turns, focusCard])

  /* ---- The composer: drafts, and the conversation they follow ---- */

  const openDraft = useCallback((next: Omit<Draft, 'key'>): void => {
    followRef.current = true
    setPlacing(null)
    setTool('select')
    setDraft({ unfixed: BOTH_AXES, ...next, key: ++draftKeyRef.current })
  }, [])

  /** A draft against the first free side of `sides`, sized like the card it continues. */
  const continueCard = useCallback(
    (id: string, sides: CanvasSide[]): void => {
      const card = cardsRef.current.find((item) => item.id === id)
      if (!card) return
      if (card.kind === 'note') {
        // A note holds no session to continue, so the next card is about it instead.
        const size = FREE_MESSAGE_SIZE
        const side =
          sides.find((item) => adjacentSlot(card, item, cardsRef.current, size)) ?? sides[0]
        openDraft({ rect: rectAgainst(card.rect, side, size), sessions: [], sourceIds: [id] })
        return
      }
      if (cardContent(card, canvasRef.current).status === 'failed') {
        showNotice(NO_CONTINUE_FAILED)
        return
      }
      // A page is long; what follows it is a message of the usual size. Otherwise the next
      // message lines up with the card along the join and is of the usual size across it. Beside
      // it, that is the height the card was given, not the one its answer took: the size is the
      // next answer's length (T149), and after a short answer it would ask for a few words.
      const sizeOn = (side: CanvasSide): { w: number; h: number } =>
        card.kind === 'page' ? FREE_MESSAGE_SIZE : successorSize(answerRoom(card), side)
      const side =
        sides.find((item) => adjacentSlot(card, item, cardsRef.current, sizeOn(item)) !== null) ??
        sides[0]
      currentIdRef.current = id
      openDraft({
        rect: { ...card.rect, ...sizeOn(side) },
        parentId: id,
        side,
        sessions: [id]
      })
    },
    [openDraft, showNotice]
  )

  /* A page just put down by `startFromPage` gets its question box beside it, with the view
     zoomed out far enough to show both, since a page is taller than most windows. */
  const { startedPageId, clearStartedPage } = canvas
  useEffect(() => {
    if (startedPageId === null) return
    clearStartedPage()
    const page = cardsRef.current.find((card) => card.id === startedPageId)
    const { left, width, height } = openArea()
    if (page && width > 0) {
      const both = unionRect(page.rect, rectAgainst(page.rect, 'right', FREE_MESSAGE_SIZE))
      const fit = fitViewport([both], { width, height })
      glideTo({ ...fit, x: fit.x + left })
    }
    continueCard(startedPageId, ['right'])
  }, [clearStartedPage, continueCard, glideTo, openArea, startedPageId])

  /**
   * A question about what is selected: a single answer simply continues, as its history
   * is the better context, and anything else goes along as text beside a new card.
   */
  const askAboutSelection = useCallback((): void => {
    const all = cardsRef.current
    const chosen = selectedCards({ cards: all, frames: framesRef.current }, selectedRef.current)
    const only = chosen.length === 1 ? chosen[0] : undefined
    if (only && only.kind !== 'note') {
      continueCard(only.id, ['bottom', 'right'])
      return
    }
    const bounds = boundsOf(chosen.map((card) => card.rect))
    if (!bounds) return
    const rect = rectClearOf(
      { x: bounds.x + bounds.w + NEW_SESSION_GAP, y: bounds.y, ...FREE_MESSAGE_SIZE },
      cardRects(all),
      NEW_SESSION_GAP / 2
    )
    openDraft({ rect, sessions: [], sourceIds: chosen.map((card) => card.id) })
  }, [continueCard, openDraft])

  /**
   * A draft centred on a point on the plane, for a double-click or a menu. Its answer sizes the
   * card, so only where it starts is chosen here: around the pointer, not hung from it.
   */
  const askAt = useCallback(
    (point: CanvasPoint): void => {
      const rect = rectClearOf(
        rectCenteredAt(point, FREE_MESSAGE_SIZE),
        cardRects(cardsRef.current),
        NEW_SESSION_GAP / 2
      )
      openDraft({ rect, sessions: [], centred: true })
    },
    [openDraft]
  )

  useEffect(() => {
    picturesDroppedRef.current = (files, point) => {
      const refused = canvas.picturesRefused()
      if (refused) showNotice(refused)
      else if (!draftPictures.give(files)) askAt(pointerInWorld(point))
    }
  }, [askAt, canvas, draftPictures, pointerInWorld, showNotice])

  const handleContinue = useCallback(
    (id: string, side: CanvasSide): void => continueCard(id, [side]),
    [continueCard]
  )

  const handleContinueStart = useCallback<CanvasCardActions['onContinueStart']>(
    (e, id, side) => {
      // Other tools and panning treat a press here like one anywhere else.
      if (e.button !== 0 || tool !== 'select' || placing || spaceHeld) return
      const start = pointerInWorld(e)
      claimPress(e)
      currentIdRef.current = id
      setGesture({ type: 'extend', from: id, side, start, pointer: start })
    },
    [claimPress, placing, pointerInWorld, spaceHeld, tool]
  )

  /** A `+` let go: a click continues on its side, a drag places the next message there. */
  const finishExtend = (extend: Extract<Gesture, { type: 'extend' }>): void => {
    const travel = Math.hypot(extend.pointer.x - extend.start.x, extend.pointer.y - extend.start.y)
    if (travel * viewport.zoom < DRAG_START_PX) {
      continueCard(extend.from, [extend.side])
    } else if (overDraft) {
      linkToDraft([extend.from])
    } else {
      setGesture({
        type: 'draw',
        what: 'answer',
        start: extend.pointer,
        end: extend.pointer,
        continues: extend.from,
        unheld: true
      })
    }
  }

  const handleSurfaceUp = (e: React.PointerEvent): void => {
    rightDrag.onRelease(e)
    claimedPressRef.current = false
    if (!gesture || (gesture.type === 'draw' && gesture.unheld)) return
    setGesture(null)
    if (gesture.type === 'draw') {
      finishDraw(gesture.what, gesture.start, gesture.end, gesture.continues)
    } else if (gesture.type === 'extend') {
      finishExtend(gesture)
    } else if (gesture.type === 'marquee') {
      select(marqueeSelection ?? [])
    } else if (gesture.type === 'connect') {
      finishConnect(gesture.from, gesture.pointer)
    } else if (gesture.type === 'draftResize') {
      if (resizedDraft) {
        setDraft((prev) => prev && withDraftRect(prev, gesture.rect, resizedDraft.rect))
      }
      focusDraftInput()
    } else if (gesture.type === 'frameResize') {
      if (resizedFrameRect) {
        moveItems('Resize frame', [], [{ id: gesture.id, rect: resizedFrameRect }])
      }
    } else if (gesture.type === 'drag') {
      if (dragDelta.dx === 0 && dragDelta.dy === 0) {
        if (gesture.plainPress) {
          select([gesture.id])
          focusCardElement(gesture.id)
        } else if (gesture.shiftPress) {
          const next = new Set(selectedIds)
          if (!next.delete(gesture.id)) next.add(gesture.id)
          select(next)
        }
        return
      }
      if (overDraft) {
        // Everything chosen goes along, and the cards return to where they stood.
        linkToDraft(
          selectedIds.has(gesture.id)
            ? cards.map((card) => card.id).filter((id) => selectedIds.has(id))
            : [gesture.id]
        )
        return
      }
      if (gesture.shiftPress && !selectedIds.has(gesture.id)) select([gesture.id])
      if (!dragResult) return
      const frameUpdates = frames
        .filter((frame) => gesture.frameIds.has(frame.id))
        .map((frame) => ({
          id: frame.id,
          rect: { ...frame.rect, x: frame.rect.x + dragDelta.dx, y: frame.rect.y + dragDelta.dy }
        }))
      moveItems('Move', dragResult, frameUpdates)
    } else if (gesture.type === 'resize' && resizedRect) {
      if (resizeUpdates) moveItems('Resize', resizeUpdates)
    }
  }

  /** A new session in open space near the middle of the screen. */
  const newSession = useCallback((): void => {
    const size = surfaceSize()
    const center = screenToWorld(viewportRef.current, { x: size.width / 2, y: size.height / 2 })
    const rect = rectClearOf(
      rectCenteredAt(center, FREE_MESSAGE_SIZE),
      cardRects(cardsRef.current),
      NEW_SESSION_GAP
    )
    openDraft({ rect, sessions: [] })
  }, [openDraft, surfaceSize])

  /* What the app asked for as this canvas opened (`beginAt`), such as the extension's web chat
     canvas: everything in view, a notice, and the composer under the newest exchange. */
  const { opening, clearOpening } = canvas
  useEffect(() => {
    if (opening === null) return
    clearOpening()
    if (opening.fit) {
      zoomToRects([
        ...cardsRef.current.map((card) => card.rect),
        ...framesRef.current.map((frame) => frame.rect)
      ])
    }
    if (opening.notice) showNotice(opening.notice)
    if (opening.continueId === undefined) return
    const tail = opening.continueId
    if (tail !== null && cardsRef.current.some((card) => card.id === tail)) {
      continueCard(tail, ['bottom', 'right'])
    } else {
      newSession()
    }
  }, [clearOpening, continueCard, newSession, opening, showNotice, zoomToRects])

  const pasteAsNote = useCallback(
    (text: string): void => {
      const point = lastPointerRef.current
      const size = surfaceSize()
      const placed = point
        ? rectCenteredAt(pointerInWorld(point), DEFAULT_NOTE_SIZE)
        : rectCenteredAt(
            screenToWorld(viewportRef.current, { x: size.width / 2, y: size.height / 2 }),
            DEFAULT_NOTE_SIZE
          )
      const rect = rectClearOf(placed, cardRects(cardsRef.current), NEW_SESSION_GAP / 2)
      select([addNote(rect, text)])
    },
    [addNote, pointerInWorld, select, surfaceSize]
  )

  useEffect(() => {
    revealRef.current = revealOnScreen
  }, [revealOnScreen])

  const followRectRef = useRef<CanvasRect | null>(null)

  /** Pins the view to the composer again and brings it on screen. */
  const refollow = useCallback((): void => {
    followRef.current = true
    if (followRectRef.current) revealOnScreen(followRectRef.current)
  }, [revealOnScreen])

  /** Enter with no card focused: the composer if one is open, else a reply to the current card. */
  const compose = useCallback((): void => {
    const input = surfaceRef.current?.querySelector<HTMLTextAreaElement>(
      '[data-canvas-draft] textarea'
    )
    if (input) {
      refollow()
      input.focus({ preventScroll: true })
      return
    }
    const all = cardsRef.current
    const current =
      all.find((card) => card.id === currentIdRef.current) ??
      all.findLast((card) => card.kind === 'message')
    if (current) continueCard(current.id, ['bottom', 'right'])
    else newSession()
  }, [continueCard, newSession, refollow])

  const navigateFromMinimap = useCallback(
    (point: CanvasPoint, dragging: boolean): void => {
      const { width, height } = surfaceSize()
      const { zoom } = viewportRef.current
      const next = { x: width / 2 - point.x * zoom, y: height / 2 - point.y * zoom, zoom }
      unfollow()
      if (dragging) {
        // Eased, and slower than the wheel: one pixel on the map is many on the plane, so a
        // shaky hand would shake the view (T53). The view trails the pointer a little instead.
        motionRef.current?.steer(() => next, false, MINIMAP_DRAG_PACE)
      } else {
        rememberView()
        glideTo(next)
      }
    },
    [glideTo, rememberView, surfaceSize, unfollow]
  )

  const zoomBy = useCallback(
    (factor: number): void => {
      const { width, height } = surfaceSize()
      const current = viewportRef.current
      unfollow()
      glideTo(zoomAt(current, { x: width / 2, y: height / 2 }, current.zoom * factor))
    },
    [glideTo, surfaceSize, unfollow]
  )

  const showEverything = useCallback((): void => {
    zoomToRects([
      ...cardsRef.current.map((card) => card.rect),
      ...framesRef.current.map((frame) => frame.rect)
    ])
  }, [zoomToRects])

  const zoomToSelection = useCallback((): void => {
    const chosen = [...cardsRef.current, ...framesRef.current].filter((item) =>
      selectedRef.current.has(item.id)
    )
    zoomToRects(chosen.map((item) => item.rect))
  }, [zoomToRects])

  const selectEverything = useCallback((): void => {
    select([
      ...cardsRef.current.map((card) => card.id),
      ...framesRef.current.map((frame) => frame.id)
    ])
  }, [select])

  const openOutline = useCallback((): void => {
    setOutlineOpen(true)
    setOutlineFocus((count) => count + 1)
  }, [])

  const nudgeSelection = useCallback(
    (side: CanvasSide, far: boolean): void => {
      const chosen = selectedRef.current
      const all = cardsRef.current
      const moving = movingForSelection(
        { cards: all, frames: framesRef.current },
        chosen,
        'detached'
      )
      if (moving.cards.size === 0 && moving.frames.size === 0) return
      const step = far ? NUDGE_LARGE : NUDGE
      const dx = side === 'left' ? -step : side === 'right' ? step : 0
      const dy = side === 'top' ? -step : side === 'bottom' ? step : 0
      moveItems(
        'Nudge',
        resolveMove(all, moving.cards, dx, dy),
        framesRef.current
          .filter((frame) => moving.frames.has(frame.id))
          .map((frame) => ({
            id: frame.id,
            rect: { ...frame.rect, x: frame.rect.x + dx, y: frame.rect.y + dy }
          }))
      )
    },
    [moveItems]
  )

  /**
   * Alt+Shift+arrows: right and down grow the selected cards by a step, left and up shrink
   * them, each from its free side so what is joined to it stays put. One undo step.
   */
  const resizeSelection = useCallback(
    (side: CanvasSide): void => {
      const step = resizeKeyStep(viewportRef.current.zoom)
      const dw = side === 'right' ? step : side === 'left' ? -step : 0
      const dh = side === 'bottom' ? step : side === 'top' ? -step : 0
      let working = cardsRef.current
      for (const card of cardsRef.current) {
        // A collapsed card is its title; its open height is kept for reopening.
        if (!selectedRef.current.has(card.id)) continue
        if (card.kind !== 'note' && card.collapsedFrom !== undefined) continue
        const current = working.find((item) => item.id === card.id) ?? card
        const min = minCardSize(card)
        const size = {
          w: Math.max(current.rect.w + dw, min.w),
          h: Math.max(current.rect.h + dh, min.h)
        }
        if (size.w === current.rect.w && size.h === current.rect.h) continue
        const rects = new Map(
          resizeCard(working, card.id, size, 'free').map((update) => [update.id, update.rect])
        )
        working = working.map((item) => {
          const rect = rects.get(item.id)
          return rect ? { ...item, rect } : item
        })
      }
      const updates = working.flatMap((card, index) =>
        card === cardsRef.current[index] ? [] : [{ id: card.id, rect: card.rect }]
      )
      if (updates.length > 0) moveItems('Resize', updates)
    },
    [moveItems]
  )

  /* ---- Keyboard ---- */

  const handleCardKeyDown = useCallback(
    (e: React.KeyboardEvent, id: string): void => {
      const side = ARROW_SIDES[e.key]
      if (side) {
        e.preventDefault()
        const next = nearestCardInDirection(cardsRef.current, id, side)
        if (next) focusCard(next.id, false, e.shiftKey)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        continueCard(id, e.shiftKey ? ['right'] : ['bottom', 'right'])
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        goToSource(id)
      } else if (e.key === 'Delete') {
        e.preventDefault()
        handleDelete(id)
      }
    },
    [continueCard, focusCard, goToSource, handleDelete]
  )

  const chooseTool = useCallback((next: CanvasTool): void => {
    setPlacing(null)
    setHoverCardId(null)
    setTool(next)
  }, [])

  const toggleMinimap = useCallback((): void => {
    setMinimapOpen((open) => {
      saveMinimapPreference(!open)
      return !open
    })
  }, [])

  useCanvasKeyboard({
    openMenu: () => menuFromKeysRef.current(),
    selectedRef,
    linksRef,
    framesRef,
    viewportRef,
    clearGesture: gesture ? () => setGesture(null) : null,
    closeHelp: helpOpen ? () => setHelpOpen(false) : null,
    cancelPlacing: placing
      ? () => setPlacing(null)
      : linkingPassage
        ? () => setLinkingPassage(null)
        : null,
    cancelDraft: draft ? () => setDraft(null) : null,
    clearSelection: () => select([]),
    resetTool: tool !== 'select' ? () => chooseTool('select') : null,
    stopAnswer: (id) => {
      const card = cardsRef.current.find((item) => item.id === id)
      const live = { turns, streamingTurnIds: canvas.streamingTurnIds }
      if (!card || cardContent(card, live).status !== 'streaming') return false
      stopCard(id)
      return true
    },
    escapeIdle: onEscapeIdle ?? null,
    toggleHelp: () => setHelpOpen((open) => !open),
    holdSpace: setSpaceHeld,
    chooseTool,
    toggleOutline: () => setOutlineOpen((open) => !open),
    openOutline,
    toggleMinimap,
    zoomToSelection,
    newSession,
    askAboutSelection,
    collapseSelection: () => handleCollapse(selectedRef.current),
    zoomBy,
    showEverything,
    deleteSelection: () => deleteItems(selectedRef.current),
    editLinkLabel: setEditingLinkId,
    editFrameTitle: setEditingFrameId,
    compose,
    panBy: (dx, dy) => {
      unfollow()
      motionRef.current?.steer((view) => ({ ...view, x: view.x + dx, y: view.y + dy }))
    },
    undo: () => handleUndo(undo),
    redo: () => handleUndo(redo),
    selectEverything,
    nudgeSelection,
    resizeSelection,
    duplicateSelection: () => handleDuplicate(selectedRef.current),
    frameSelection: () => frameSelection(selectedRef.current),
    copySelection: () => handleCopy(selectedRef.current),
    travelViewHistory,
    pasteFiles: (files) =>
      materialsDrop.onFiles(files, {
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2
      }),
    pasteText: (text) => {
      const copied = lastCopyRef.current
      // Pasting what was just copied from here means the cards themselves.
      if (copied?.text === text) handleDuplicate(copied.ids)
      else pasteAsNote(text)
    }
  })

  /* ---- Focus never scrolls the plane ---- */

  useFocusOnPlane(surfaceRef, {
    cardsRef,
    selectedRef,
    currentIdRef,
    followRef,
    select,
    revealOnScreen
  })

  /* ---- Menus ---- */

  const openListMenu = useCallback(
    (e: MenuEvent, label: string, items: ContextMenuItem[]): void => {
      e.preventDefault?.()
      e.stopPropagation?.()
      setListMenu({ x: e.clientX, y: e.clientY, label, items })
    },
    []
  )

  const openPlaneMenu = (e: MenuEvent): void => {
    const target = e.target ?? null
    if (isEditableTarget(target)) return
    if (
      (target as Element | null)?.closest?.('.canvas-card, .canvas-frame-title, .canvas-link-hit')
    ) {
      return
    }
    const at = pointerInWorld(e)
    openListMenu(
      e,
      'Canvas',
      planeMenuItems({
        askHere: () => askAt(at),
        noteHere: () => {
          const rect = rectClearOf(
            rectCenteredAt(at, DEFAULT_NOTE_SIZE),
            cardRects(cards),
            NEW_SESSION_GAP / 2
          )
          setNoteDraft({ key: ++draftKeyRef.current, rect })
        },
        selectEverything,
        tidyUp: () => applyTidy(tidySelection({ cards, frames, links })),
        showEverything
      })
    )
  }

  const handleCardMenu = useCallback(
    (e: MenuEvent, id: string): void => {
      if (isEditableTarget(e.target ?? null)) return
      const card = cardsRef.current.find((item) => item.id === id)
      if (!card) return
      const chosen = selectedRef.current.has(id) ? selectedRef.current : new Set([id])
      if (chosen !== selectedRef.current) select(chosen)
      openListMenu(
        e,
        'Card',
        cardMenuItems(card, {
          ask: askAboutSelection,
          duplicate: () => handleDuplicate(chosen),
          copy: () => handleCopy(chosen),
          collapse: () => handleCollapse(chosen),
          frame: () => frameSelection(chosen),
          zoom: () => zoomToItem(id),
          remove: () => deleteItems(chosen)
        })
      )
    },
    [
      askAboutSelection,
      deleteItems,
      frameSelection,
      handleCollapse,
      handleCopy,
      handleDuplicate,
      openListMenu,
      select,
      zoomToItem
    ]
  )

  const handleFrameMenu = useCallback(
    (e: MenuEvent, id: string): void => {
      if (isEditableTarget(e.target ?? null)) return
      const frame = framesRef.current.find((item) => item.id === id)
      if (!frame) return
      const only = new Set([id])
      select(only)
      openListMenu(
        e,
        'Frame',
        frameMenuItems({
          rename: () => setEditingFrameId(id),
          zoom: () => zoomToItem(id),
          selectInside: () =>
            select(cardsInsideFrame(cardsRef.current, frame).map((card) => card.id)),
          duplicate: () => handleDuplicate(only),
          remove: () => deleteItems(only)
        })
      )
    },
    [deleteItems, handleDuplicate, openListMenu, select, zoomToItem]
  )

  const handleSelectLink = useCallback(
    (e: React.MouseEvent, id: string): void => {
      e.stopPropagation()
      const double = isDoublePress(id, e.timeStamp)
      // This is the click, so no mousedown follows for the double press to hold back.
      doublePressedRef.current = false
      if (double) setEditingLinkId(id)
      else select([id])
    },
    [isDoublePress, select]
  )

  const handleLinkMenu = useCallback(
    (e: MenuEvent, id: string): void => {
      if (isEditableTarget(e.target ?? null)) return
      const link = linksRef.current.find((item) => item.id === id)
      if (!link) return
      const only = new Set([id])
      select(only)
      openListMenu(
        e,
        'Connection',
        linkMenuItems({
          label: () => setEditingLinkId(id),
          context: {
            context: link.context,
            from: cardsRef.current.find((card) => card.id === link.from)?.kind,
            to: cardsRef.current.find((card) => card.id === link.to)?.kind,
            setContext: (context) => setLinkContext(id, context)
          },
          reverse: () => reverseLink(id),
          goToStart: () => goToItem(link.from),
          goToEnd: () => goToItem(link.to),
          remove: () => deleteItems(only)
        })
      )
    },
    [deleteItems, goToItem, openListMenu, reverseLink, select, setLinkContext]
  )

  /**
   * The Menu key (or Shift+F10) opens the right-click menu of what is selected, at that thing:
   * one connection or frame gets its own menu, cards get the card menu of the focused one (or the
   * first), several frames or connections without a card get the first one's menu, and with
   * nothing selected the canvas menu opens in the middle of the view, where its
   * "Ask here" and "Note here" then place their card. So every menu item has a key.
   */
  const openMenuFromKeys = (): void => {
    const surface = surfaceRef.current
    if (!surface) return
    const box = surface.getBoundingClientRect()
    const at = (element: Element | null): MenuEvent => {
      if (!element) return { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }
      const rect = element.getBoundingClientRect()
      const inside = (value: number, low: number, high: number): number =>
        Math.min(Math.max(value, low), Math.max(low, high))
      return {
        clientX: inside(rect.left + MENU_KEY_INSET, box.left, box.right - MENU_KEY_INSET),
        clientY: inside(rect.top + MENU_KEY_INSET, box.top, box.bottom - MENU_KEY_INSET)
      }
    }
    const find = (attribute: string, id: string): Element | null =>
      surface.querySelector(`[${attribute}="${CSS.escape(id)}"]`)
    const selected = [...selectedRef.current]
    const isLink = (id: string): boolean => linksRef.current.some((link) => link.id === id)
    const isFrame = (id: string): boolean => framesRef.current.some((frame) => frame.id === id)
    const only = selected.length === 1 ? selected[0] : undefined
    if (only !== undefined && isLink(only)) {
      handleLinkMenu(at(find('data-canvas-link', only)), only)
      return
    }
    if (only !== undefined && isFrame(only)) {
      handleFrameMenu(at(find('data-canvas-frame', only)), only)
      return
    }
    const isCard = (id: string | null): id is string =>
      id !== null && selectedRef.current.has(id) && cardsRef.current.some((card) => card.id === id)
    const cardId = isCard(currentIdRef.current)
      ? currentIdRef.current
      : selected.find((id) => isCard(id))
    if (cardId !== undefined) {
      handleCardMenu(at(find('data-canvas-card', cardId)), cardId)
      return
    }
    // Frames or connections but no card: the first one's menu, as a right click on it opens
    // (it narrows the selection to that one), not the canvas menu, which is for nothing selected.
    const frameId = selected.find(isFrame)
    if (frameId !== undefined) {
      handleFrameMenu(at(find('data-canvas-frame', frameId)), frameId)
      return
    }
    const linkId = selected.find(isLink)
    if (linkId !== undefined) {
      handleLinkMenu(at(find('data-canvas-link', linkId)), linkId)
      return
    }
    // Esc clears the selection but leaves focus on the card. The menu gives focus back when it
    // closes, which would select that card again and drop the note or question "here" just
    // made; a right click lets go of that focus by itself.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && surface.contains(focused)) focused.blur()
    openPlaneMenu(at(null))
  }
  useEffect(() => {
    menuFromKeysRef.current = openMenuFromKeys
  })

  /** A click that reached a card's body: it selects, unless it was the end of selecting text. */
  const handleCardClick = useCallback(
    (e: React.MouseEvent, id: string): void => {
      const target = e.target as Element
      // A guidance mark is a Tab stop drawn as a button, but a click on it is a click on the
      // text: it selects the card as the rest of the body does.
      const controls =
        'button, a, input, select, textarea, [role="button"]:not([data-guidance]), header'
      if (target.closest(controls)) return
      if (!(window.getSelection()?.isCollapsed ?? true)) return
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const next = new Set(selectedRef.current)
        if (!next.delete(id)) next.add(id)
        select(next)
      } else {
        select([id])
      }
      // The press focused the mark; the card takes focus back, as a click elsewhere on its text
      // gives it, so Delete and Enter act on the card and not on a mark it was never Tabbed to.
      const mark = target.closest('[data-guidance]')
      if (mark !== null && mark.contains(document.activeElement)) {
        mark.closest<HTMLElement>('[data-canvas-card]')?.focus({ preventScroll: true })
      }
    },
    [select]
  )

  /* The drag handler is created before `zoomToItem`, so it reaches it through here. */
  useEffect(() => {
    zoomToItemRef.current = zoomToItem
  }, [zoomToItem])

  const moveToOtherBoard = (): void => {
    void canvas.moveToOtherBoard().then((id) => {
      if (id === null) showNotice('An answer is still being written. Try again once it is done.')
      else host.openConversation({ id, source: 'canvas' })
    })
  }

  const showHistoryMenu = (x: number, y: number, sessions: ConversationMeta[]): void => {
    setListMenu({
      x,
      y,
      label: 'History',
      items: historyMenuItems(sessions, {
        canvasId: canvas.canvasId,
        noun: canvas.noun,
        board: 'free',
        extras: historyExtras ?? [],
        deletable: cards.length > 0,
        newCanvas: canvas.newCanvas,
        openCanvas: (id) => void canvas.openCanvas(id),
        openConversation: host.openConversation,
        openSearch: onOpenSearch,
        ...(offerOtherBoard ? { moveToOtherBoard } : {}),
        deleteCanvas: () => {
          void askConfirm(
            { message: `Delete “${canvas.title}”?`, detail: 'This cannot be undone.' },
            'Delete'
          ).then((confirmed) => {
            if (confirmed) canvas.deleteCanvas()
          })
        }
      })
    })
  }

  const openCanvasMenu = (e: React.MouseEvent): void => {
    const box = e.currentTarget.getBoundingClientRect()
    void canvas.refreshSessions().then((sessions) => {
      showHistoryMenu(box.left, box.bottom + 6, sessions)
    })
  }

  /* ---- What is on screen ---- */

  const stackRanks = useMemo(() => cardStackRanks(cards, stack), [cards, stack])

  // Faded while a search, or a term waiting for its rectangle, singles out other cards.
  const dimmedIds = useMemo((): ReadonlySet<string> => {
    const faded = (id: string): boolean =>
      placing ? placing.hostId !== id : searchMatches !== null && !searchMatches.has(id)
    return new Set(cards.map((card) => card.id).filter(faded))
  }, [cards, placing, searchMatches])

  const displayed = useMemo((): CanvasCard[] => {
    if (gesture?.type === 'drag') {
      const { dx, dy } = dragDelta
      return cards.map((card) =>
        gesture.ids.has(card.id)
          ? { ...card, rect: { ...card.rect, x: card.rect.x + dx, y: card.rect.y + dy } }
          : card
      )
    }
    if (gesture?.type === 'resize' && resizedRect) {
      const moved = new Map(resizeUpdates?.map((update) => [update.id, update.rect]))
      return cards.map((card) => {
        const rect = moved.get(card.id)
        return rect ? { ...card, rect } : card
      })
    }
    return cards
  }, [cards, dragDelta, gesture, resizedRect, resizeUpdates])

  const displayedFrames = useMemo(() => {
    if (gesture?.type === 'drag' && gesture.frameIds.size > 0) {
      const { dx, dy } = dragDelta
      return frames.map((frame) =>
        gesture.frameIds.has(frame.id)
          ? { ...frame, rect: { ...frame.rect, x: frame.rect.x + dx, y: frame.rect.y + dy } }
          : frame
      )
    }
    if (gesture?.type === 'frameResize' && resizedFrameRect) {
      return frames.map((frame) =>
        frame.id === gesture.id ? { ...frame, rect: resizedFrameRect } : frame
      )
    }
    return frames
  }, [dragDelta, frames, gesture, resizedFrameRect])

  // The cards whose history the one selected card would send.
  const pathIds = useMemo((): ReadonlySet<string> => {
    if (selectedIds.size !== 1) return new Set()
    return sessionAncestorIds(cards, [...selectedIds][0])
  }, [cards, selectedIds])

  const outlineRows = useMemo(
    () => (outlineOpen ? canvasOutline({ cards, frames }, turns) : []),
    [cards, frames, outlineOpen, turns]
  )
  const streamingIds = useMemo((): ReadonlySet<string> => {
    if (!outlineOpen) return new Set()
    const live = { turns, streamingTurnIds: canvas.streamingTurnIds }
    return new Set(
      cards.filter((card) => cardContent(card, live).status === 'streaming').map((card) => card.id)
    )
  }, [canvas.streamingTurnIds, cards, outlineOpen, turns])

  const draftParent = useMemo(
    () =>
      draft?.parentId === undefined
        ? undefined
        : displayed.find((card) => card.id === draft.parentId),
    [displayed, draft]
  )

  // A draft kept against its parent follows it as it grows or moves.
  const draftRect = useMemo(() => {
    if (!draft) return null
    if (resizedDraft) return resizedDraft.rect
    return draft.side && draftParent
      ? rectAgainst(draftParent.rect, draft.side, draft.rect)
      : draft.rect
  }, [draft, draftParent, resizedDraft])

  /** A passage's question is being written in the field over it. */
  const askingPassage = selection.expandPrompt !== null
  useEffect(() => {
    materialsDroppedRef.current = (items, point, joining) => {
      canvas.addMaterials(items)
      // Every request names them, so a question being written takes them along by itself.
      if (joining || hasDraftText() || askingPassage) return
      const rect = rectClearOf(
        rectCenteredAt(pointerInWorld(point), FREE_MESSAGE_SIZE),
        [...cardRects(cardsRef.current), ...(draftRect ? [draftRect] : [])],
        NEW_SESSION_GAP / 2
      )
      currentIdRef.current = canvas.ask(
        rect,
        dropQuestion(items),
        undefined,
        [],
        [],
        {},
        BOTH_AXES,
        true
      )
      select([])
    }
  }, [askingPassage, canvas, draftRect, hasDraftText, pointerInWorld, select])

  // Held over the composer, a card or a `+` links rather than moves.
  const overDraft =
    draftRect !== null &&
    (gesture?.type === 'extend' ||
      (gesture?.type === 'drag' && cards.some((card) => card.id === gesture.id))) &&
    containsPoint(draftRect, gesture.pointer)

  // The answer being continued and its composer, both when they fit; else the composer,
  // with the newest lines of the answer just above it, as in a chat.
  const followRect = useMemo((): CanvasRect | null => {
    if (!draftRect) return null
    if (!draftParent) return draftRect
    const both = unionRect(draftParent.rect, draftRect)
    return fitsOnScreen(both, viewport.zoom, surfaceBox) ? both : draftRect
  }, [draftParent, draftRect, surfaceBox, viewport.zoom])

  useEffect(() => {
    followRectRef.current = followRect
    if (!followRef.current || !followRect || gesture || surfaceBox.width === 0) return
    revealOnScreen(followRect)
  }, [followRect, gesture, revealOnScreen, surfaceBox.width])

  const draftHidden =
    draftRect !== null &&
    surfaceBox.width > 0 &&
    !rectsOverlap(draftRect, visibleWorldRect(viewport, surfaceBox))

  const submitDraft = (
    question: string,
    answerLength?: AnswerLength,
    pictures?: ImageAttachment[]
  ): void => {
    if (!draftRect) return
    const known = new Set(cards.map((card) => card.id))
    const inHistory = sessionCardIds(cards, draftParent?.id)
    const id = canvas.ask(
      draftRect,
      question,
      draftParent?.id,
      draft?.sourceIds,
      draft?.context?.filter((link) => known.has(link.from) && !inHistory.includes(link.from)),
      {},
      draft?.unfixed ?? {},
      draft?.centred === true,
      answerLength,
      pictures
    )
    currentIdRef.current = id
    select([])
    setDraft(null)
  }

  const cancelDraft = (): void => {
    const parentId = draftParent?.id
    setDraft(null)
    if (parentId !== undefined) focusCard(parentId)
  }

  const changeDraftParent = (parentId: string | undefined): void => {
    if (!draft || !draftRect) return
    // Choosing another session pins the rectangle where it stands now.
    setDraft({
      key: draft.key,
      rect: draftRect,
      ...(parentId !== undefined ? { parentId } : {}),
      sessions: draft.sessions,
      ...(draft.sourceIds ? { sourceIds: draft.sourceIds } : {}),
      ...(draft.context ? { context: draft.context } : {}),
      ...(draft.unfixed ? { unfixed: draft.unfixed } : {}),
      ...(draft.centred ? { centred: draft.centred } : {})
    })
  }

  const setDraftContextMode = (id: string, context: CanvasLinkContext): void => {
    setDraft(
      (prev) =>
        prev && {
          ...prev,
          context: prev.context?.map((link) =>
            draftLinkKey(link) === id ? { ...link, context } : link
          )
        }
    )
  }

  const removeDraftContext = (id: string): void => {
    setDraft(
      (prev) =>
        prev && { ...prev, context: prev.context?.filter((link) => draftLinkKey(link) !== id) }
    )
  }

  const startDraftResize = (e: React.PointerEvent): void => {
    if (e.button !== 0 || !draft || !draftRect) return
    const start = pointerInWorld(e)
    claimPress(e)
    setGesture({
      type: 'draftResize',
      side: draftParent ? draft.side : undefined,
      rect: draftRect,
      start,
      pointer: start
    })
  }

  const resizeDraftBy = (stepsW: number, stepsH: number): void => {
    if (!draft || !draftRect) return
    const side = draftParent ? draft.side : undefined
    const step = resizeKeyStep(viewportRef.current.zoom)
    const { rect } = resizeDraftRect(
      draftRect,
      side,
      { dw: stepsW * step, dh: stepsH * step },
      cardRects(displayed),
      0
    )
    setDraft(withDraftRect(draft, draftRect, rect))
    refollow()
  }

  const commitNoteDraft = (text: string): void => {
    if (!noteDraft) return
    setNoteDraft(null)
    if (text.trim() !== '') select([addNote(noteDraft.rect, text)])
  }

  const draftSessions = (draft?.sessions ?? []).flatMap((id) => {
    const card = cards.find((item) => item.id === id)
    if (!card) return []
    const content = cardContent(card, canvas)
    return [
      { id, label: content.question ? `${content.caption}: ${content.question}` : content.caption }
    ]
  })
  const parentStatus = draftParent ? cardContent(draftParent, canvas).status : undefined

  const draftOwnContext = useMemo(() => {
    const known = new Set(cards.map((card) => card.id))
    return (draft?.context ?? []).filter((link) => known.has(link.from))
  }, [cards, draft?.context])
  const draftInherited = useMemo(
    () =>
      sessionContextLinks(cards, links, draftParent?.id).filter((link) =>
        draftOwnContext.every((own) => draftLinkKey(own) !== draftLinkKey(link))
      ),
    [cards, draftOwnContext, draftParent?.id, links]
  )
  const draftContextSize = useMemo(() => {
    const all = [...draftOwnContext, ...draftInherited]
    if (all.length === 0) return { tokens: 0, clipped: false }
    const history = draftParent ? turnsThroughCard(cards, turns, draftParent.id) : []
    const { items, clipped } = contextExcerpts(cards, turns, all, history, draft?.sourceIds ?? [])
    return {
      tokens: items.reduce((sum, item) => sum + estimateTokens(item.text), 0),
      clipped
    }
  }, [cards, draft?.sourceIds, draftInherited, draftOwnContext, draftParent, turns])
  const draftChips = [
    ...draftOwnContext.map((link) => ({ link, inherited: false })),
    ...draftInherited.map((link) => ({ link, inherited: true }))
  ].flatMap(({ link, inherited }): CanvasDraftContext[] => {
    const card = cards.find((item) => item.id === link.from)
    if (!card) return []
    const content = cardContent(card, canvas)
    return [
      {
        id: draftLinkKey(link),
        label: link.quote
          ? `“${link.quote}”`
          : card.kind === 'note'
            ? card.text
            : (content.question ?? content.caption),
        // A note and a quoted passage are always sent as they are.
        context: card.kind === 'note' || link.quote ? undefined : link.context,
        inherited
      }
    ]
  })
  const contextStreaming = draftOwnContext.some((link) => {
    const card = cards.find((item) => item.id === link.from)
    return card !== undefined && cardContent(card, canvas).status === 'streaming'
  })
  const pickedIds = useMemo(
    () => new Set(draftOwnContext.map((link) => link.from)),
    [draftOwnContext]
  )
  const draftLinks =
    draftRect === null
      ? []
      : [
          ...draftOwnContext.flatMap((link) => {
            const from = displayed.find((card) => card.id === link.from)
            return from ? [{ id: draftLinkKey(link), from: from.rect, to: draftRect }] : []
          }),
          // Placed away from what it continues, nothing else shows that it does.
          ...(draftParent &&
          !continuationCandidates(draftRect, displayed).some((card) => card.id === draftParent.id)
            ? [{ id: `parent-${draftParent.id}`, from: draftParent.rect, to: draftRect }]
            : [])
        ]

  const drawing =
    gesture?.type === 'draw' ? drawnRect(gesture.what, gesture.start, gesture.end) : null
  const drawsAnswer = gesture?.type === 'draw' && gesture.what === 'answer'
  /**
   * What the rectangle holds below its question, unless a length was chosen for the answer going
   * there. A question not written yet counts as one line, as in the draft.
   */
  const drawWords =
    drawing &&
    drawsAnswer &&
    !(placing ? placing.answerLength : startingAnswerLength(preferences, undefined))
      ? `≈ ${estimateWords(besidePictures(drawing.rect, placing?.pictures?.length ?? 0), placing ? (placing.prompt?.length ?? 0) : 1, cardText())} words`
      : null
  const drawSessions =
    drawing && drawsAnswer && !placing && !drawing.refusal
      ? continuationCandidates(drawing.rect, cards)
      : []
  const drawContinues =
    gesture?.type === 'draw' && gesture.continues
      ? cards.find((card) => card.id === gesture.continues)
      : undefined
  const drawParent = drawContinues ?? drawSessions.at(0)
  const connectFromId =
    gesture?.type === 'connect' || gesture?.type === 'extend' ? gesture.from : null
  const connectToId = useMemo(() => {
    if (gesture?.type !== 'connect') return null
    const target = cardAtPoint(cards, gesture.pointer, stack)
    return target && target.id !== gesture.from ? target.id : null
  }, [cards, gesture, stack])
  const pendingConnector = useMemo(() => {
    if (drawContinues && drawing) return { from: drawContinues.rect, to: drawing.rect }
    if (gesture?.type === 'extend') {
      const from = cards.find((card) => card.id === gesture.from)
      if (!from) return null
      return {
        from: from.rect,
        to:
          overDraft && draftRect
            ? draftRect
            : { x: gesture.pointer.x, y: gesture.pointer.y, w: 1, h: 1 }
      }
    }
    if (gesture?.type !== 'connect') return null
    const from = cards.find((card) => card.id === gesture.from)
    if (!from) return null
    const to = cards.find((card) => card.id === connectToId)
    return {
      from: from.rect,
      to: to?.rect ?? { x: gesture.pointer.x, y: gesture.pointer.y, w: 1, h: 1 }
    }
  }, [cards, connectToId, draftRect, drawContinues, drawing, gesture, overDraft])
  const continuedId = drawing ? drawParent?.id : draftParent?.id
  const activeGuides =
    gesture?.type === 'drag'
      ? { x: dragDelta.guidesX, y: dragDelta.guidesY }
      : drawing
        ? { x: drawing.guidesX, y: drawing.guidesY }
        : resizedDraft
          ? { x: resizedDraft.guidesX, y: resizedDraft.guidesY }
          : { x: [] as number[], y: [] as number[] }

  const actions: CanvasCardActions = useMemo(
    () => ({
      onDragStart: handleDragStart,
      onResizeStart: handleResizeStart,
      onStop: stopCard,
      onRegenerate: handleRegenerate,
      onEdit: handleEdit,
      picturesRefused: canvas.picturesRefused,
      draftPictures,
      onDelete: handleDelete,
      onContinue: handleContinue,
      onContinueStart: handleContinueStart,
      onContextMenu: selection.handleContextMenu,
      onOpenExpansion: handleOpenExpansion,
      onGoToSource: goToSource,
      onCardKeyDown: handleCardKeyDown,
      onCardClick: handleCardClick,
      onCardMenu: handleCardMenu,
      onToggleCollapse: handleToggleCollapse,
      onRefit: canvas.requestFit,
      onGuidance: handleGuidance
    }),
    [
      canvas.picturesRefused,
      canvas.requestFit,
      draftPictures,
      handleGuidance,
      goToSource,
      handleCardClick,
      handleCardKeyDown,
      handleCardMenu,
      handleContinue,
      handleContinueStart,
      handleDelete,
      handleDragStart,
      handleEdit,
      handleOpenExpansion,
      handleRegenerate,
      handleResizeStart,
      handleToggleCollapse,
      selection.handleContextMenu,
      stopCard
    ]
  )

  const moved = dragDelta.dx !== 0 || dragDelta.dy !== 0
  // What the open outline covers, which the chrome centred on the board has to clear.
  const narrow =
    surfaceBox.width > 0 && surfaceBox.width - (outlineOpen ? OUTLINE_WIDTH : 0) < NARROW_VIEW_PX
  const surfaceClasses = [
    'canvas-surface',
    animating ? 'is-animating' : '',
    isDrawMode || tool === 'connect' ? 'is-drawing' : '',
    tool === 'hand' || spaceHeld || gesture?.type === 'pan' ? 'is-panning' : '',
    gesture?.type === 'pan' || (gesture?.type === 'drag' && moved) ? 'is-grabbing' : '',
    gesture?.type === 'resize' || gesture?.type === 'frameResize' ? 'is-resizing' : '',
    gesture?.type === 'draftResize'
      ? gesture.side === 'left' || gesture.side === 'top'
        ? 'is-resizing-across'
        : 'is-resizing'
      : '',
    linkingPassage ? 'is-picking' : '',
    placing ? 'is-placing' : '',
    overDraft && gesture?.type === 'drag' ? 'is-linking' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const showEmpty = cards.length === 0 && frames.length === 0 && !draft && !noteDraft && !drawing
  const message: CanvasNotice | null =
    notice ?? (selection.notice ? { text: selection.notice } : null)
  const toolHint =
    gesture?.type === 'extend'
      ? EXTEND_HINT
      : gesture?.type === 'draw' && gesture.unheld
        ? SIZE_HINT
        : placing || linkingPassage || gesture || showEmpty
          ? undefined
          : TOOL_HINTS[tool]

  const barItems = { cards, frames }
  const chosenCards = cards.filter((card) => selectedIds.has(card.id))
  const collapsibleCards = chosenCards.flatMap((card) => (card.kind === 'note' ? [] : [card]))
  const selectedFrameCount = frames.filter((frame) => selectedIds.has(frame.id)).length
  // Off while a title or label is being typed: it could be sitting right over the field.
  const showBar =
    selectedIds.size > 0 &&
    !gesture &&
    !placing &&
    !noteDraft &&
    !editingFrameId &&
    !editingLinkId &&
    !editingNoteId

  return (
    <ToolActivityContext.Provider value={canvas.toolActivity}>
      <div
        className={`canvas-view${narrow ? ' is-narrow' : ''}${outlineOpen ? ' has-outline' : ''}`}
      >
        <div
          ref={surfaceRef}
          className={surfaceClasses}
          onPointerDownCapture={handleSizingPress}
          onPointerDown={handleSurfaceDown}
          onMouseDown={handleSurfaceMouseDown}
          onPointerMove={handleSurfaceMove}
          onPointerUp={handleSurfaceUp}
          onPointerCancel={() => {
            rightDrag.onCancel()
            setGesture(null)
          }}
          onContextMenuCapture={rightDrag.onContextMenuCapture}
          onContextMenu={openPlaneMenu}
          onDragOver={materialsDrop.onDragOver}
          onDrop={materialsDrop.onDrop}
        >
          <div ref={worldRef} className={`canvas-world${animating ? ' is-animating' : ''}`}>
            {displayedFrames.map((frame) => (
              <CanvasFrameView
                key={frame.id}
                frame={frame}
                editing={editingFrameId === frame.id}
                selected={liveSelection.has(frame.id)}
                dragging={gesture?.type === 'drag' && gesture.frameIds.has(frame.id)}
                pulsing={pulseId === frame.id}
                dimmed={searchMatches !== null && !searchMatches.has(frame.id)}
                onDragStart={handleDragStart}
                onResizeStart={handleFrameResizeStart}
                onMenu={handleFrameMenu}
                onEdit={setEditingFrameId}
                onRename={renameFrame}
                onZoomTo={zoomToItem}
              />
            ))}
            {displayed.map((card) => {
              const dragging =
                (gesture?.type === 'drag' && gesture.ids.has(card.id)) ||
                (gesture?.type === 'resize' &&
                  (gesture.id === card.id ||
                    (resizeUpdates?.some((update) => update.id === card.id) ?? false)))
              const stackLevel = (stackRanks.get(card.id) ?? 0) + 1
              const dimmed = dimmedIds.has(card.id)
              if (card.kind === 'note') {
                return (
                  <CanvasNoteView
                    key={card.id}
                    card={card}
                    editing={editingNoteId === card.id}
                    selected={liveSelection.has(card.id)}
                    dragging={dragging}
                    stackLevel={stackLevel}
                    resizeCorner={resizeCorners.get(card.id) ?? 'bottom-right'}
                    pulsing={pulseId === card.id}
                    dimmed={dimmed}
                    continued={
                      connectFromId === card.id ||
                      connectToId === card.id ||
                      pickedIds.has(card.id) ||
                      (tool === 'connect' && !gesture && hoverCardId === card.id)
                    }
                    onDragStart={handleDragStart}
                    onResizeStart={handleResizeStart}
                    onClick={handleCardClick}
                    onKeyDown={handleCardKeyDown}
                    onMenu={handleCardMenu}
                    onEdit={setEditingNoteId}
                    onCommit={updateNote}
                  />
                )
              }
              return (
                <CanvasCardView
                  key={card.id}
                  card={card}
                  rect={card.rect}
                  {...cardContent(card, canvas)}
                  {...actions}
                  dragging={dragging}
                  handleRight={!continueHandleBlocked(card, 'right', displayed, stackRanks)}
                  handleBottom={!continueHandleBlocked(card, 'bottom', displayed, stackRanks)}
                  stackLevel={stackLevel}
                  resizeCorner={resizeCorners.get(card.id) ?? 'bottom-right'}
                  pulsing={pulseId === card.id}
                  dimmed={dimmed}
                  selected={liveSelection.has(card.id)}
                  onPath={pathIds.has(card.id)}
                  continued={
                    continuedId === card.id ||
                    connectFromId === card.id ||
                    connectToId === card.id ||
                    pickedIds.has(card.id) ||
                    (tool === 'connect' && !gesture && hoverCardId === card.id)
                  }
                  pulseTermId={pulseTerm?.cardId === card.id ? pulseTerm.expansionId : null}
                />
              )
            })}
            <CanvasLinks
              cards={displayed}
              links={links}
              stackRanks={stackRanks}
              surfaceRef={surfaceRef}
              dragging={gesture?.type === 'drag' || gesture?.type === 'resize'}
              selectedIds={liveSelection}
              dimmedIds={dimmedIds}
              editingLinkId={editingLinkId}
              pending={pendingConnector}
              draftLinks={draftLinks}
              onFollow={handleFollowLink}
              onFollowRelation={handleFollowRelation}
              onSelectLink={handleSelectLink}
              onLinkMenu={handleLinkMenu}
              onEditLink={setEditingLinkId}
              onLabelLink={labelLink}
            />
            {draft && draftRect ? (
              <CanvasDraft
                key={draft.key}
                draftKey={draft.key}
                typed={restoredTyped?.key === draft.key ? restoredTyped : undefined}
                onTyped={onTyped}
                rect={draftRect}
                // Settings may name a length for every new card (#183).
                initialAnswerLength={startingAnswerLength(preferences, undefined)}
                wordsHeld={(chars, pictures) =>
                  estimateWords(besidePictures(draftRect, pictures), Math.max(chars, 1), cardText())
                }
                pictures={draftPictures}
                picturesRefused={canvas.picturesRefused}
                hint="Drag a card or note here to link it"
                resize={{
                  corner: cornerName(draftGrowth(draftParent ? draft.side : undefined)),
                  onStart: startDraftResize
                }}
                held={
                  gesture?.type === 'draftResize' ||
                  gesture?.type === 'drag' ||
                  gesture?.type === 'resize'
                }
                sessions={draftSessions}
                parentId={draftParent?.id}
                sourceCount={draft.sourceIds?.length ?? 0}
                context={draftChips}
                contextTokens={draftContextSize.tokens}
                contextClipped={draftContextSize.clipped}
                linkTarget={overDraft}
                waiting={
                  parentStatus === 'streaming'
                    ? WAITING_PARENT
                    : parentStatus === 'failed'
                      ? FAILED_PARENT
                      : contextStreaming
                        ? WAITING_CONTEXT
                        : null
                }
                onPage={draftParent?.kind === 'page'}
                onParentChange={changeDraftParent}
                onActivity={refollow}
                onContextMode={setDraftContextMode}
                onContextRemove={removeDraftContext}
                onResizeBy={resizeDraftBy}
                onCancel={cancelDraft}
                onSubmit={submitDraft}
              />
            ) : null}
            {noteDraft ? (
              <CanvasNoteDraft
                key={noteDraft.key}
                rect={noteDraft.rect}
                onCancel={() => setNoteDraft(null)}
                onCommit={commitNoteDraft}
              />
            ) : null}
            {activeGuides.x.map((x) => (
              <span key={`x${x}`} className="canvas-guide canvas-guide--x" style={{ left: x }} />
            ))}
            {activeGuides.y.map((y) => (
              <span key={`y${y}`} className="canvas-guide canvas-guide--y" style={{ top: y }} />
            ))}
            {drawing && gesture?.type === 'draw' ? (
              <div
                className={`canvas-draw-rect${drawing.refusal ? ' is-invalid' : ''}`}
                style={{
                  transform: `translate(${drawing.rect.x}px, ${drawing.rect.y}px)`,
                  width: drawing.rect.w,
                  height: drawing.rect.h
                }}
              >
                <span className="canvas-draw-badge">
                  {drawsAnswer ? (drawWords ?? (placing ? 'Expansion' : 'Answer')) : ''}
                  {!drawsAnswer && gesture.what === 'note' ? 'Note' : ''}
                  {!drawsAnswer && gesture.what === 'frame' ? 'Frame' : ''}
                  {drawParent
                    ? drawSessions.length > 1
                      ? ` · continues the newest of ${drawSessions.length} sessions`
                      : ' · continues session'
                    : ''}
                </span>
              </div>
            ) : null}
            {gesture?.type === 'marquee' ? (
              <div
                className="canvas-marquee"
                style={(() => {
                  const box = rectFromPoints(gesture.start, gesture.end)
                  return {
                    transform: `translate(${box.x}px, ${box.y}px)`,
                    width: box.w,
                    height: box.h
                  }
                })()}
              />
            ) : null}
          </div>
          {showEmpty ? <CanvasEmpty /> : null}
        </div>

        <CanvasToolRail
          tool={placing ? 'answer' : tool}
          onTool={chooseTool}
          undoLabel={canvas.undoLabel}
          redoLabel={canvas.redoLabel}
          onUndo={() => handleUndo(undo)}
          onRedo={() => handleUndo(redo)}
          outlineOpen={outlineOpen}
          onToggleOutline={() => (outlineOpen ? setOutlineOpen(false) : openOutline())}
        />

        {outlineOpen ? (
          <CanvasOutline
            noun={canvas.noun}
            rows={outlineRows}
            selectedIds={selectedIds}
            streamingIds={streamingIds}
            focusRequest={outlineFocus}
            onSearchMatches={setSearchMatches}
            onGoTo={goToItem}
            onClose={() => setOutlineOpen(false)}
          />
        ) : null}

        <CanvasTitleBar
          noun={canvas.noun}
          title={canvas.title}
          empty={cards.length === 0 && frames.length === 0}
          exportState={exportState}
          extras={toolbarExtras}
          onRename={canvas.rename}
          onOpenHistory={openCanvasMenu}
          onNew={canvas.newCanvas}
          onExport={() => void handleExport()}
        />

        {minimapOpen && cards.length + frames.length > 0 ? (
          <CanvasMinimap
            ref={minimapRef}
            cards={displayed}
            frames={displayedFrames}
            selectedIds={liveSelection}
            size={surfaceBox}
            viewportRef={viewportRef}
            onNavigate={navigateFromMinimap}
          />
        ) : null}

        <CanvasZoomBar
          zoomValueRef={zoomValueRef}
          viewportRef={viewportRef}
          minimapOpen={minimapOpen}
          helpOpen={helpOpen}
          onZoomBy={zoomBy}
          onShowEverything={showEverything}
          onToggleMinimap={toggleMinimap}
          onToggleHelp={() => setHelpOpen((open) => !open)}
        />

        {helpOpen ? (
          <CanvasShortcuts
            onClose={() => setHelpOpen(false)}
            transform={host.transform !== undefined}
          />
        ) : null}

        {confirming ? <ConfirmDialog request={confirming} onDone={finishConfirm} /> : null}

        <div className="canvas-bottom">
          <CanvasHint
            message={message}
            placing={placing}
            linkingPassage={linkingPassage !== null}
            toolHint={toolHint}
            onUndo={() => {
              clearNotice()
              handleUndo(undo)
            }}
          />
          {draftHidden ? (
            <button
              type="button"
              className="canvas-jump"
              title="Bring your question box back into view (Enter)"
              onClick={() => {
                refollow()
                surfaceRef.current
                  ?.querySelector<HTMLTextAreaElement>('[data-canvas-draft] textarea')
                  ?.focus({ preventScroll: true })
              }}
            >
              Back to your question
            </button>
          ) : null}
          {showBar ? (
            <CanvasSelectionBar
              count={selectedIds.size}
              colorable={chosenCards.length + selectedFrameCount > 0}
              color={sharedColor(barItems, selectedIds)}
              askable={chosenCards.length + selectedFrameCount > 0}
              connectable={chosenCards.length === 2 && selectedIds.size === 2}
              collapsible={collapsibleCards.length > 0}
              collapsed={collapsibleCards.every((card) => card.collapsedFrom !== undefined)}
              blocks={selectionBlockCount(barItems, selectedIds)}
              linkOnly={
                selectedIds.size === 1 && chosenCards.length === 0 && selectedFrameCount === 0
              }
              onAsk={askAboutSelection}
              onColor={(color) => setColor(selectedIds, color)}
              onAlign={(edge) =>
                applyArrangement('Align', alignSelection(barItems, selectedIds, edge))
              }
              onDistribute={(axis) =>
                applyArrangement('Space evenly', distributeSelection(barItems, selectedIds, axis))
              }
              onTidy={() => applyTidy(tidySelection({ ...barItems, links }, selectedIds))}
              onConnect={() => {
                const [from, to] = chosenCards
                const id = addLink(from.id, to.id)
                if (id !== null) {
                  select([id])
                  setEditingLinkId(id)
                }
              }}
              onCollapse={() => handleCollapse(selectedIds)}
              onFrame={() => frameSelection(selectedIds)}
              onDuplicate={() => handleDuplicate(selectedIds)}
              onCopy={() => handleCopy(selectedIds)}
              onZoom={zoomToSelection}
              onDelete={() => deleteItems(selectedIds)}
              onLabelLink={() => setEditingLinkId([...selectedIds][0])}
              onReverseLink={() => reverseLink([...selectedIds][0])}
            />
          ) : null}
          <MaterialChips
            className="canvas-materials"
            items={canvas.materials}
            onRemove={canvas.removeMaterial}
          />
        </div>

        <ContextMenu
          state={selection.ctxMenu ?? listMenu}
          onClose={() => {
            selection.closeContextMenu()
            setListMenu(null)
          }}
        />
        <ExpandPrompt state={selection.expandPrompt} onClose={selection.closeExpandPrompt} />
        <ExpandSelectionBar state={selection.selectionBar} />
      </div>
    </ToolActivityContext.Provider>
  )
}

/** Remounts the board per canvas, so a half-drawn rectangle never carries over. */
function FreeCanvasView(props: CanvasViewProps): React.JSX.Element {
  const { canvas } = props
  const { ensureLoaded, loaded, canvasId } = canvas
  useEffect(() => {
    ensureLoaded()
  }, [ensureLoaded])
  if (!loaded) return <div className="canvas-view" />
  return <FreeBoard key={canvasId} {...props} />
}

export default FreeCanvasView
