/**
 * The tree view (T89 step 5): zooming out of the linear canvas lands here. Every session's cards
 * as a tree of what continues what, expansions as small points beside the card they expand that
 * grow into their titles while that card is hovered, and the main thread and main card marked
 * (*Convenient Interaction of Canvas*, "tree view"). It eases in from the size the cards had, so
 * it reads as zooming out rather than a mode. A click, or Enter on a node, reads that card.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CanvasCard } from '@delta/core/canvas'
import type { CanvasTreeNode } from '@delta/core/linear-canvas'
import { TREE_LEVEL, canvasTree } from '@delta/core/linear-canvas'

/** Space around the tree inside the view, in screen pixels. */
const TREE_MARGIN = 64
const MAX_TREE_SCALE = 1.25
/** Below this the titles cannot be read, so a larger tree is panned instead of shrunk. */
const MIN_FIT_SCALE = 0.75
const MIN_TREE_SCALE = 0.3
const ZOOM_STEP = 1.15
const NODE_WIDTH = 168
/** How far an expansion's point stands from its card's node. */
const SATELLITE_REACH = 104
const SATELLITE_STEP = 22

interface CanvasTreeViewProps {
  cards: CanvasCard[]
  /** The words a card is known by: its title, else its question or the note's text. */
  labelOf: (card: CanvasCard) => string
  thread: ReadonlySet<string>
  mainId: string | null
  size: { width: number; height: number }
  onPick: (id: string) => void
  /** Zooming in past the largest size goes back to reading. */
  onClose: () => void
}

/** Where each point of a card's expansions stands: alternately right and left, stepping down. */
function satellitePoint(index: number): { x: number; y: number } {
  const side = index % 2 === 0 ? 1 : -1
  const row = Math.floor(index / 2)
  return { x: side * SATELLITE_REACH, y: -SATELLITE_STEP / 2 + row * SATELLITE_STEP }
}

