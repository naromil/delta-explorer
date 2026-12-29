import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  CanvasCard,
  CanvasExpansionSide,
  CanvasLinkContext,
  CanvasPoint,
  CanvasRect
} from '@delta/core/canvas'
import {
  BOTH_AXES,
  CANVAS_COLORS,
  DEFAULT_EXPANSION_SIZE,
  DEFAULT_MESSAGE_SIZE,
  DEFAULT_NOTE_SIZE,
  cascadeCardIds,
  cardWidthForAnswerLength,
  defaultAnswerLengthForWidth,
  gridSpacing,
  openCardSize,
  screenToWorld,
  sessionCardIds,
  steppedCardWidth,
  turnsThroughCard,
  QUOTE_TEXT_LIMIT
} from '@delta/core/canvas'
import { canvasOutline } from '@delta/core/canvas-outline'
import { selectedCards, selectionMarkdown } from '@delta/core/canvas-selection'
import type { CanvasContextLink } from '@delta/core/canvas-context'
import { contextExcerpts, sessionContextLinks } from '@delta/core/canvas-context'
import { guidanceCardRect } from '@delta/core/canvas-spawn'
import { estimateTokens } from '@delta/core/context-budget'
import type { LinearItem } from '@delta/core/linear-canvas'
import {
  LINEAR_DRAFT_ID,
  besideStep,
  OVER_GAP,
  expansionSide,
  numberedSides,
  openingSide
} from '@delta/core/linear-canvas'
import { isSideCard, upstreamOf } from '@delta/core/main-thread'
import type { GuidanceMark } from '@delta/core/rich-text'
import { findExpansionInTurns, highlightAt, isHighlighted } from '@delta/core/rich-text'
import type { ExpansionRange } from '@delta/core/rich-text'
import { visualExpansionIds } from '@delta/core/visual-answer'
import type { NoteReply } from '@delta/core/note-replies'
import { HighlightNotesContext } from './highlight-notes'
import type { HighlightNotesValue } from './highlight-notes'
import ContextMenu from '../conversation/ContextMenu'
import type { ContextMenuItem, ContextMenuState } from '../conversation/ContextMenu'
import ExpandPrompt from '../conversation/ExpandPrompt'
import type { ExpandUnder } from '../conversation/ExpandPrompt'
import ExpandSelectionBar from '../conversation/ExpandSelectionBar'
import { ToolActivityContext } from '../lib/tool-activity'
import { useExpansionContextMenu } from '../conversation/useExpansionContextMenu'
import type { ExpandRequest, SelectedPassage } from '../conversation/useExpansionContextMenu'
import { isEditableTarget } from '../lib/editable'
import { guidanceTarget } from '../lib/guidance'
import type { GuidanceAction } from '../conversation/useGuidanceHover'
import type { ConversationMeta, Turn } from '@delta/core/conversation'
import type { ViewportMotion } from '../lib/viewport-motion'
import { createViewportMotion } from '../lib/viewport-motion'
import CanvasCardView from './CanvasCardView'
import { CanvasEmpty, CanvasHint, CanvasTitleBar, CanvasViewBar } from './CanvasChrome'
import type { CanvasExportState } from './CanvasChrome'
import type { CanvasCardActions } from './CanvasCardView'
import type { CanvasDraftContext } from './CanvasDraft'
import CanvasDraft from './CanvasDraft'
import { useComposers } from './kept-drafts'
import CanvasLinks from './CanvasLinks'
import CanvasNoteView, { CanvasNoteDraft } from './CanvasNoteView'
import CanvasOutline from './CanvasOutline'
import CanvasShortcuts from './CanvasShortcuts'
import CanvasTreeView from './CanvasTreeView'
import ConfirmDialog from '../conversation/ConfirmDialog'
import type { ConfirmRequest } from '../conversation/ConfirmDialog'
import {
  cascadeConfirmation,
  cardHeightAt,
  deletedNotice,
  dependentsPhrase,
  releaseFocus
} from './board-helpers'
import { cardContent } from './card-content'
import { cardsToDraw, keptCards, nextToDraw } from './card-memo'
import {
  cardMenuItems,
  historyMenuItems,
  linkMenuItems,
  planeMenuItems,
  widthMenuItems
} from './canvas-menus'
import { useFocusOnPlane, useWheelOnPlane } from './useBoardSurface'
import { useBoardNavigation } from './useBoardNavigation'
import { useBoardNotice } from './useBoardNotice'
import type { ViewAim } from './reading-position'
import {
  cardAtMiddle,
  jumpView,
  readerShift,
  revealView,
  scrolledView,
  viewFor
} from './reading-position'
import { handleReadingKey, useCanvasKeyboard } from './useCanvasKeyboard'
import { useBesideDrag } from './useBesideDrag'
import { useLinearView } from './useLinearView'
import { useUiHost } from '../host'
import { useBoardPreferences } from '../lib/board-preferences'
import { startingAnswerLength } from '@delta/core/board-preferences'
import { useMaterialsDrop } from '../lib/materials-drop'
import type { DropPoint } from '../lib/materials-drop'
import type { BoardFiles } from '../lib/draft-pictures'
import { useDraftPictures } from '../lib/draft-pictures'
import MaterialChips from '../conversation/MaterialChips'
import type { MaterialRef } from '@delta/core/materials'
import { dropQuestion } from '@delta/core/materials'

import type { Canvas, CanvasNotice, Draft } from './board-model'
import {
  DOUBLE_PRESS_MS,
  draftLinkKey,
  EXPORT_SAVED_MS,
  FAILED_PARENT,
  NARROW_VIEW_PX,
  NO_CONTINUE_FAILED,
  OUTLINE_WIDTH,
  EXPAND_DRAFT_HEIGHT,
  PASSAGE_ANOTHER,
  PASSAGE_NO_TARGET,
  PASSAGE_SOURCE_GONE,
  VIEWPORT_TRANSITION_MS,
  WAITING_CONTEXT,
  WAITING_PARENT
} from './board-model'

/** A right click, or the Menu key's stand-in for one: where the menu opens and what was under it. */
interface MenuEvent {
  clientX: number
  clientY: number
  target?: EventTarget | null
  preventDefault?: () => void
  stopPropagation?: () => void
}

/** How far inside a card or connection the Menu key opens its menu, in screen pixels. */
const MENU_KEY_INSET = 12
/** The composer's height before it is sent; the answer then sizes the card. */
const DRAFT_HEIGHT = 220
/** Kept clear at either side of the view when the titles beside the thread are shown whole. */
const SIDE_EDGE = 16
/** How much of the view PgUp and PgDn move. */
const PAGE_SHARE = 0.85
/** How far ↑/↓ scroll the view, about two lines of an answer (T113). */
const LINE_STEP = 56
/** The cards whose titles the tree view asks for at once, at most. */
const TREE_TITLE_LIMIT = 24
/** The line of an expansion's term, just above where the expansion starts. */
const TERM_LINE = 60
/** Beside the buttons of an empty board's composer: the one thing a plain chat does not do. */
const FIRST_QUESTION_HINT = 'Select words in an answer and press Ctrl+E to expand them.'
/** The keys 1 to 9 each open one expansion; later ones are reached with Tab. */
const EXPANSION_KEYS = 9
/** How long the tree view takes to ease out (`.canvas-tree` in `canvas.css`). */
const TREE_LEAVE_MS = 260
/** Cards read before the main card, for Alt+Left. */
const READ_HISTORY_LIMIT = 50
/** How long the board rests before it draws an answer not read yet; longer than its ease. */
const DRAW_AHEAD_MS = 300
/** What a card kept drawn but off the board is given (`keptCards`); nothing of it is seen. */
const PARKED: LinearItem = {
  rect: { x: 0, y: 0, w: 0, h: 0 },
  face: 'full',
  role: 'thread',
  hidden: 0
}

export interface CanvasViewProps {
  canvas: Canvas
  /** "Search conversations…" at the top of the history menu; left out where there is no search. */
  onOpenSearch?: () => void
  /** Buttons after New and Export, such as the extension overlay's Open in tab and close. */
  toolbarExtras?: React.ReactNode
  /** Items after "New canvas" in the history menu, before search. */
  historyExtras?: ContextMenuItem[]
  /** Esc with nothing left to cancel. */
  onEscapeIdle?: () => void
  /** The history menu moves it to the other board (T100); only where the app shows both. */
  offerOtherBoard?: boolean
  /**
   * Brings an expansion's card into view once `canvasId` is the open canvas (the desktop's
   * Explored view opens a term there, as a chat opens at the term). A new `key` asks again.
   */
  focusExpansion?: { canvasId: string; expansionId: number; key: number } | null
}

/** The dashed place a title being dragged will take when it is let go. */
/** Notes are sized by hand and a page keeps its own width; answers step through the presets. */
const hasWidth = (card: CanvasCard): boolean => card.kind !== 'note' && card.kind !== 'page'

function slotStyle(item: LinearItem | undefined): React.CSSProperties {
  if (!item) return { display: 'none' }
  const { x, y, w, h } = item.rect
  return { transform: `translate(${x}px, ${y}px)`, width: w, height: h }
}

/** The words a card is known by in a list: its title, else its question, or a note's text. */
function cardLabel(card: CanvasCard, canvas: Canvas): string {
  if (card.kind === 'note') return card.text.replace(/\s+/g, ' ').trim() || 'Note'
  const content = cardContent(card, canvas)
  return content.title || content.question || content.caption || 'Untitled'
}

/**
 * The linear canvas (T89, *Convenient Interaction of Canvas*): the main thread runs down one
 * centred column, the main card held in the middle of the view; what branches or expands from it
 * stands beside it as titles (`useLinearView`, `linearLayout`). Nothing is placed by hand: cards
 * are added by key or by `+`, read with ↑/↓ and ←/→, and zooming out is the tree view.
 */
