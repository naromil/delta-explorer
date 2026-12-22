/**
 * The tree view (T89 step 5): zooming out of the linear canvas lands here. Every session's cards
 * as a tree of what continues what, expansions smaller and in their own colour to the left and right
 * of the card they expand, and the main thread and main card marked (*Convenient Interaction of
 * Canvas*, "tree view"). It eases in from the size the cards had, so
 * it reads as zooming out rather than a mode. A click, or Enter on a node, reads that card; the
 * arrows go from node to node.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CanvasCard, CanvasViewport } from '@delta/core/canvas'
import type { CanvasTreeNode, TreeDirection } from '@delta/core/linear-canvas'
import type { TreeShape } from '@delta/core/board-preferences'
import { TREE_ROW, canvasTree, treeStep } from '@delta/core/linear-canvas'
import type { ViewportMotion } from '../lib/viewport-motion'
import { createViewportMotion } from '../lib/viewport-motion'
import { TREE_MARGIN, treeViewWithin, zoomedAbout } from './tree-position'

const MAX_TREE_SCALE = 1.25
/** Below this the titles cannot be read, so a larger tree is panned instead of shrunk. */
const MIN_FIT_SCALE = 0.75
const MIN_TREE_SCALE = 0.3
const ZOOM_STEP = 1.15
/** What a node reached by key keeps between itself and the edge of the view. */
const FOCUS_MARGIN = 24

interface CanvasTreeViewProps {
  cards: CanvasCard[]
  /** The words a card is known by: its title, else its question or the note's text. */
  labelOf: (card: CanvasCard) => string
  thread: ReadonlySet<string>
  mainId: string | null
  size: { width: number; height: number }
  /** Where expansions stand (T125): beside their card, or below it like branches. */
  shape?: TreeShape
  /** On its way out: it eases back to the size of the cards and takes no more input. */
  leaving: boolean
  onPick: (id: string) => void
  /** Delete on a node: that card goes, not the one read before the tree was opened. */
  onDelete: (id: string) => void
  /** Zooming in past the largest size goes back to reading. */
  onClose: () => void
}

/** How far in from its corner the line to an expansion below a card's own row leaves the card. */
const SIDE_STEM = 18
const ELBOW = 8
const ARROWS: Record<string, TreeDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right'
}

/**
 * The line to an expansion: straight across on its card's row, and out from under the card's
 * corner for the rows below, so it never runs along the line that reaches the card itself.
 */
function sideLine(card: CanvasTreeNode, node: CanvasTreeNode): string {
  const out = node.side === 'left' ? -1 : 1
  const end = node.x - (out * node.width) / 2
  if (node.y === card.y) return `M ${card.x} ${card.y} H ${end}`
  const stem = card.x + out * (card.width / 2 - SIDE_STEM)
  return (
    `M ${stem} ${card.y} V ${node.y - ELBOW} ` +
    `Q ${stem} ${node.y} ${stem + out * ELBOW} ${node.y} H ${end}`
  )
}