export default function CanvasTreeView({
  cards,
  labelOf,
  thread,
  mainId,
  size,
  onPick,
  onClose
}: CanvasTreeViewProps): React.JSX.Element {
  const nodes = useMemo(() => canvasTree(cards), [cards])
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const [hovered, setHovered] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const mainRef = useRef<HTMLButtonElement>(null)

  // Eased in on the frame after it mounts, from a little larger, as if the view zoomed out.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true))
    mainRef.current?.focus({ preventScroll: true })
    return () => cancelAnimationFrame(frame)
  }, [])

  const bounds = useMemo(() => {
    if (nodes.length === 0) return { x: 0, y: 0, w: 1, h: 1 }
    const xs = nodes.map((node) => node.x)
    const ys = nodes.map((node) => node.y)
    const reach = NODE_WIDTH / 2 + SATELLITE_REACH
    return {
      x: Math.min(...xs) - reach,
      y: Math.min(...ys) - TREE_LEVEL / 2,
      w: Math.max(...xs) - Math.min(...xs) + reach * 2,
      h: Math.max(...ys) - Math.min(...ys) + TREE_LEVEL
    }
  }, [nodes])
  const fit = Math.min(
    MAX_TREE_SCALE,
    (size.width - TREE_MARGIN * 2) / bounds.w,
    (size.height - TREE_MARGIN * 2) / bounds.h
  )
  // The whole tree when it can be read so; else readable, around the main card, and panned.
  const [view, setView] = useState<{ x: number; y: number; scale: number } | null>(null)
  const start = useMemo(() => {
    const scale = Math.max(fit, Math.min(MIN_FIT_SCALE, MAX_TREE_SCALE))
    const main = mainId === null ? undefined : nodeById.get(mainId)
    const centre =
      fit >= MIN_FIT_SCALE || !main
        ? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
        : { x: main.x, y: main.y }
    return {
      x: size.width / 2 - centre.x * scale,
      y: size.height / 2 - centre.y * scale,
      scale
    }
  }, [bounds, fit, mainId, nodeById, size])
  const { scale, ...offset } = view ?? start
  const treeRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef(view ?? start)
  useEffect(() => {
    viewRef.current = view ?? start
  }, [start, view])

  // In the tree view the wheel pans and Ctrl+wheel zooms; zooming in past the largest goes back.
  useEffect(() => {
    const tree = treeRef.current
    if (!tree) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      const current = viewRef.current
      if (e.ctrlKey || e.metaKey) {
        if (e.deltaY < 0 && current.scale >= MAX_TREE_SCALE) {
          onClose()
          return
        }
        const next = Math.min(
          MAX_TREE_SCALE,
          Math.max(MIN_TREE_SCALE, current.scale * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP))
        )
        const box = tree.getBoundingClientRect()
        const at = { x: e.clientX - box.left, y: e.clientY - box.top }
        const k = next / current.scale
        setView({ x: at.x - (at.x - current.x) * k, y: at.y - (at.y - current.y) * k, scale: next })
        return
      }
      const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX
      const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY
      setView({ ...current, x: current.x - dx, y: current.y - dy })
    }
    tree.addEventListener('wheel', onWheel, { passive: false })
    return () => tree.removeEventListener('wheel', onWheel)
  }, [onClose])

  // A drag on the empty tree pans it.
  const dragRef = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null)
  const handlePointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    const current = viewRef.current
    dragRef.current = { x: e.clientX, y: e.clientY, from: { x: current.x, y: current.y } }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handlePointerMove = (e: React.PointerEvent): void => {
    const drag = dragRef.current
    if (!drag) return
    setView({
      ...viewRef.current,
      x: drag.from.x + e.clientX - drag.x,
      y: drag.from.y + e.clientY - drag.y
    })
  }
  // A satellite on the thread (the main card is inside an expansion) marks its point.
  const satelliteOn = (id: string): boolean => thread.has(id)

  const edge = (node: CanvasTreeNode): React.JSX.Element | null => {
    const parent = node.parentId === undefined ? undefined : nodeById.get(node.parentId)
    if (!parent) return null
    const midY = (parent.y + node.y) / 2
    const onThread = thread.has(node.id) && thread.has(parent.id)
    return (
      <path
        key={`e-${node.id}`}
        className={onThread ? 'canvas-tree-edge is-thread' : 'canvas-tree-edge'}
        d={`M ${parent.x} ${parent.y} C ${parent.x} ${midY}, ${node.x} ${midY}, ${node.x} ${node.y}`}
      />
    )
  }

  return (
    <div
      ref={treeRef}
      className={`canvas-tree${shown ? ' is-shown' : ''}`}
      role="tree"
      aria-label="All cards on this canvas"
      style={{ '--tree-scale': scale } as React.CSSProperties}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => (dragRef.current = null)}
      onPointerCancel={() => (dragRef.current = null)}
    >
      <div
        className="canvas-tree-world"
        style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
      >
        <svg className="canvas-tree-lines" aria-hidden="true">
          {nodes.map(edge)}
          {nodes.flatMap((node) =>
            node.satellites.map((id, index) => {
              const at = satellitePoint(index)
              return (
                <line
                  key={`s-${id}`}
                  className="canvas-tree-tether"
                  x1={node.x}
                  y1={node.y}
                  x2={node.x + at.x}
                  y2={node.y + at.y}
                />
              )
            })
          )}
        </svg>
        {nodes.map((node) => {
          const card = byId.get(node.id)
          if (!card) return null
          const open = hovered === node.id
          const classes = [
            'canvas-tree-node',
            `canvas-tree-node--${card.kind}`,
            thread.has(node.id) ? 'is-thread' : '',
            mainId === node.id ? 'is-main' : ''
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <div
              key={node.id}
              className={`canvas-tree-slot${open ? ' is-open' : ''}`}
              style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
              onPointerEnter={() => setHovered(node.id)}
              onPointerLeave={() => setHovered((current) => (current === node.id ? null : current))}
            >
              <button
                ref={mainId === node.id ? mainRef : undefined}
                type="button"
                role="treeitem"
                className={classes}
                style={{ width: NODE_WIDTH }}
                title={labelOf(card)}
                onFocus={() => setHovered(node.id)}
                onClick={() => onPick(node.id)}
              >
                {labelOf(card)}
              </button>
              {node.satellites.map((id, index) => {
                const side = byId.get(id)
                if (!side) return null
                const at = satellitePoint(index)
                return (
                  <button
                    key={id}
                    type="button"
                    className={`canvas-tree-point${satelliteOn(id) ? ' is-thread' : ''}${mainId === id ? ' is-main' : ''}${index % 2 === 0 ? '' : ' is-left'}`}
                    style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
                    title={labelOf(side)}
                    aria-label={labelOf(side)}
                    tabIndex={open ? 0 : -1}
                    onClick={() => onPick(id)}
                  >
                    <span className="canvas-tree-point-label">{labelOf(side)}</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