function CanvasBoard({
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
  const { expansionWidth, defaultLength } = preferences
  const { cards, links, viewport, turns, setViewport, moveItems } = canvas
  const surfaceRef = useRef<HTMLDivElement>(null)
  const composers = useComposers<Draft>(canvas.canvasId)
  const { draft, draftRef, setDraft } = composers
  const { close: closeDraft, leave: leaveDraft, resume: resumeDraft } = composers
  const { nextKey, hasText: hasDraftText } = composers
  /** A passage chosen with Link…, waiting for a click on the card that receives it. */
  const [linkingPassage, setLinkingPassage] = useState<{ from: string; quote: string } | null>(null)
  const { notice, showNotice, clearNotice } = useBoardNotice()
  /*
   * Files and folders dragged in from the desktop belong to this canvas, and a card starts
   * reading them at once, with no step after the drop (T77, #144-#146).
   */
  const materialsDroppedRef = useRef<(items: MaterialRef[], joining: boolean) => void>(() => {})
  const onMaterialsDropped = useCallback(
    (items: MaterialRef[], _point: DropPoint, joining: boolean): void =>
      materialsDroppedRef.current(items, joining),
    []
  )
  /* Pictures go with the question being written, or start one (T147). */
  const draftPictures = useDraftPictures()
  const picturesDroppedRef = useRef<(files: File[]) => void>(() => {})
  const onPicturesDropped = useCallback(
    (files: File[]): void => picturesDroppedRef.current(files),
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
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [outlineFocus, setOutlineFocus] = useState(0)
  const [searchMatches, setSearchMatches] = useState<ReadonlySet<string> | null>(null)
  const outlineOpenRef = useRef(outlineOpen)
  useEffect(() => {
    outlineOpenRef.current = outlineOpen
  }, [outlineOpen])
  /** Leaving, it is still drawn while it eases back to the cards. */
  const [tree, setTree] = useState<'closed' | 'open' | 'leaving'>('closed')
  const treeOpen = tree === 'open'
  /** Back to the cards, and to a question being written if one is open. */
  const closeTree = useCallback((): void => {
    setTree((now) => (now === 'open' ? 'leaving' : now))
    requestAnimationFrame(() =>
      surfaceRef.current
        ?.querySelector<HTMLElement>('.canvas-expand-draft textarea, [data-canvas-draft] textarea')
        ?.focus({ preventScroll: true })
    )
  }, [])
  useEffect(() => {
    if (tree !== 'leaving') return
    const timer = window.setTimeout(() => setTree('closed'), TREE_LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [tree])
  const [animating, setAnimating] = useState(false)
  const [listMenu, setListMenu] = useState<ContextMenuState | null>(null)
  const [exportState, setExportState] = useState<CanvasExportState>('idle')
  const [helpOpen, setHelpOpen] = useState(false)
  /** The one confirmation on screen, answered by `finishConfirm`. */
  const [confirming, setConfirming] = useState<ConfirmRequest | null>(null)
  const confirmingRef = useRef<ConfirmRequest | null>(null)
  const [surfaceBox, setSurfaceBox] = useState({ width: 0, height: 0 })
  /** The card Enter replies to when no card has focus: the last one touched or asked. */
  const currentIdRef = useRef<string | null>(null)
  /* The Menu key's handler is made after the keyboard hook, so the hook reaches it through here. */
  const menuFromKeysRef = useRef<() => void>(() => {})
  /**
   * While true, the view keeps the open composer on screen as it and the card above it grow.
   * Moving the view by hand lets go. An answer being written is never followed: its card starts
   * high enough to have room, and scrolling on is the reader's (T96).
   */
  const followRef = useRef(true)
  const animationTimerRef = useRef<number | null>(null)
  const exportTimerRef = useRef<number | null>(null)
  const lastPressRef = useRef<{ key: string; at: number } | null>(null)
  const lastCopyRef = useRef<string | null>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const motionRef = useRef<ViewportMotion | null>(null)
  const viewportRef = useRef(viewport)
  /** True while the view rests where the reader scrolled it, so the selection follows (T124). */
  const handScrolledRef = useRef(false)
  /** The main card the selection moved to by a scroll, which asks nothing of the view. */
  const scrolledToRef = useRef<string | null>(null)

  /* ---- The linear layout ---- */

  const draftShape = useMemo(
    () =>
      draft
        ? {
            ...(draft.parentId !== undefined ? { parentId: draft.parentId } : {}),
            w: draft.rect.w,
            h: draft.rect.h
          }
        : null,
    [draft]
  )
  const { addLink, moveBeside } = canvas
  const drag = useBesideDrag(cards, viewportRef, surfaceRef, moveBeside)
  const room =
    surfaceBox.width > 0
      ? surfaceBox.width - (outlineOpen ? OUTLINE_WIDTH : 0) - SIDE_EDGE * 2
      : undefined
  // Turns change with every chunk; the layout only when a card becomes a visual or stops being one.
  const visualKey = useMemo(() => {
    const ids = visualExpansionIds(turns)
    return cards
      .filter((card) => card.kind === 'expansion' && ids.has(card.expansionId))
      .map((card) => card.id)
      .join(' ')
  }, [cards, turns])
  const visuals = useMemo(() => new Set(visualKey.split(' ')), [visualKey])
  const linear = useLinearView(drag.cards, draftShape, surfaceRef, visuals, room)
  const { layout, anchors, mainId, viewCards, setMain, toggleFold } = linear
  const { trackLayout, dragEnded, start: startDrag } = drag
  useLayoutEffect(() => trackLayout(layout), [layout, trackLayout])

  const cardsRef = useRef(cards)
  const viewCardsRef = useRef(viewCards)
  const linksRef = useRef(links)
  const selectedRef = useRef(selectedIds)
  const mainRef = useRef(mainId)
  const layoutRef = useRef(layout)
  const roomRef = useRef(room)
  useLayoutEffect(() => {
    roomRef.current = room
    cardsRef.current = cards
    viewCardsRef.current = viewCards
    linksRef.current = links
    selectedRef.current = selectedIds
    mainRef.current = mainId
    layoutRef.current = layout
  }, [cards, layout, links, mainId, selectedIds, viewCards])

  /* ---- The plane: it only ever moves up and down, at 100% ---- */

  const paintViewport = useCallback((next: { x: number; y: number; zoom: number }): void => {
    viewportRef.current = next
    const { x, y } = next
    const grid = gridSpacing(1)
    if (worldRef.current) worldRef.current.style.transform = `translate(${x}px, ${y}px)`
    if (surfaceRef.current) {
      surfaceRef.current.style.backgroundSize = `${grid}px ${grid}px`
      surfaceRef.current.style.backgroundPosition = `${x}px ${y}px`
    }
  }, [])

  // The plane's position is never a React style prop: frames in motion are written
  // directly, and React's diff would skip a viewport equal to the one it last rendered.
  useLayoutEffect(() => {
    paintViewport(viewport)
    worldRef.current?.style.setProperty('--canvas-zoom', '1')
  }, [paintViewport, viewport])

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

  /** Eases to a view; the wheel and paging go through `motionRef` instead. */
  const glideTo = useCallback(
    (next: { x: number; y: number }): void => {
      motionRef.current?.settle()
      const current = viewportRef.current
      if (Math.abs(current.x - next.x) < 0.5 && Math.abs(current.y - next.y) < 0.5) return
      handScrolledRef.current = false
      setAnimating(true)
      const target = { x: next.x, y: next.y, zoom: 1 }
      setViewport(target)
      // Read at once by whatever moves the view next in this frame, before the target is painted.
      viewportRef.current = target
      if (animationTimerRef.current !== null) window.clearTimeout(animationTimerRef.current)
      animationTimerRef.current = window.setTimeout(
        () => setAnimating(false),
        VIEWPORT_TRANSITION_MS
      )
    },
    [setViewport]
  )

  /** Puts the view somewhere at once, where easing would show the cards sliding in. */
  const placeAt = useCallback(
    (next: { x: number; y: number }): void => {
      motionRef.current?.settle()
      handScrolledRef.current = false
      const view = { x: next.x, y: next.y, zoom: 1 }
      paintViewport(view)
      setViewport(view)
    },
    [paintViewport, setViewport]
  )

  const pointerInWorld = useCallback((e: { clientX: number; clientY: number }): CanvasPoint => {
    const box = surfaceRef.current?.getBoundingClientRect()
    return screenToWorld(viewportRef.current, {
      x: e.clientX - (box?.left ?? 0),
      y: e.clientY - (box?.top ?? 0)
    })
  }, [])

  // How far the layout reaches either side of the column's middle: all of it, and what is shown
  // whole on the layer being read, which comes first when the view has no room for both.
  const extents = useMemo(() => {
    const items = [...layout.items.values()]
    const reach = (rects: CanvasRect[]): { left: number; right: number } | null => {
      const all = layout.draft ? [...rects, layout.draft] : rects
      if (all.length === 0) return null
      return {
        left: Math.min(...all.map((rect) => rect.x)),
        right: Math.max(...all.map((rect) => rect.x + rect.w))
      }
    }
    const whole = items.filter((item) => item.face === 'full' && !item.behind)
    const column = whole.filter((item) => item.role === 'main' || item.role === 'thread')
    return {
      all: reach(items.map((item) => item.rect)),
      whole: reach(whole.map((item) => item.rect)),
      column: reach(column.map((item) => item.rect))
    }
  }, [layout])

  /**
   * Where the column's middle stands across the view: the middle of what the outline leaves open,
   * moved only as far as it takes to show the titles beside the thread when the view is narrow.
   * Where even a visual shown whole on one side does not fit, the column gives it all the room
   * the cards being read leave.
   */
  const columnCentre = useCallback((): number => {
    const { width } = surfaceSize()
    const left = outlineOpenRef.current ? OUTLINE_WIDTH : 0
    const centre = left + (width - left) / 2
    const { all, whole, column } = extents
    const extent = [all, whole].find(
      (item) => item !== null && item.right - item.left <= width - left - SIDE_EDGE * 2
    )
    const lowest = left + SIDE_EDGE - ((extent ?? whole)?.left ?? 0)
    const highest = width - SIDE_EDGE - ((extent ?? whole)?.right ?? 0)
    if (extent) return Math.min(Math.max(centre, lowest), highest)
    if (!whole || !column) return centre
    if (whole.left < column.left && whole.right === column.right) return Math.max(centre, highest)
    if (whole.right > column.right && whole.left === column.left) return Math.min(centre, lowest)
    return centre
  }, [extents, surfaceSize])

  /** The smallest move up or down that brings a rectangle on screen; none when it is. */
  const revealOnScreen = useCallback(
    (rect: Pick<CanvasRect, 'y' | 'h'>): void => {
      const { height } = surfaceSize()
      glideTo({ x: columnCentre(), y: revealView(rect, viewportRef.current.y, height) })
    },
    [columnCentre, glideTo, surfaceSize]
  )

  /** A scroll by hand, held to the cards: an empty canvas, or one end of it, goes no further. */
  const scrollBy = useCallback(
    (dy: number): void => {
      const { height } = surfaceSize()
      const { items, draft: draftRect } = layoutRef.current
      const spans = [...items.values()].map((item) => item.rect)
      if (draftRect) spans.push(draftRect)
      handScrolledRef.current = true
      motionRef.current?.steer((view) => ({
        ...view,
        y: scrolledView(view.y, view.y + dy, spans, height)
      }))
    },
    [surfaceSize]
  )

  /* ---- Choosing what is read ---- */

  const backRef = useRef<string[]>([])
  const forwardRef = useRef<string[]>([])

  /** What the next main card asks of the view, until the layout has drawn it. */
  const aimRef = useRef<{ id: string; aim: ViewAim; line?: CanvasRect } | null>(null)
  const aimAt = useCallback(
    (id: string, aim: ViewAim, line?: CanvasRect): void => {
      const item = layoutRef.current.items.get(id)
      if (id === mainRef.current && item) {
        const { height } = surfaceSize()
        const view = viewportRef.current.y
        const y = line ? revealView(line, view, height) : viewFor(aim, item.rect, view, height)
        glideTo({ x: columnCentre(), y })
        return
      }
      aimRef.current = { id, aim, ...(line ? { line } : {}) }
    },
    [columnCentre, glideTo, surfaceSize]
  )

  /** The composer stands under the card it continues, so reading one it hides leaves it there. */
  const leaveDraftFor = useCallback(
    (id: string): void => {
      if (draftRef.current && !layoutRef.current.thread.includes(id)) leaveDraft()
    },
    [draftRef, leaveDraft]
  )

  /**
   * Selects one card, which becomes the main card; links select without moving anything. `aim` is
   * what the view does about it: a card already open stays where it is unless it was jumped to.
   */
  const select = useCallback(
    (ids: Iterable<string>, aim?: ViewAim): void => {
      const next = new Set(ids)
      selectedRef.current = next
      scrolledToRef.current = null
      setSelectedIds(next)
      const only = next.size === 1 ? [...next][0] : undefined
      // A card just asked is not in the list yet, so only a connection is told apart.
      if (only === undefined || linksRef.current.some((link) => link.id === only)) return
      currentIdRef.current = only
      leaveDraftFor(only)
      const previous = mainRef.current
      if (previous !== null && previous !== only) {
        backRef.current = [...backRef.current, previous].slice(-READ_HISTORY_LIMIT)
        forwardRef.current = []
      }
      const title = layoutRef.current.items.get(only)?.face !== 'full'
      aimAt(only, aim ?? (title ? 'open' : 'stay'))
      setMain(only)
    },
    [aimAt, leaveDraftFor, setMain]
  )

  // Undo, a cascade or a canvas load can take away what was selected.
  useEffect(() => {
    const known = new Set([...cards.map((card) => card.id), ...links.map((link) => link.id)])
    const kept = [...selectedRef.current].filter((id) => known.has(id))
    if (kept.length !== selectedRef.current.size) {
      selectedRef.current = new Set(kept)
      setSelectedIds(new Set(kept))
    }
  }, [cards, links])

  /*
   * The text under the reader's eyes stays where it is (T96: "moving the view disturbs the flow"):
   * whatever the layout does around it, the view moves with the card in the middle of the view.
   * Only then does the main card ask for anything, and one that came on by itself (the card
   * read was deleted, or undone) asks only not to be off screen.
   */
  const placedRef = useRef<{ mainId: string; layout: typeof layout } | null>(null)
  useLayoutEffect(() => {
    const item = mainId === null ? undefined : layout.items.get(mainId)
    if (!item || mainId === null || surfaceBox.width === 0 || treeOpen) return
    const placed = placedRef.current
    placedRef.current = { mainId, layout }
    const { height } = surfaceBox
    if (!placed) {
      aimRef.current = null
      placeAt({ x: columnCentre(), y: jumpView(item.rect, height) })
      return
    }
    const shift = readerShift(placed.layout.items, layout.items, viewportRef.current.y, height)
    if (shift !== 0) {
      motionRef.current?.settle()
      placeAt({ x: viewportRef.current.x, y: viewportRef.current.y - shift })
    }
    const asked = aimRef.current?.id === mainId ? aimRef.current : null
    if (!asked && placed.mainId === mainId) return
    if (!asked && scrolledToRef.current === mainId) return
    aimRef.current = null
    const view = viewportRef.current.y
    const y = asked?.line
      ? revealView({ ...asked.line, y: asked.line.y + shift }, view, height)
      : viewFor(asked?.aim ?? 'stay', item.rect, view, height)
    glideTo({ x: columnCentre(), y })
  }, [columnCentre, glideTo, layout, mainId, placeAt, surfaceBox, treeOpen])

  /*
   * The selection follows the reader's scroll (T124): once the view rests where they scrolled it,
   * the card under the middle of the view becomes the one selected and read, and keeps the focus
   * if a card had it. The view itself does not move for it. Not while text is selected (the arrows
   * belong to it), a composer is open, or the tree is shown.
   */
  useEffect(() => {
    if (!handScrolledRef.current || treeOpen || draftRef.current) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed) return
    const { height } = surfaceSize()
    const { thread, items } = layoutRef.current
    const id = cardAtMiddle(thread, items, viewport.y, height)
    if (id === null || id === mainRef.current) return
    scrolledToRef.current = id
    currentIdRef.current = id
    selectedRef.current = new Set([id])
    setSelectedIds(new Set([id]))
    setMain(id)
    const surface = surfaceRef.current
    const focused = document.activeElement
    if (!surface || !(focused instanceof HTMLElement) || !surface.contains(focused)) return
    if (!focused.matches('[data-canvas-card]')) return
    requestAnimationFrame(() => {
      surface
        .querySelector<HTMLElement>(`[data-canvas-card="${CSS.escape(id)}"]`)
        ?.focus({ preventScroll: true })
    })
  }, [draftRef, setMain, surfaceSize, treeOpen, viewport])

  const recentre = useCallback((): void => {
    if (mainRef.current !== null) aimAt(mainRef.current, 'jump')
  }, [aimAt])

  // A width the outline or the window changed: the column moves back to the middle.
  useEffect(() => {
    if (surfaceBox.width === 0) return
    const view = viewportRef.current
    const x = columnCentre()
    if (Math.abs(view.x - x) <= 0.5) return
    // An empty canvas just opened has nothing on it to ease.
    if (placedRef.current === null && layoutRef.current.draft === null) placeAt({ x, y: view.y })
    else glideTo({ x, y: view.y })
  }, [columnCentre, glideTo, placeAt, surfaceBox.width])

  /* ---- Navigation ---- */

  /** Back from an expansion: its card stays as it was, with the term's line on screen. */
  const showTermOf = useCallback(
    (expansionId: string, hostId: string): void => {
      const rect = layoutRef.current.items.get(expansionId)?.rect
      if (rect) aimAt(hostId, 'stay', { ...rect, y: rect.y - TERM_LINE, h: TERM_LINE })
    },
    [aimAt]
  )

  const {
    pulseId,
    pulseTerm,
    focusCard,
    goToSource,
    handleOpenExpansion,
    handleFollowLink,
    handleFollowRelation,
    goToItem
  } = useBoardNavigation({
    surfaceRef,
    cardsRef,
    viewCardsRef,
    pointerInWorld,
    select,
    showTermOf
  })

  const travelHistory = useCallback(
    (direction: 'back' | 'forward'): void => {
      const [from, to] = direction === 'back' ? [backRef, forwardRef] : [forwardRef, backRef]
      const known = (id: string): boolean => cardsRef.current.some((card) => card.id === id)
      from.current = from.current.filter(known)
      const next = from.current.at(-1)
      if (next === undefined) return
      from.current = from.current.slice(0, -1)
      if (mainRef.current !== null) to.current = [...to.current, mainRef.current]
      selectedRef.current = new Set([next])
      setSelectedIds(new Set([next]))
      leaveDraftFor(next)
      aimAt(next, 'jump')
      setMain(next)
    },
    [aimAt, leaveDraftFor, setMain]
  )

  const stepThread = useCallback(
    (direction: -1 | 1, far: boolean): void => {
      const thread = layoutRef.current.thread.filter((id) => id !== LINEAR_DRAFT_ID)
      const next = far ? thread.at(direction < 0 ? 0 : -1) : linear.threadStep(direction)
      if (next === undefined) return
      // Home in the first card goes to the top of the thread, its one beginning.
      if (next === mainRef.current) aimAt(next, 'jump')
      else focusCard(next)
    },
    [aimAt, focusCard, linear]
  )

  const switchBranch = useCallback(
    (direction: -1 | 1): void => {
      const before = mainRef.current
      const next = linear.switchBranch(direction)
      if (next === null) {
        showNotice(direction < 0 ? 'No older branch here.' : 'No newer branch here.')
        return
      }
      if (next !== before && cardsRef.current.some((card) => card.id === next)) {
        selectedRef.current = new Set([next])
        setSelectedIds(new Set([next]))
        leaveDraftFor(next)
        // The branch switched to takes the place of the one read, and is read from its start.
        if (linear.leadsToMain(next)) aimAt(next, 'open')
      }
    },
    [aimAt, leaveDraftFor, linear, showNotice]
  )

  const stepBeside = useCallback(
    (id: string, direction: -1 | 1): void => {
      const move = besideStep(cardsRef.current, id, direction)
      if (move) moveBeside(id, move)
      else showNotice('Only expansions and branches can be moved.')
    },
    [moveBeside, showNotice]
  )

  // The number keys act on the card being read, so only its expansions carry a number.
  const numbers = useMemo(
    () =>
      new Map(
        mainId === null || draft
          ? []
          : numberedSides(cards, mainId, anchors, layout.items)
              .slice(0, EXPANSION_KEYS)
              .map((id, i) => [id, i + 1])
      ),
    [anchors, cards, draft, layout.items, mainId]
  )
  const openExpansion = useCallback(
    (number: number): void => {
      if (treeOpen) return
      const id = [...numbers].find(([, at]) => at === number)?.[0]
      if (id !== undefined) focusCard(id, false, 'open')
      else if (!draftRef.current) showNotice(`This card has no expansion ${number}.`)
    },
    [draftRef, focusCard, numbers, showNotice, treeOpen]
  )

  const page = useCallback(
    (direction: -1 | 1, by: 'line' | 'screen'): void => {
      followRef.current = false
      const { height } = surfaceSize()
      scrollBy(-direction * (by === 'line' ? LINE_STEP : height * PAGE_SHARE))
    },
    [scrollBy, surfaceSize]
  )

  /* ---- The tree view ---- */

  const openTree = useCallback((): void => {
    // Text left selected would take the arrows from the tree.
    window.getSelection()?.removeAllRanges()
    setTree('open')
  }, [])
  const openTreeRef = useRef(openTree)
  useEffect(() => {
    openTreeRef.current = openTree
  }, [openTree])

  /** Out of the tree view onto a card, which is then read. */
  const pickInTree = useCallback(
    (id: string): void => {
      closeTree()
      focusCard(id, true)
    },
    [closeTree, focusCard]
  )

  /* ---- Titles the layout shows ---- */

  /*
   * A card standing as a title needs its title (T83); one answered before titles, or while the
   * pass failed, is named once when it first stands as one, and in the tree view (#157).
   */
  const titleCards = canvas.titleCards
  useEffect(() => {
    const want = (card: CanvasCard): boolean => {
      if (card.kind !== 'message' && card.kind !== 'expansion') return false
      const content = cardContent(card, canvas)
      return content.status === 'done' && !content.title && content.answer.trim() !== ''
    }
    const ids = treeOpen
      ? cards.filter(want).slice(-TREE_TITLE_LIMIT)
      : cards.filter((card) => layout.items.get(card.id)?.face === 'title' && want(card))
    if (ids.length > 0) titleCards(ids.map((card) => card.id))
  }, [canvas, cards, layout, titleCards, treeOpen])

  /* ---- Fitting heights to answers ---- */

  const { fitCardIds, fitCard, requestFit } = canvas

  // A card shown whole is fitted to its answer the first time it is (T85): an older canvas may
  // hold heights drawn by hand, and a card that waited as a title has not been measured yet.
  const fittedRef = useRef(new Set<string>())
  useEffect(() => {
    for (const card of cards) {
      if (layout.items.get(card.id)?.face !== 'full' || fittedRef.current.has(card.id)) continue
      fittedRef.current.add(card.id)
      if (card.kind === 'message' || card.kind === 'expansion') requestFit(card.id)
    }
  }, [cards, layout, requestFit])

  // A formula's fonts arrive after its card was fitted, and lines in them stand a little taller.
  useEffect(() => {
    const refit = (): void => {
      for (const [id, item] of layoutRef.current.items) if (item.face === 'full') requestFit(id)
    }
    document.fonts.addEventListener('loadingdone', refit)
    return () => document.fonts.removeEventListener('loadingdone', refit)
  }, [requestFit])

  // Before paint, so the card eases to its size from the frame the text settled in. Only a card
  // shown whole can be measured; one standing as a title waits until it is read.
  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface || fitCardIds.size === 0) return
    for (const id of fitCardIds) {
      const item = layout.items.get(id)
      if (item?.face !== 'full') continue
      const measure = cardHeightAt(surface, id)
      // A visual that gave way to a narrow view is as tall as it needs at the width it is shown.
      fitCard(id, measure && ((width) => measure(Math.min(width, item.rect.w))))
    }
  }, [fitCard, fitCardIds, layout])

  /* ---- Expansions: asked in the field, placed by the layout ---- */

  /** Where a line of a card's text stands, from the card's top left corner. */
  const termInCard = useCallback((card: Element, line: DOMRect): ExpandUnder['term'] => {
    const box = card.getBoundingClientRect()
    return { x: line.left + line.width / 2 - box.left, y: line.top - box.top }
  }, [])

  /**
   * The side a new expansion stands on: nobody chooses it (_Convenient Interaction of Canvas_:
   * "placed to the left or right based on the real-time traffics of each side"), so it is read off
   * the board as the card is made. Once it stands there, it can be dragged to the other side.
   */
  const sideNow = useCallback((hostId: string, term?: ExpandUnder['term']): CanvasExpansionSide => {
    const { items } = layoutRef.current
    const host = items.get(hostId)?.rect
    if (!host || !term) return 'right'
    return openingSide(items, hostId, { x: host.x + term.x, y: host.y + term.y }, roomRef.current)
  }, [])

  /**
   * Expand on a guidance mark asks at once, at the width the guidance pass chose; Silence just
   * hides the mark. Both are kept for the curator.
   */
  const setGuidanceStatus = canvas.setGuidanceStatus
  const expandCanvas = canvas.expand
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
      const cardEl = surfaceRef.current?.querySelector(
        `[data-canvas-card="${CSS.escape(card.id)}"]`
      )
      const line = [...(cardEl?.querySelectorAll<HTMLElement>('[data-guidance]') ?? [])]
        .find((element) => element.dataset.guidance?.endsWith(`:${mark.start}`))
        ?.getClientRects()[0]
      const result = expandCanvas(
        scope.turnId,
        target,
        mark.question,
        {
          hostId: card.id,
          rect,
          unfixed: BOTH_AXES,
          side: sideNow(card.id, cardEl && line ? termInCard(cardEl, line) : undefined)
        },
        // The size the pass chose carries its preset's length (T87).
        defaultAnswerLengthForWidth(rect.w)
      )
      if (!result.ok) {
        showNotice('That passage is no longer available.')
        return
      }
      setGuidanceStatus(scope, mark.start, 'expanded')
      // "Every new card … switches on and becomes the main card."
      if (result.cardId) focusCard(result.cardId, false, 'open')
    },
    [expandCanvas, focusCard, setGuidanceStatus, showNotice, sideNow, termInCard]
  )

  /** The expand field's answer: the card is made at once, beside its term, and read. */
  const expandSelection = useCallback<ExpandRequest>(
    (turnId, target, prompt, pictures, answerLength, under) => {
      const hostCard = cardsRef.current.find((card) =>
        target.parentExpansionId !== undefined
          ? card.kind === 'expansion' && card.expansionId === target.parentExpansionId
          : (card.kind === 'message' || card.kind === 'page') && card.turnId === turnId
      )
      if (!hostCard) return { ok: false as const, reason: 'turn-not-found' }
      window.getSelection()?.removeAllRanges()
      leaveDraft()
      const result = expandCanvas(
        turnId,
        target,
        prompt,
        {
          hostId: hostCard.id,
          rect: {
            x: 0,
            y: 0,
            w: cardWidthForAnswerLength(answerLength),
            h: DEFAULT_EXPANSION_SIZE.h
          },
          unfixed: BOTH_AXES,
          side: sideNow(hostCard.id, under?.term)
        },
        answerLength,
        pictures
      )
      if (result.ok && result.cardId) focusCard(result.cardId, false, 'open')
      return result
    },
    [expandCanvas, focusCard, leaveDraft, sideNow]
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
    [clearNotice, draftRef, passageCardId, setDraft, showNotice]
  )

  /** Where a new expansion's field stands: under the last line of its passage, as the card will. */
  const standUnder = useCallback(
    (passage: Range | null): ExpandUnder | undefined => {
      const start = passage?.startContainer
      const element = start instanceof Element ? start : start?.parentElement
      const hostEl = element?.closest<HTMLElement>('[data-canvas-card]')
      const hostId = hostEl?.dataset.canvasCard
      if (!passage || !hostEl || hostId === undefined) return undefined
      const whole = passage.getBoundingClientRect()
      return {
        cardId: hostId,
        bottom: whole.bottom - hostEl.getBoundingClientRect().top,
        term: termInCard(hostEl, passage.getClientRects()[0] ?? whole)
      }
    },
    [termInCard]
  )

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

  // Notes on highlights (T122): Highlight opens the new highlight's note field at once.
  const [openNote, setOpenNote] = useState<HighlightNotesValue['open']>(null)
  const [noteReplies, setNoteReplies] = useState<ReadonlyMap<string, NoteReply>>(new Map())
  const replyHost = host.noteReplies
  useEffect(() => {
    if (!replyHost) return
    let live = true
    const load = (): void => {
      replyHost
        .list()
        .then((list) => {
          if (live) setNoteReplies(new Map(list.map((item) => [item.id, item])))
        })
        .catch(() => {})
    }
    load()
    const stop = replyHost.subscribe(load)
    return () => {
      live = false
      stop()
    }
  }, [replyHost])
  const { setHighlightNote, toggleHighlight } = canvas
  const highlightWithNote = useCallback(
    (turnId: number, range: ExpansionRange, parentExpansionId?: number): void => {
      const turn = turns.find((item) => item.id === turnId)
      const scope =
        parentExpansionId === undefined
          ? turn?.highlights
          : findExpansionInTurns(turns, parentExpansionId)?.node.highlights
      if (!isHighlighted(scope, range)) {
        toggleHighlight(turnId, range, parentExpansionId)
        setOpenNote({ turnId, parentExpansionId, offset: range.start, fresh: true })
        return
      }
      const remove = (): void => {
        toggleHighlight(turnId, range, parentExpansionId)
        setOpenNote(null)
      }
      // The user's own words go with it, and removing a highlight is no undo step.
      if (!highlightAt(scope, range.start)?.note) remove()
      else {
        void askConfirm(
          {
            message: 'Remove this highlight?',
            detail: 'Your note on it goes too, and cannot be brought back.'
          },
          'Remove'
        ).then((confirmed) => {
          if (confirmed) remove()
        })
      }
    },
    [askConfirm, toggleHighlight, turns]
  )
  const markReplySeen = useCallback(
    (id: string): void => {
      setNoteReplies((prev) => {
        const reply = prev.get(id)
        if (!reply || reply.seenAt) return prev
        const next = new Map(prev)
        next.set(id, { ...reply, seenAt: new Date().toISOString() })
        return next
      })
      void replyHost?.markSeen([id]).catch(() => {})
    },
    [replyHost]
  )
  const highlightNotes = useMemo<HighlightNotesValue>(
    () => ({
      conversationId: canvas.canvasId || null,
      replies: noteReplies,
      open: openNote,
      setOpen: setOpenNote,
      save: (target, note) =>
        setHighlightNote(target.turnId, target.offset, note, target.parentExpansionId),
      markSeen: markReplySeen
    }),
    [canvas.canvasId, noteReplies, openNote, setHighlightNote, markReplySeen]
  )

  const selection = useExpansionContextMenu({
    turns,
    onExpand: expandSelection,
    defaultAnswerLength: defaultAnswerLengthForWidth(expansionWidth),
    standUnder,
    onUnfold: () => {},
    canExpandTurn,
    onHighlight: highlightWithNote,
    // Only where the host can ask a model for it: the desktop, not the extension (T90).
    ...(host.transform ? { onTransform: canvas.transform } : {}),
    onLinkSelection: linkPassage,
    keepFor: canvas.canvasId,
    allowImages: true,
    imagesRefused: canvas.picturesRefused,
    boardFiles,
    // A selection may hold terms already expanded, drawn inside the new term (T120).
    nestExpansions: true
  })

  /* The question of a new expansion, written where its card will stand. */
  const { expandPrompt, closeExpandPrompt, setAsideExpansion, resumeExpansion } = selection
  const askedUnder = expandPrompt?.under
  const askedItem = askedUnder && layout.items.get(askedUnder.cardId)
  const askedRect = askedItem && !askedItem.behind ? askedItem.rect : undefined
  const expandAt =
    askedUnder && askedRect
      ? { x: askedRect.x + askedRect.w / 2, y: askedRect.y + askedUnder.bottom + OVER_GAP }
      : undefined
  const cancelExpand = useCallback((): void => {
    closeExpandPrompt()
    if (askedUnder) focusCard(askedUnder.cardId, false, 'stay')
  }, [askedUnder, closeExpandPrompt, focusCard])
  // Its card went to a layer behind or off the board: a question begun waits there, and stands
  // under its passage again once the card is read and no other field is open.
  const askedLost = askedUnder !== undefined && !askedRect
  useEffect(() => {
    if (askedLost) setAsideExpansion()
    else if (!expandPrompt) {
      resumeExpansion((cardId) => {
        const item = layout.items.get(cardId)
        return item?.face === 'full' && !item.behind
      })
    }
  }, [askedLost, expandPrompt, layout, resumeExpansion, setAsideExpansion])
  const expandY = expandAt?.y
  useEffect(() => {
    if (expandY !== undefined && !expandPrompt?.resumed) {
      revealOnScreen({ y: expandY, h: EXPAND_DRAFT_HEIGHT })
    }
    // Only as it opens: from then on the view is the reader's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandPrompt])

  /* ---- Presses ---- */

  /** Ends Link…: the card picked, by a click or by Enter on it, receives the passage as context. */
  const finishPassageLink = useCallback(
    (id: string | null): void => {
      if (!linkingPassage) return
      const target = id === null ? undefined : cardsRef.current.find((card) => card.id === id)
      if (target?.id === linkingPassage.from) {
        showNotice(PASSAGE_ANOTHER)
        return
      }
      setLinkingPassage(null)
      if (!target) {
        showNotice(PASSAGE_NO_TARGET)
        return
      }
      const linkId = addLink(linkingPassage.from, target.id, linkingPassage.quote)
      if (linkId !== null) select([linkId])
    },
    [addLink, linkingPassage, select, showNotice]
  )
  const handlePickPress = (e: React.PointerEvent): void => {
    if (!linkingPassage) return
    e.preventDefault()
    e.stopPropagation()
    if (e.button !== 0) {
      setLinkingPassage(null)
      return
    }
    const card = (e.target as Element).closest('[data-canvas-card]')
    finishPassageLink(card?.getAttribute('data-canvas-card') ?? null)
  }

  // A press on the empty plane lets go of focus, so the board's keys work; it moves nothing.
  const handleSurfaceMouseDown = (e: React.MouseEvent): void => {
    const target = e.target as Element
    if (e.button !== 0 || target.closest('.canvas-card, .canvas-link-hit, .canvas-connector-label'))
      return
    window.getSelection()?.removeAllRanges()
    releaseFocus(target)
  }

  /** Whether this press and the one before it, on the same thing, make a double click. */
  const isDoublePress = useCallback((key: string, at: number): boolean => {
    const last = lastPressRef.current
    const double = last !== null && last.key === key && at - last.at < DOUBLE_PRESS_MS
    lastPressRef.current = double ? null : { key, at }
    return double
  }, [])

  useWheelOnPlane(surfaceRef, followRef, scrollBy, openTreeRef)

  /* ---- Card actions ---- */

  const { stopCard, regenerateCard, editCard, branchCard } = canvas
  const { removeItems, exportCanvas, setCollapsed } = canvas
  const { undo, redo, setColor, addNote, updateNote } = canvas
  const { labelLink, reverseLink, setLinkContext } = canvas

  /** Deletes, asking only about cards it would take along that were not chosen. */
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
      // What was read goes; the card it came from is read instead.
      const main = mainRef.current
      const gone = main !== null && (ids.has(main) || takenAlong.has(main))
      const deleted = main === null ? undefined : all.find((card) => card.id === main)
      const remove = (): void => {
        removeItems(ids)
        selectedRef.current = new Set()
        setSelectedIds(new Set())
        showNotice(deletedNotice(ids.size + takenAlong.size), true)
        let up = deleted
        while (gone && up && (ids.has(up.id) || takenAlong.has(up.id))) {
          const source =
            up.kind === 'expansion' ? up.hostId : up.kind === 'page' ? undefined : up.parentId
          up = source === undefined ? undefined : all.find((card) => card.id === source)
        }
        if (gone && up) setMain(up.id)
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
    [askConfirm, removeItems, setMain, showNotice]
  )

  const handleDelete = useCallback(
    (id: string): void => {
      deleteItems(selectedRef.current.has(id) ? selectedRef.current : new Set([id]))
    },
    [deleteItems]
  )

  const handleDeleteInTree = useCallback(
    (id: string): void => deleteItems(new Set([id])),
    [deleteItems]
  )

  const confirmReplacing = useCallback(
    (id: string): Promise<boolean> => {
      const dependents = cascadeCardIds(cardsRef.current, id).size - 1
      if (dependents === 0) return Promise.resolve(true)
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

  const handleRetry = useCallback(
    (id: string): void => {
      void confirmReplacing(id).then((confirmed) => {
        if (!confirmed) return
        // A card collapsed on the free canvas gets its height back to answer again.
        setCollapsed(new Set([id]), false)
        regenerateCard(id)
        if (id === mainRef.current) aimAt(id, 'open')
      })
    },
    [aimAt, confirmReplacing, regenerateCard, setCollapsed]
  )

  /**
   * Edit and resend: a card nothing hangs from answers again in place. One with cards after or
   * beside it, or with highlights and notes in its answer, stays as it is, and the question opens
   * a branch under the same parent (T131).
   */
  const handleEdit = useCallback(
    (id: string, question: string, pictures: ImageAttachment[]): boolean => {
      const card = cardsRef.current.find((item) => item.id === id)
      const marked = card ? cardContent(card, canvasRef.current).highlights : undefined
      if (cascadeCardIds(cardsRef.current, id).size > 1 || (marked?.length ?? 0) > 0) {
        const branch = branchCard(id, question, pictures)
        if (branch === null) {
          showNotice('That passage is no longer available.')
          return false
        }
        focusCard(branch, false, 'open')
        return true
      }
      editCard(id, question, pictures)
      if (id === mainRef.current) aimAt(id, 'open')
      return true
    },
    [aimAt, branchCard, editCard, focusCard, showNotice]
  )

  const handleUndo = useCallback(
    (step: typeof undo): void => {
      const result = step()
      if (result && !result.ok) showNotice(result.reason)
    },
    [showNotice]
  )

  const handleCopy = useCallback(
    (ids: ReadonlySet<string>): void => {
      const items = { cards: cardsRef.current, frames: [] }
      const covered = new Set(selectedCards(items, ids).map((card) => card.id))
      const text = selectionMarkdown(items.cards, canvasRef.current.turns, covered)
      if (text === '') return
      lastCopyRef.current = text
      navigator.clipboard.writeText(text).then(
        () => showNotice('Copied as markdown.'),
        () => showNotice('The clipboard is not available.')
      )
    },
    [showNotice]
  )

  /** Gives an answer another width and refits its height, without asking it again (T87). */
  const setWidth = useCallback(
    (card: CanvasCard, w: number): void => {
      if (w === openCardSize(card).w) return
      moveItems('Width', [{ id: card.id, rect: { ...card.rect, w } }])
      requestFit(card.id)
    },
    [moveItems, requestFit]
  )

  /** Alt+Shift+←/→: the selected answer one width narrower or wider. */
  const stepWidth = useCallback(
    (direction: -1 | 1): void => {
      for (const card of cardsRef.current) {
        if (!selectedRef.current.has(card.id) || !hasWidth(card)) continue
        setWidth(card, steppedCardWidth(openCardSize(card).w, direction > 0 ? 'wider' : 'narrower'))
      }
    },
    [setWidth]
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

  /* ---- The composer: it stands in the thread after the card it continues ---- */

  const openDraft = useCallback(
    (next: Omit<Draft, 'key'>): void => {
      followRef.current = true
      closeTree()
      leaveDraft()
      if (!next.note && resumeDraft(next.parentId)) return
      // A card's width and the length it asks for are one choice (T142): what the width it was
      // given carries (T87), or the length Settings names for every new card (#183).
      const length = startingAnswerLength(
        { defaultLength },
        defaultAnswerLengthForWidth(next.rect.w)
      )
      setDraft({
        unfixed: BOTH_AXES,
        ...next,
        ...(next.note ? {} : { rect: { ...next.rect, w: cardWidthForAnswerLength(length) } }),
        key: nextKey()
      })
    },
    [closeTree, defaultLength, leaveDraft, nextKey, resumeDraft, setDraft]
  )

  /** A draft after a card, as wide as it (a branch inherits its width, T87). */
  const continueCard = useCallback(
    (id: string): void => {
      const card = cardsRef.current.find((item) => item.id === id)
      if (!card) return
      if (card.kind !== 'note' && cardContent(card, canvasRef.current).status === 'failed') {
        showNotice(NO_CONTINUE_FAILED)
        return
      }
      const w =
        card.kind === 'page' || card.kind === 'note' ? DEFAULT_MESSAGE_SIZE.w : openCardSize(card).w
      currentIdRef.current = id
      if (mainRef.current !== id) select([id])
      openDraft({
        rect: { x: 0, y: 0, w, h: DRAFT_HEIGHT },
        parentId: id,
        sessions: [id],
        // A note holds no conversation, so what follows it is asked about it too.
        ...(card.kind === 'note' ? { sourceIds: [id] } : {})
      })
    },
    [openDraft, select, showNotice]
  )

  /** A new session: the composer alone, at the top of a thread of its own. */
  const newSession = useCallback((): void => {
    openDraft({ rect: { x: 0, y: 0, w: DEFAULT_MESSAGE_SIZE.w, h: DRAFT_HEIGHT }, sessions: [] })
  }, [openDraft])

  /*
   * An empty board is ready for its question from the first frame, as any chat is (_Critique on
   * Sensecape_: "many people are used to talking with a chatbot linearly"). Once, as it opens: Esc
   * leaves the bare board and its keys. It waits for the board's size, so nothing moves into place.
   */
  const measured = surfaceBox.width > 0
  const readyRef = useRef(false)
  useLayoutEffect(() => {
    if (!measured || readyRef.current) return
    readyRef.current = true
    if (cardsRef.current.length === 0 && draftRef.current === null) newSession()
  }, [draftRef, measured, newSession])

  /** T: a note after the main card, typed where it stands. */
  const startNote = useCallback(
    (after?: string): void => {
      const parentId = after ?? mainRef.current ?? undefined
      openDraft({
        rect: { x: 0, y: 0, ...DEFAULT_NOTE_SIZE },
        ...(parentId !== undefined ? { parentId } : {}),
        sessions: [],
        note: true
      })
    },
    [openDraft]
  )

  /* A page just put down by `startFromPage` gets its question box under it. */
  const { startedPageId, clearStartedPage } = canvas
  useEffect(() => {
    if (startedPageId === null) return
    clearStartedPage()
    continueCard(startedPageId)
  }, [clearStartedPage, continueCard, startedPageId])

  /* What the app asked for as this canvas opened (`beginAt`), such as the extension's web chat
     canvas: a notice, and the composer under the newest exchange. */
  const { opening, clearOpening } = canvas
  useEffect(() => {
    if (opening === null) return
    clearOpening()
    if (opening.notice) showNotice(opening.notice)
    if (opening.continueId === undefined) return
    const tail = opening.continueId
    if (tail !== null && cardsRef.current.some((card) => card.id === tail)) continueCard(tail)
    else newSession()
  }, [clearOpening, continueCard, newSession, opening, showNotice])

  useEffect(() => {
    materialsDroppedRef.current = (items, joining) => {
      canvas.addMaterials(items)
      // Every request names them, so a question being written takes them along by itself.
      if (joining || hasDraftText() || selection.expansionBegun()) return
      const id = canvas.ask(
        { x: 0, y: 0, ...DEFAULT_MESSAGE_SIZE },
        dropQuestion(items),
        undefined,
        [],
        [],
        {},
        BOTH_AXES
      )
      currentIdRef.current = id
      select([id])
    }
  }, [canvas, hasDraftText, select, selection])

  useEffect(() => {
    picturesDroppedRef.current = (files) => {
      const refused = canvas.picturesRefused()
      if (refused) {
        showNotice(refused)
        return
      }
      if (draftPictures.give(files)) return
      // They wait for the composer this opens: after the card being read, unless it cannot be
      // continued, or for a new session.
      const main = cardsRef.current.find((card) => card.id === mainRef.current)
      const failed =
        main && main.kind !== 'note' && cardContent(main, canvasRef.current).status === 'failed'
      if (main && !failed) continueCard(main.id)
      else newSession()
    }
  }, [canvas, continueCard, draftPictures, newSession, showNotice])

  /** Pins the view to the composer again and brings it on screen. */
  const refollow = useCallback((): void => {
    followRef.current = true
    const rect = layoutRef.current.draft
    if (rect) revealOnScreen(rect)
  }, [revealOnScreen])

  /** Enter with no card focused: the composer if one is open, else a reply to the main card. */
  const compose = useCallback((): void => {
    const input = surfaceRef.current?.querySelector<HTMLTextAreaElement>(
      '[data-canvas-draft] textarea'
    )
    if (input) {
      refollow()
      input.focus({ preventScroll: true })
      return
    }
    const main = mainRef.current
    if (main !== null) continueCard(main)
    else newSession()
  }, [continueCard, newSession, refollow])

  const openOutline = useCallback((): void => {
    setOutlineOpen(true)
    setOutlineFocus((count) => count + 1)
  }, [])

  /* ---- Keyboard ---- */

  const readingKeys = useMemo(
    () => ({ stepThread, switchBranch, page, openExpansion }),
    [openExpansion, page, stepThread, switchBranch]
  )

  const handleCardKeyDown = useCallback(
    (e: React.KeyboardEvent, id: string): void => {
      const item = layoutRef.current.items.get(id)
      if (e.key === 'Enter' && linkingPassage) {
        e.preventDefault()
        finishPassageLink(id)
        return
      }
      if (item?.behind) {
        // A card on a layer behind is only a way back to it, or to a title beside it (T114).
        if (e.key === 'Enter') {
          e.preventDefault()
          focusCard(id, false, item.face === 'title' ? 'open' : 'stay')
        } else if (e.key === 'Delete' || e.key === 'Backspace') e.preventDefault()
        else if (!e.shiftKey) handleReadingKey(e, { ...readingKeys, moveBeside: () => {} })
        return
      }
      if (e.key === ' ' && item) {
        e.preventDefault()
        if (!e.repeat) toggleFold(id)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        // A title is read first; a card being read is continued.
        if (item?.face === 'title') focusCard(id, false, 'open')
        else continueCard(id)
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        goToSource(id)
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault()
        startNote(id)
      } else if (e.key === 'Delete') {
        e.preventDefault()
        handleDelete(id)
      } else {
        handleReadingKey(e, {
          ...readingKeys,
          moveBeside: (direction) => stepBeside(id, direction)
        })
      }
    },
    [
      continueCard,
      finishPassageLink,
      focusCard,
      goToSource,
      handleDelete,
      linkingPassage,
      readingKeys,
      startNote,
      stepBeside,
      toggleFold
    ]
  )

  useCanvasKeyboard({
    openMenu: () => menuFromKeysRef.current(),
    selectedRef,
    linksRef,
    closeHelp: helpOpen ? () => setHelpOpen(false) : null,
    closeTree: treeOpen ? closeTree : null,
    cancelPicking: linkingPassage ? () => setLinkingPassage(null) : null,
    cancelDraft: expandAt
      ? cancelExpand
      : draft
        ? () => {
            const parentId = draft.parentId
            closeDraft()
            if (parentId !== undefined) focusCard(parentId, false, 'stay')
          }
        : null,
    clearSelection: () => {
      selectedRef.current = new Set()
      setSelectedIds(new Set())
    },
    stopAnswer: (id) => {
      const card = cardsRef.current.find((item) => item.id === id)
      const live = { turns, streamingTurnIds: canvas.streamingTurnIds }
      if (!card || cardContent(card, live).status !== 'streaming') return false
      stopCard(id)
      return true
    },
    escapeIdle: onEscapeIdle ?? null,
    toggleHelp: () => setHelpOpen((open) => !open),
    toggleOutline: () => setOutlineOpen((open) => !open),
    openOutline,
    openTree,
    newSession,
    addNote: () => startNote(),
    recentre,
    deleteSelection: () => deleteItems(selectedRef.current),
    editLinkLabel: setEditingLinkId,
    compose: linkingPassage ? () => finishPassageLink(mainRef.current) : compose,
    stepThread,
    switchBranch,
    page,
    openExpansion,
    moveBeside: (direction) => {
      if (mainRef.current !== null) stepBeside(mainRef.current, direction)
    },
    cancelDrag: drag.cancel,
    undo: () => handleUndo(undo),
    redo: () => handleUndo(redo),
    stepWidth,
    copySelection: () => handleCopy(selectedRef.current),
    travelHistory,
    pasteFiles: (files) =>
      materialsDrop.onFiles(files, {
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight / 2
      }),
    pasteText: (text) => {
      // Text pasted on the canvas is a note after the card being read.
      if (text === lastCopyRef.current) return
      const main = mainRef.current
      const id = addNote({ x: 0, y: 0, ...DEFAULT_NOTE_SIZE }, text, main ?? undefined)
      select([id])
    }
  })

  /* ---- Focus never scrolls the plane ---- */

  useFocusOnPlane(surfaceRef, {
    cardsRef: viewCardsRef,
    selectedRef,
    currentIdRef,
    followRef,
    select,
    revealOnScreen,
    pointerInWorld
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
    if ((target as Element | null)?.closest?.('.canvas-card, .canvas-link-hit')) return
    openListMenu(
      e,
      canvas.noun === 'chat' ? 'Chat' : 'Canvas',
      planeMenuItems({
        newSession,
        addNote: mainRef.current === null ? null : () => startNote(),
        treeView: openTree
      })
    )
  }

  const handleCardMenu = useCallback(
    (e: MenuEvent, id: string): void => {
      if (isEditableTarget(e.target ?? null)) return
      const card = cardsRef.current.find((item) => item.id === id)
      if (!card) return
      const item = layoutRef.current.items.get(id)
      const host = cardsRef.current.find((other) => other.id === upstreamOf(card))
      const side = isSideCard(card) ? expansionSide(card, host) : null
      const only = new Set([id])
      const onThread = item?.role === 'main' || item?.role === 'thread'
      const foldLabel = !onThread
        ? item?.face === 'title'
          ? 'Open it here'
          : 'Close it to its title'
        : cardsRef.current.some((other) => isSideCard(other) && upstreamOf(other) === id)
          ? item.hidden === 0
            ? 'Fold the titles beside it'
            : 'Show the titles beside it'
          : null
      openListMenu(e, 'Card', [
        ...cardMenuItems(card, {
          read: mainRef.current === id ? null : () => focusCard(id),
          ask: () => continueCard(id),
          note: () => startNote(id),
          copy: () => handleCopy(only),
          fold: foldLabel ? { label: foldLabel, toggle: () => toggleFold(id) } : null,
          side: side
            ? { side, toggle: () => moveBeside(id, { side: side === 'left' ? 'right' : 'left' }) }
            : null,
          width: hasWidth(card)
            ? () =>
                setListMenu({
                  x: e.clientX,
                  y: e.clientY,
                  label: 'Width',
                  items: widthMenuItems(openCardSize(card).w, (w) => setWidth(card, w))
                })
            : null,
          remove: () => deleteItems(only)
        }),
        {
          label: 'Colour…',
          onSelect: () =>
            setListMenu({
              x: e.clientX,
              y: e.clientY,
              label: 'Colour',
              items: [
                ...CANVAS_COLORS.map((color) => ({
                  label: color[0].toUpperCase() + color.slice(1),
                  onSelect: () => setColor(only, color)
                })),
                { label: 'No colour', onSelect: () => setColor(only, undefined) }
              ]
            })
        }
      ])
    },
    [
      continueCard,
      deleteItems,
      focusCard,
      handleCopy,
      openListMenu,
      moveBeside,
      setColor,
      setWidth,
      startNote,
      toggleFold
    ]
  )

  const handleSelectLink = useCallback(
    (e: React.MouseEvent, id: string): void => {
      e.stopPropagation()
      if (isDoublePress(id, e.timeStamp)) setEditingLinkId(id)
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
   * The Menu key (or Shift+F10) opens the right-click menu of what is selected, at that thing: a
   * connection gets its own menu, a card the card menu, and with nothing selected the canvas
   * menu opens in the middle of the view. So every menu item has a key.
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
    const only = selected.length === 1 ? selected[0] : undefined
    if (only !== undefined && linksRef.current.some((link) => link.id === only)) {
      handleLinkMenu(at(find('data-canvas-link', only)), only)
      return
    }
    const cardId =
      only !== undefined && cardsRef.current.some((card) => card.id === only)
        ? only
        : (mainRef.current ?? undefined)
    if (cardId !== undefined && find('data-canvas-card', cardId)) {
      handleCardMenu(at(find('data-canvas-card', cardId)), cardId)
      return
    }
    const focused = document.activeElement
    if (focused instanceof HTMLElement && surface.contains(focused)) focused.blur()
    openPlaneMenu(at(null))
  }
  useEffect(() => {
    menuFromKeysRef.current = openMenuFromKeys
  })

  /**
   * A click that reached a card: it is read (a title steps into the thread), unless it was the
   * end of selecting text. Ctrl+click opens a title where it stands, or folds the titles beside a
   * card of the thread (T94). On a layer behind, any click goes back to the card, or reads a
   * title beside it (T114).
   */
  const handleCardClick = useCallback(
    (e: React.MouseEvent, id: string): void => {
      const target = e.target as Element
      // A guidance mark is a Tab stop drawn as a button, but a click on it is a click on the
      // text: it selects the card as the rest of the body does.
      const controls = 'button, a, input, select, textarea, [role="button"]:not([data-guidance])'
      if (target.closest(controls)) return
      if (!(window.getSelection()?.isCollapsed ?? true) || dragEnded()) return
      const behind = Boolean(layoutRef.current.items.get(id)?.behind)
      if (!behind && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        toggleFold(id)
        return
      }
      select([id])
      // The press focused the mark; the card takes focus back, as a click elsewhere on its text
      // gives it, so Delete and Enter act on the card and not on a mark it was never Tabbed to.
      const mark = target.closest('[data-guidance]')
      if (mark !== null && mark.contains(document.activeElement)) {
        mark.closest<HTMLElement>('[data-canvas-card]')?.focus({ preventScroll: true })
      }
    },
    [dragEnded, select, toggleFold]
  )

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

  // Faded while a search singles out other cards.
  const dimmedIds = useMemo((): ReadonlySet<string> => {
    if (searchMatches === null) return new Set()
    return new Set(cards.map((card) => card.id).filter((id) => !searchMatches.has(id)))
  }, [cards, searchMatches])

  const outlineRows = useMemo(
    () => (outlineOpen ? canvasOutline({ cards, frames: [] }, turns) : []),
    [cards, outlineOpen, turns]
  )
  const streamingIds = useMemo((): ReadonlySet<string> => {
    const live = { turns, streamingTurnIds: canvas.streamingTurnIds }
    return new Set(
      cards.filter((card) => cardContent(card, live).status === 'streaming').map((card) => card.id)
    )
  }, [canvas.streamingTurnIds, cards, turns])

  const draftParent = useMemo(
    () =>
      draft?.parentId === undefined ? undefined : cards.find((card) => card.id === draft.parentId),
    [cards, draft]
  )
  const draftRect = layout.draft

  // The composer comes on screen with no more movement than that takes; one that starts a thread
  // of its own, as on an empty canvas, stands in the middle. Nothing else is on the plane then, so
  // it is there from its first frame (T109) and only eases once it is open and the view changes.
  const aloneKey = draft !== null && draft.parentId === undefined ? draft.key : null
  const placedAloneRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (surfaceBox.width === 0) return
    const opened = aloneKey !== placedAloneRef.current
    placedAloneRef.current = aloneKey
    if (!draftRect || !followRef.current) return
    if (aloneKey === null) {
      revealOnScreen(draftRect)
      return
    }
    const at = { x: columnCentre(), y: jumpView(draftRect, surfaceBox.height) }
    if (opened) placeAt(at)
    else glideTo(at)
  }, [aloneKey, columnCentre, draftRect, glideTo, placeAt, revealOnScreen, surfaceBox])

  const submitDraft = (
    question: string,
    answerLength?: AnswerLength,
    pictures?: ImageAttachment[]
  ): void => {
    if (!draft || !draftRect) return
    const known = new Set(cards.map((card) => card.id))
    const inHistory = sessionCardIds(cards, draftParent?.id)
    const id = canvas.ask(
      { ...draftRect, h: DEFAULT_MESSAGE_SIZE.h },
      question,
      draftParent?.id,
      draft.sourceIds,
      draft.context?.filter((link) => known.has(link.from) && !inHistory.includes(link.from)),
      {},
      BOTH_AXES,
      false,
      answerLength,
      pictures
    )
    currentIdRef.current = id
    closeDraft()
    // "Every new card … switches on and becomes the main card." One that starts a session stands
    // in the middle, whatever was read before it on this canvas.
    select([id], draftParent ? undefined : 'jump')
  }

  const cancelDraft = (): void => {
    const parentId = draftParent?.id
    closeDraft()
    if (parentId !== undefined) focusCard(parentId, false, 'stay')
  }

  const changeDraftParent = (parentId: string | undefined): void => {
    if (!draft) return
    setDraft({
      key: draft.key,
      rect: draft.rect,
      ...(parentId !== undefined ? { parentId } : {}),
      sessions: draft.sessions,
      ...(draft.sourceIds ? { sourceIds: draft.sourceIds } : {}),
      ...(draft.context ? { context: draft.context } : {}),
      ...(draft.unfixed ? { unfixed: draft.unfixed } : {})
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

  /** The length chosen in the composer, which is its width too (T142). */
  const setDraftLength = (length: AnswerLength | undefined): void => {
    const w = cardWidthForAnswerLength(length)
    setDraft((prev) => prev && { ...prev, rect: { ...prev.rect, w } })
    refollow()
  }

  const commitNoteDraft = (text: string): void => {
    if (!draft) return
    const parentId = draft.parentId
    closeDraft()
    if (text.trim() === '') return
    select([addNote({ x: 0, y: 0, ...DEFAULT_NOTE_SIZE }, text, parentId)])
  }

  const draftSessions = (draft?.sessions ?? []).flatMap((id) => {
    const card = cards.find((item) => item.id === id)
    if (!card) return []
    const content = cardContent(card, canvas)
    return [
      { id, label: content.question ? `${content.caption}: ${content.question}` : content.caption }
    ]
  })
  const parentStatus =
    draftParent && draftParent.kind !== 'note' ? cardContent(draftParent, canvas).status : undefined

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
  const contextStreaming = draftOwnContext.some((link) => streamingIds.has(link.from))
  const pickedIds = useMemo(
    () => new Set(draftOwnContext.map((link) => link.from)),
    [draftOwnContext]
  )
  const draftLinks =
    draftRect === null
      ? []
      : draftOwnContext.flatMap((link) => {
          const from = viewCards.find((card) => card.id === link.from)
          return from ? [{ id: draftLinkKey(link), from: from.rect, to: draftRect }] : []
        })

  // Answers read before stay drawn, hidden, when another branch takes their place: making one again
  // is most of what switching back to it would cost.
  const [kept, setKept] = useState<readonly string[]>([])
  const nowKept = keptCards(
    kept,
    viewCards.flatMap((card) =>
      card.kind !== 'note' && layout.items.get(card.id)?.face === 'full' ? [card.id] : []
    )
  )
  if (nowKept !== kept) setKept(nowKept)
  const keptIds = useMemo(() => new Set(kept), [kept])
  const ahead = nextToDraw(
    cards.flatMap((card) =>
      card.kind !== 'note' && cardContent(card, canvas).status === 'done' ? [card.id] : []
    ),
    (id) => layout.items.has(id),
    kept
  )
  // One at a time, and only once the board has rested since the last switch or the last answer
  // drawn, so this never stands in the way of an animation.
  useEffect(() => {
    if (ahead === undefined) return
    let idle = 0
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback(() => setKept((ids) => keptCards(ids, [ahead])))
    }, DRAW_AHEAD_MS)
    return () => {
      window.clearTimeout(timer)
      window.cancelIdleCallback(idle)
    }
  }, [ahead, layout])
  const drawnCards = useMemo(
    () => cardsToDraw(cards, viewCards, keptIds),
    [cards, keptIds, viewCards]
  )

  // A layer lies over the ones behind it; within one, the card read above the titles beside it.
  const stackRanks = useMemo(() => {
    const deepest = Math.max(0, ...[...layout.items.values()].map((item) => item.behind ?? 0))
    return new Map(
      viewCards.map((card) => {
        const item = layout.items.get(card.id)
        const raised = item?.over || item?.role === 'main'
        return [card.id, (deepest - (item?.behind ?? 0)) * 2 + (raised ? 2 : 1)]
      })
    )
  }, [layout, viewCards])

  // The cards hold the same actions for as long as the board is open, and each runs the newest one:
  // most of these change with the layout, which would draw every card again at every switch.
  const latestActions: CanvasCardActions = {
    onStop: stopCard,
    onRetry: handleRetry,
    onEdit: handleEdit,
    picturesRefused: canvas.picturesRefused,
    draftPictures,
    onDelete: handleDelete,
    onContinue: continueCard,
    onContextMenu: selection.handleContextMenu,
    onOpenExpansion: handleOpenExpansion,
    onRefit: requestFit,
    onCardKeyDown: handleCardKeyDown,
    onCardClick: handleCardClick,
    onCardMenu: handleCardMenu,
    onDragStart: startDrag,
    onGuidance: handleGuidance
  }
  const actionsRef = useRef(latestActions)
  useLayoutEffect(() => {
    actionsRef.current = latestActions
  })
  const actions: CanvasCardActions = useMemo(
    () => ({
      onStop: (...args) => actionsRef.current.onStop(...args),
      onRetry: (...args) => actionsRef.current.onRetry(...args),
      onEdit: (...args) => actionsRef.current.onEdit(...args),
      picturesRefused: () => actionsRef.current.picturesRefused(),
      draftPictures,
      onDelete: (...args) => actionsRef.current.onDelete(...args),
      onContinue: (...args) => actionsRef.current.onContinue(...args),
      onContextMenu: (...args) => actionsRef.current.onContextMenu(...args),
      onOpenExpansion: (...args) => actionsRef.current.onOpenExpansion(...args),
      onRefit: (...args) => actionsRef.current.onRefit(...args),
      onCardKeyDown: (...args) => actionsRef.current.onCardKeyDown(...args),
      onCardClick: (...args) => actionsRef.current.onCardClick(...args),
      onCardMenu: (...args) => actionsRef.current.onCardMenu(...args),
      onDragStart: (...args) => actionsRef.current.onDragStart(...args),
      onGuidance: (...args) => actionsRef.current.onGuidance(...args)
    }),
    [draftPictures]
  )

  // What the open outline covers, which the chrome centred on the board has to clear.
  const narrow =
    surfaceBox.width > 0 && surfaceBox.width - (outlineOpen ? OUTLINE_WIDTH : 0) < NARROW_VIEW_PX
  const surfaceClasses = [
    'canvas-surface',
    'is-linear',
    animating ? 'is-animating' : '',
    linkingPassage ? 'is-picking' : '',
    treeOpen ? 'is-tree' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const showEmpty = measured && cards.length === 0 && !draft
  const message: CanvasNotice | null =
    notice ?? (selection.notice ? { text: selection.notice } : null)
  const threadIds = useMemo(() => new Set(layout.thread), [layout.thread])
  const quietIds = useMemo(
    () =>
      new Set(
        [...layout.items]
          .filter(
            ([, item]) =>
              item.role === 'branch' ||
              // A visual shown whole stands beside its card; a line would cross the titles between.
              item.role === 'visual' ||
              (item.face === 'title' && item.role !== 'expansion') ||
              // A card joined to the one above says it continues it by standing there (T97).
              ((item.role === 'main' || item.role === 'thread') && !item.over)
          )
          .map(([id]) => id)
      ),
    [layout]
  )
  const behindIds = useMemo(
    () => new Set([...layout.items].filter(([, item]) => item.behind).map(([id]) => id)),
    [layout]
  )

  return (
    <ToolActivityContext.Provider value={canvas.toolActivity}>
      <HighlightNotesContext.Provider value={highlightNotes}>
        <div
          className={`canvas-view${narrow ? ' is-narrow' : ''}${outlineOpen ? ' has-outline' : ''}`}
        >
          <div
            ref={surfaceRef}
            className={surfaceClasses}
            onPointerDownCapture={handlePickPress}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as Element).closest('.canvas-card, .canvas-link-hit'))
                return
              if (isDoublePress('plane', e.timeStamp)) compose()
            }}
            onMouseDown={handleSurfaceMouseDown}
            onContextMenu={openPlaneMenu}
            onDragOver={materialsDrop.onDragOver}
            onDrop={materialsDrop.onDrop}
          >
            <div ref={worldRef} className={`canvas-world${animating ? ' is-animating' : ''}`}>
              {drawnCards.map((card) => {
                const item = layout.items.get(card.id) ?? PARKED
                const stackLevel = stackRanks.get(card.id) ?? 1
                const dimmed = dimmedIds.has(card.id)
                if (card.kind === 'note') {
                  return (
                    <CanvasNoteView
                      key={card.id}
                      card={card}
                      editing={editingNoteId === card.id}
                      selected={selectedIds.has(card.id)}
                      stackLevel={stackLevel}
                      face={item.face}
                      behind={item.behind ?? 0}
                      pulsing={pulseId === card.id}
                      dimmed={dimmed}
                      continued={pickedIds.has(card.id) || draftParent?.id === card.id}
                      square={item.square}
                      movable={item.role === 'branch' && !item.behind}
                      dragging={drag.draggedId === card.id}
                      onDragStart={startDrag}
                      onClick={handleCardClick}
                      onKeyDown={handleCardKeyDown}
                      onMenu={handleCardMenu}
                      onEdit={setEditingNoteId}
                      onCommit={updateNote}
                    />
                  )
                }
                return (
                  <Activity key={card.id} mode={item === PARKED ? 'hidden' : 'visible'}>
                    <CanvasCardView
                      card={card}
                      rect={card.rect}
                      {...cardContent(card, canvas)}
                      {...actions}
                      face={item.face}
                      drawAhead={keptIds.has(card.id)}
                      role={item.role}
                      hidden={item.hidden}
                      number={numbers.get(card.id)}
                      over={item.over === true}
                      behind={item.behind ?? 0}
                      square={item.square}
                      movable={item.role !== 'main' && item.role !== 'thread' && !item.behind}
                      dragging={drag.draggedId === card.id}
                      continuable={item.role === 'main' && !draft}
                      questionWaiting={composers.waitingAt.has(card.id)}
                      stackLevel={stackLevel}
                      pulsing={pulseId === card.id}
                      dimmed={dimmed}
                      selected={selectedIds.has(card.id)}
                      onPath={false}
                      continued={draftParent?.id === card.id || pickedIds.has(card.id)}
                      pulseTermId={pulseTerm?.cardId === card.id ? pulseTerm.expansionId : null}
                    />
                  </Activity>
                )
              })}
              <CanvasLinks
                cards={viewCards}
                links={links}
                stackRanks={stackRanks}
                surfaceRef={surfaceRef}
                anchors={anchors}
                dragging={false}
                forks={layout.forks}
                held={drag.held}
                selectedIds={selectedIds}
                dimmedIds={dimmedIds}
                editingLinkId={editingLinkId}
                pending={null}
                draftLinks={draftLinks}
                onFollow={handleFollowLink}
                onFollowRelation={handleFollowRelation}
                onSelectLink={handleSelectLink}
                onLinkMenu={handleLinkMenu}
                onEditLink={setEditingLinkId}
                onLabelLink={labelLink}
                quietIds={quietIds}
                behindIds={behindIds}
              />
              {drag.draggedId !== null ? (
                <div
                  className={`canvas-drop-slot is-${layout.items.get(drag.draggedId)?.role ?? 'branch'}`}
                  style={slotStyle(layout.items.get(drag.draggedId))}
                />
              ) : null}
              {draft && draftRect && draft.note ? (
                <CanvasNoteDraft
                  key={draft.key}
                  rect={draftRect}
                  square={layout.draftSquare}
                  onCancel={cancelDraft}
                  onCommit={commitNoteDraft}
                />
              ) : draft && draftRect ? (
                <CanvasDraft
                  key={draft.key}
                  draftKey={draft.key}
                  typed={composers.typed}
                  onTyped={composers.onTyped}
                  rect={draftRect}
                  square={layout.draftSquare}
                  sized={{
                    length: defaultAnswerLengthForWidth(draftRect.w),
                    onLength: setDraftLength
                  }}
                  pictures={draftPictures}
                  picturesRefused={canvas.picturesRefused}
                  placeholder="Ask a question"
                  hint={cards.length === 0 ? FIRST_QUESTION_HINT : undefined}
                  held={false}
                  sessions={draftSessions}
                  parentId={draftParent?.id}
                  sourceCount={draft.sourceIds?.length ?? 0}
                  context={draftChips}
                  contextTokens={draftContextSize.tokens}
                  contextClipped={draftContextSize.clipped}
                  linkTarget={false}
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
                  onCancel={cancelDraft}
                  onSubmit={submitDraft}
                />
              ) : null}
              {expandAt ? (
                <ExpandPrompt state={expandPrompt} inPlace={expandAt} onClose={closeExpandPrompt} />
              ) : null}
            </div>
            {showEmpty ? <CanvasEmpty /> : null}
            {tree !== 'closed' ? (
              <CanvasTreeView
                cards={cards}
                labelOf={(card) => cardLabel(card, canvas)}
                thread={threadIds}
                mainId={mainId}
                size={surfaceBox}
                shape={preferences.treeShape}
                leaving={tree === 'leaving'}
                onPick={pickInTree}
                onDelete={handleDeleteInTree}
                onClose={closeTree}
              />
            ) : null}
          </div>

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
            empty={cards.length === 0}
            exportState={exportState}
            extras={toolbarExtras}
            onRename={canvas.rename}
            onOpenHistory={openCanvasMenu}
            onNew={canvas.newCanvas}
            onExport={() => void handleExport()}
          />

          <CanvasViewBar
            treeOpen={treeOpen}
            helpOpen={helpOpen}
            onToggleTree={() => (treeOpen ? closeTree() : openTree())}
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
              linkingPassage={linkingPassage !== null}
              onUndo={() => {
                clearNotice()
                handleUndo(undo)
              }}
            />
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
          {/* Transform's field, and an edited question's, still float by their text. */}
          {askedUnder ? null : <ExpandPrompt state={expandPrompt} onClose={closeExpandPrompt} />}
          <ExpandSelectionBar state={selection.selectionBar} />
        </div>
      </HighlightNotesContext.Provider>
    </ToolActivityContext.Provider>
  )
}

/** Remounts the board per canvas, so a draft or a read card never carries over. */
function CanvasView(props: CanvasViewProps): React.JSX.Element {
  const { canvas } = props
  const { ensureLoaded, loaded, canvasId } = canvas
  useEffect(() => {
    ensureLoaded()
  }, [ensureLoaded])
  if (!loaded) return <div className="canvas-view" />
  return <CanvasBoard key={canvasId} {...props} />
}

export default CanvasView