export default function CanvasTreeView({
  cards,
  labelOf,
  thread,
  mainId,
  size,
  shape = 'beside',
  leaving,
  onPick,
  onDelete,
  onClose
}: CanvasTreeViewProps): React.JSX.Element {
  const nodes = useMemo(() => canvasTree(cards, shape), [cards, shape])
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const [shown, setShown] = useState(false)
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>())
  const mainIdRef = useRef(mainId)

  const bounds = useMemo(() => {
    if (nodes.length === 0) return { x: 0, y: 0, w: 1, h: 1 }
    const left = Math.min(...nodes.map((node) => node.x - node.width / 2))
    const right = Math.max(...nodes.map((node) => node.x + node.width / 2))
    const bottom = Math.max(...nodes.map((node) => node.y))
    return { x: left, y: -TREE_ROW, w: right - left, h: bottom + TREE_ROW * 2 }
  }, [nodes])
  const fit = Math.min(
    MAX_TREE_SCALE,
    (size.width - TREE_MARGIN * 2) / bounds.w,
    (size.height - TREE_MARGIN * 2) / bounds.h
  )
  // The whole tree when it can be read so; else readable, around the main card, and panned.
  const [view, setView] = useState<CanvasViewport | null>(null)
  const start = useMemo(() => {
    const zoom = Math.max(fit, MIN_FIT_SCALE)
    const main = mainId === null ? undefined : nodeById.get(mainId)
    const centre =
      fit >= MIN_FIT_SCALE || !main
        ? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
        : { x: main.x, y: main.y }
    return treeViewWithin(
      {
        x: size.width / 2 - centre.x * zoom,
        y: size.height / 2 - centre.y * zoom,
        zoom
      },
      bounds,
      size
    )
  }, [bounds, fit, mainId, nodeById, size])

  /* Like the board's plane, the tree is moved frame by frame without rendering it. */
  const treeRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef(start)
  const motionRef = useRef<ViewportMotion | null>(null)
  const paint = useCallback((next: CanvasViewport): void => {
    viewRef.current = next
    const { x, y, zoom } = next
    if (worldRef.current) {
      worldRef.current.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`
    }
    treeRef.current?.style.setProperty('--tree-scale', String(zoom))
  }, [])
  useLayoutEffect(() => paint(view ?? start), [paint, start, view])
  useLayoutEffect(() => {
    const motion = createViewportMotion({
      read: () => viewRef.current,
      paint,
      commit: setView,
      setMoving: (moving) => treeRef.current?.toggleAttribute('data-moving', moving)
    })
    motionRef.current = motion
    return () => motion.cancel()
  }, [paint])
  /** Eases to a view, held to the tree; `immediate` for a drag, which already moves in small steps. */
  const steer = useCallback(
    (change: (view: CanvasViewport) => CanvasViewport, immediate = false): void =>
      motionRef.current?.steer((from) => treeViewWithin(change(from), bounds, size), immediate),
    [bounds, size]
  )

  // Eased in on the frame after it mounts, from a little larger, as if the view zoomed out.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true))
    buttonsRef.current.get(mainIdRef.current ?? '')?.focus({ preventScroll: true })
    return () => cancelAnimationFrame(frame)
  }, [])

  // A node deleted takes the focus with it; the card read then has it, so the arrows go on.
  useEffect(() => {
    if (leaving || document.activeElement !== document.body) return
    buttonsRef.current.get(mainId ?? '')?.focus({ preventScroll: true })
  }, [leaving, mainId, nodes])

  // In the tree view the wheel pans and Ctrl+wheel zooms; zooming in past the largest goes back.
  useEffect(() => {
    const tree = treeRef.current
    if (!tree) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.ctrlKey || e.metaKey) {
        const closer = e.deltaY < 0
        if (closer && viewRef.current.zoom >= MAX_TREE_SCALE) {
          onClose()
          return
        }
        const box = tree.getBoundingClientRect()
        const at = { x: e.clientX - box.left, y: e.clientY - box.top }
        steer((from) => {
          const zoom = from.zoom * (closer ? ZOOM_STEP : 1 / ZOOM_STEP)
          return zoomedAbout(from, Math.min(MAX_TREE_SCALE, Math.max(MIN_TREE_SCALE, zoom)), at)
        })
        return
      }
      const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX
      const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY
      steer((from) => ({ ...from, x: from.x - dx, y: from.y - dy }))
    }
    tree.addEventListener('wheel', onWheel, { passive: false })
    return () => tree.removeEventListener('wheel', onWheel)
  }, [onClose, steer])

  // A drag on the empty tree pans it.
  const dragRef = useRef<{ x: number; y: number; from: CanvasViewport } | null>(null)
  const handlePointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    motionRef.current?.settle()
    dragRef.current = { x: e.clientX, y: e.clientY, from: viewRef.current }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handlePointerMove = (e: React.PointerEvent): void => {
    const drag = dragRef.current
    if (!drag) return
    const { from } = drag
    const to = { ...from, x: from.x + e.clientX - drag.x, y: from.y + e.clientY - drag.y }
    steer(() => to, true)
  }
  // Focus that lands outside the view brings its node in; the tree itself never scrolls.
  const handleFocus = (node: CanvasTreeNode): void => {
    const into = (at: number, half: number, room: number): number =>
      at - half < 0 ? half - at : at + half > room ? room - half - at : 0
    const moved = (from: CanvasViewport): CanvasViewport => ({
      ...from,
      x:
        from.x +
        into(from.x + node.x * from.zoom, (node.width / 2) * from.zoom + FOCUS_MARGIN, size.width),
      y: from.y + into(from.y + node.y * from.zoom, FOCUS_MARGIN * 2, size.height)
    })
    const now = viewRef.current
    const next = moved(now)
    // A view still on its way somewhere may be leaving the node, so that one is always steered.
    if (next.x !== now.x || next.y !== now.y || treeRef.current?.hasAttribute('data-moving')) {
      steer(moved)
    }
  }
  const handleKeyDown = (e: React.KeyboardEvent, node: CanvasTreeNode): void => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Delete' && !e.repeat) onDelete(node.id)
      return
    }
    const direction = ARROWS[e.key]
    if (!direction || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    const next = treeStep(nodes, node, direction, shape)
    if (next) buttonsRef.current.get(next.id)?.focus({ preventScroll: true })
  }

  const edge = (node: CanvasTreeNode): React.JSX.Element | null => {
    const parent = node.parentId === undefined ? undefined : nodeById.get(node.parentId)
    if (!parent) return null
    const classes = [
      'canvas-tree-edge',
      node.side ? 'is-side' : '',
      thread.has(node.id) && thread.has(parent.id) ? 'is-thread' : ''
    ]
      .filter(Boolean)
      .join(' ')
    // A fork spreads only on the way into its row, clear of what stands beside the card.
    const bend = node.y - TREE_ROW * 1.5
    const d =
      node.side && shape === 'beside'
        ? sideLine(parent, node)
        : `M ${parent.x} ${parent.y} V ${bend} C ${parent.x} ${bend + TREE_ROW}, ${node.x} ${bend}, ${node.x} ${node.y}`
    return <path key={node.id} className={classes} d={d} />
  }

  return (
    <div
      ref={treeRef}
      className={`canvas-tree${shown && !leaving ? ' is-shown' : ''}`}
      inert={leaving}
      role="tree"
      aria-label="All cards on this canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => (dragRef.current = null)}
      onPointerCancel={() => (dragRef.current = null)}
    >
      <div ref={worldRef} className="canvas-tree-world">
        <svg className="canvas-tree-lines" aria-hidden="true">
          {/* The thread's line last, so no other crosses over it. */}
          {nodes.filter((node) => !thread.has(node.id)).map(edge)}
          {nodes.filter((node) => thread.has(node.id)).map(edge)}
        </svg>
        {nodes.map((node) => {
          const card = byId.get(node.id)
          if (!card) return null
          const classes = [
            'canvas-tree-node',
            `canvas-tree-node--${card.kind}`,
            node.side ? 'is-side' : '',
            thread.has(node.id) ? 'is-thread' : '',
            mainId === node.id ? 'is-main' : ''
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <button
              key={node.id}
              ref={(button) => {
                if (button) buttonsRef.current.set(node.id, button)
                else buttonsRef.current.delete(node.id)
              }}
              type="button"
              role="treeitem"
              className={classes}
              style={{ width: node.width, transform: `translate(${node.x}px, ${node.y}px)` }}
              title={labelOf(card)}
              onFocus={() => handleFocus(node)}
              onKeyDown={(e) => handleKeyDown(e, node)}
              onClick={() => onPick(node.id)}
            >
              {labelOf(card)}
            </button>
          )
        })}
      </div>
    </div>
  )
}
