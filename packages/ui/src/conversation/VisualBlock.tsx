import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { VisualBlockKind } from '@delta/core/prompts'
import type { Vars } from '../lib/math-expression'
import { layoutNetwork } from '../lib/network-layout'
import type { LayoutPoint } from '../lib/network-layout'
import type {
  ChartFrame,
  Graph,
  GraphParam,
  LayoutNode,
  NetworkEdge,
  TraceFrame,
  TracePart,
  Visual,
  VisualItem,
  VisualSection,
  VisualTreeNode
} from '../lib/visuals'
import { parseVisual, startValues } from '../lib/visuals'
import { constant, parameterCorners } from '../lib/sliders'
import { renderMath } from '../lib/math'
import type { DrawnShape, SceneEnd, SceneVisual } from '../lib/scene'
import { drawScene, firstSceneStep, sceneView, shapeBetween, shapeShift } from '../lib/scene'
import type {
  LabelAnchor,
  LabelObstacle,
  LabelPlacement,
  LabelRequest,
  LabelSpot
} from '../lib/scene-labels'
import { labelsExtent, placeLabels, settleLabels } from '../lib/scene-labels'

/**
 * A diagram drawn from a fenced block. Everything is a span, because inside an expansion frame
 * the markdown host is itself a span; CSS gives them their boxes. The block is one selection
 * atom, like the code block it replaces, and "Text" shows the source it was drawn from.
 *
 * Diagrams that move are paced by the reader: ordered ones rest showing everything and step
 * on request, a chart or trace with frames always stands on one, and a graph's parameters
 * are sliders. Motion between states is CSS, so `prefers-reduced-motion` turns it off there.
 */

interface VisualBlockProps {
  'data-kind'?: string
  'data-source'?: string
  'data-atom-start'?: number
  'data-atom-end'?: number
}

/* ---- Stepping ---- */

const STEP_MS = 1700

type IconName = 'play' | 'pause' | 'back' | 'forward'

const ICON_PATHS: Record<IconName, string> = {
  play: 'M4 2.5v11l9-5.5z',
  pause: 'M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z',
  back: 'M10.5 2.5L5 8l5.5 5.5',
  forward: 'M5.5 2.5L11 8l-5.5 5.5'
}

function Icon({ name }: { name: IconName }): React.JSX.Element {
  const stroked = name === 'back' || name === 'forward'
  return (
    <svg
      className={`md-visual-icon${stroked ? ' is-stroked' : ''}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

/** `is-current` for the step being shown, `is-ahead` for those not reached; nothing at rest. */
function stepClass(index: number, step: number | null): string {
  if (step === null) return ''
  return index === step ? ' is-current' : index > step ? ' is-ahead' : ''
}

/**
 * A diagram with `count` states and the controls to move through them. With `rest` it starts
 * on none (`step` is null and everything shows, as a static diagram would); otherwise it
 * always stands on one. Play walks to the last state and stops there.
 */
function Stepped({
  count,
  rest,
  label,
  duration,
  children
}: {
  count: number
  rest: boolean
  label?: (step: number) => string
  /** How long a step stays when playing, in ms; `STEP_MS` when left out. */
  duration?: (step: number) => number | undefined
  children: (step: number | null) => React.JSX.Element
}): React.JSX.Element {
  const [at, setAt] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const last = count - 1
  const step = at === null ? (rest ? null : 0) : Math.min(at, last)

  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(
      () => {
        const next = Math.min((step ?? -1) + 1, last)
        setAt(next)
        if (next >= last) setPlaying(false)
      },
      (step === null ? undefined : duration?.(step)) ?? STEP_MS
    )
    return () => window.clearTimeout(timer)
  }, [playing, step, last, duration])

  const go = (next: number): void => {
    setPlaying(false)
    setAt(Math.min(last, Math.max(0, next)))
  }
  const togglePlay = (): void => {
    if (playing) return setPlaying(false)
    if (step === null || step >= last) setAt(0)
    setPlaying(true)
  }

  return (
    <span className="md-visual-stepped" data-stepping={step === null ? undefined : ''}>
      {children(step)}
      {count > 1 ? (
        <span className="md-visual-controls">
          <button
            type="button"
            className="md-visual-control"
            title="Previous step"
            disabled={step === null || step === 0}
            onClick={() => go((step ?? 0) - 1)}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="md-visual-control"
            title={playing ? 'Pause' : 'Play step by step'}
            onClick={togglePlay}
          >
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button
            type="button"
            className="md-visual-control"
            title="Next step"
            disabled={step !== null && step >= last}
            onClick={() => go((step ?? -1) + 1)}
          >
            <Icon name="forward" />
          </button>
          <span className="md-visual-progress">
            {step === null ? `${count} steps` : `${step + 1} / ${count}`}
            {step !== null && label?.(step) ? ` · ${label(step)}` : ''}
          </span>
          {rest && step !== null ? (
            <button
              type="button"
              className="md-visual-control md-visual-control--text"
              title="Show every step again"
              onClick={() => {
                setPlaying(false)
                setAt(null)
              }}
            >
              Show all
            </button>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}

function ItemText({ item }: { item: VisualItem }): React.JSX.Element {
  return (
    <>
      <span className="md-visual-title">{item.title}</span>
      {item.detail ? <span className="md-visual-detail">{item.detail}</span> : null}
    </>
  )
}

function Flow({ items, step }: { items: VisualItem[]; step: number | null }): React.JSX.Element {
  return (
    <span className="md-visual-flow">
      {items.map((item, index) => (
        <span key={index} className={`md-visual-step${stepClass(index, step)}`}>
          {index > 0 ? <span className="md-visual-arrow" aria-hidden="true" /> : null}
          <span className="md-visual-box">
            <span className="md-visual-index">{index + 1}</span>
            <ItemText item={item} />
          </span>
        </span>
      ))}
    </span>
  )
}

const RING = 38

function ringPoint(angle: number): { x: number; y: number } {
  return { x: 50 + RING * Math.cos(angle), y: 50 + RING * Math.sin(angle) }
}

/** Stages on a ring, with an arrow along it from each to the next. */
function Cycle({ items, step }: { items: VisualItem[]; step: number | null }): React.JSX.Element {
  const markerId = `md-visual-arrow-${useId().replace(/:/g, '')}`
  const angleOf = (index: number): number => (index / items.length) * 2 * Math.PI - Math.PI / 2
  // Arcs leave room for the stage boxes, which sit over the ring.
  const pad = Math.min(0.42, Math.PI / items.length - 0.08)
  const arcs =
    items.length < 2
      ? []
      : items.map((_, index) => {
          const from = ringPoint(angleOf(index) + pad)
          const to = ringPoint(angleOf(index + 1) - pad)
          return `M ${from.x} ${from.y} A ${RING} ${RING} 0 0 1 ${to.x} ${to.y}`
        })
  return (
    <span className="md-visual-cycle">
      <span className="md-visual-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M1 1.5L9 5l-8 3.5z" />
            </marker>
          </defs>
          {arcs.map((d, index) => (
            // Arc `index` leads into stage `index + 1`, so it belongs to that step.
            <path
              key={index}
              className={stepClass(index + 1, step).trim() || undefined}
              d={d}
              markerEnd={`url(#${markerId})`}
            />
          ))}
        </svg>
        {items.map((item, index) => {
          const point = ringPoint(angleOf(index))
          return (
            <span
              key={index}
              className={`md-visual-box md-visual-stage${stepClass(index, step)}`}
              style={{ left: `${point.x}%`, top: `${point.y}%` }}
            >
              <ItemText item={item} />
            </span>
          )
        })}
      </span>
      {/* Narrow cards cannot fit a ring; this list replaces it there (see markdown.css). */}
      <span className="md-visual-cycle-list">
        <Flow items={items} step={step} />
        <span className="md-visual-repeat">↻ then back to {items[0]?.title}</span>
      </span>
    </span>
  )
}

function Timeline({
  items,
  step
}: {
  items: VisualItem[]
  step: number | null
}): React.JSX.Element {
  return (
    <span className="md-visual-timeline">
      {items.map((item, index) => (
        <span key={index} className={`md-visual-event${stepClass(index, step)}`}>
          <span className="md-visual-dot" aria-hidden="true" />
          <span className="md-visual-when">{item.title}</span>
          {item.detail ? <span className="md-visual-detail">{item.detail}</span> : null}
        </span>
      ))}
    </span>
  )
}

/** Every node's place in the order the tree was written, which is the order it plays in. */
function treeOrder(roots: VisualTreeNode[]): Map<VisualTreeNode, number> {
  const order = new Map<VisualTreeNode, number>()
  const walk = (node: VisualTreeNode): void => {
    order.set(node, order.size)
    node.children.forEach(walk)
  }
  roots.forEach(walk)
  return order
}

interface TreeStep {
  order: Map<VisualTreeNode, number>
  step: number | null
}

function TreeNode({
  node,
  depth,
  at
}: {
  node: VisualTreeNode
  depth: number
  at: TreeStep
}): React.JSX.Element {
  return (
    <span className={`md-visual-node${depth === 0 ? ' is-root' : ''}`}>
      <span className={`md-visual-box${stepClass(at.order.get(node) ?? 0, at.step)}`}>
        <ItemText item={node} />
      </span>
      {node.children.length > 0 ? (
        <span className="md-visual-children">
          {node.children.map((child, index) => (
            <TreeNode key={index} node={child} depth={depth + 1} at={at} />
          ))}
        </span>
      ) : null}
    </span>
  )
}

function Tree({ roots }: { roots: VisualTreeNode[] }): React.JSX.Element {
  const order = useMemo(() => treeOrder(roots), [roots])
  return (
    <Stepped count={order.size} rest>
      {(step) => (
        <span className="md-visual-tree">
          {roots.map((root, index) => (
            <TreeNode key={index} node={root} depth={0} at={{ order, step }} />
          ))}
        </span>
      )}
    </Stepped>
  )
}

function SectionItems({ items }: { items: string[] }): React.JSX.Element {
  return (
    <span className="md-visual-items">
      {items.map((item, index) => (
        <span key={index} className="md-visual-item">
          {item}
        </span>
      ))}
    </span>
  )
}

const EMPTY_SECTION: VisualSection = { heading: '', items: [] }

function Venn({ sections }: { sections: VisualSection[] }): React.JSX.Element {
  const [left = EMPTY_SECTION, right = EMPTY_SECTION, both = EMPTY_SECTION] = sections
  return (
    <span className="md-visual-venn">
      <span className="md-visual-set md-visual-set--left" aria-hidden="true" />
      <span className="md-visual-set md-visual-set--right" aria-hidden="true" />
      <span className="md-visual-region">
        <span className="md-visual-title">{left.heading}</span>
        <SectionItems items={left.items} />
      </span>
      <span className="md-visual-region md-visual-region--both">
        <span className="md-visual-title">{both.heading || 'Both'}</span>
        <SectionItems items={both.items} />
      </span>
      <span className="md-visual-region">
        <span className="md-visual-title">{right.heading}</span>
        <SectionItems items={right.items} />
      </span>
    </span>
  )
}

function Matrix({
  sections,
  x,
  y
}: {
  sections: VisualSection[]
  x?: [string, string]
  y?: [string, string]
}): React.JSX.Element {
  const cells = [0, 1, 2, 3].map((index) => sections[index] ?? EMPTY_SECTION)
  return (
    <span className={`md-visual-matrix${y ? ' has-y' : ''}${x ? ' has-x' : ''}`}>
      {y ? (
        <span className="md-visual-axis md-visual-axis--y" aria-label="Vertical axis">
          <span>{y[1]}</span>
          <span>{y[0]}</span>
        </span>
      ) : null}
      <span className="md-visual-quadrants">
        {cells.map((cell, index) => (
          <span key={index} className="md-visual-quadrant">
            {cell.heading ? <span className="md-visual-title">{cell.heading}</span> : null}
            <SectionItems items={cell.items} />
          </span>
        ))}
      </span>
      {x ? (
        <span className="md-visual-axis md-visual-axis--x" aria-label="Horizontal axis">
          <span>{x[0]}</span>
          <span>{x[1]} →</span>
        </span>
      ) : null}
    </span>
  )
}

/* ---- Network ---- */

/** The drawing's own units; the box keeps this shape, so they scale evenly. */
const NET = { width: 150, height: 100, padX: 20, padY: 9, gapX: 36, gapY: 19 }
/** How far a link bows aside when another joins the same two nodes. */
const NET_BEND = 9
const NET_LOOP = 7

interface NetworkLine {
  d: string
  label: LayoutPoint
  /** The line as points, from one node's centre to the other's; empty for a ring. */
  along: LayoutPoint[]
  /** Arrowheads: where each sits and the way it points, in degrees. */
  heads: Array<LayoutPoint & { angle: number }>
}

function curvePoint(a: LayoutPoint, c: LayoutPoint, b: LayoutPoint, t: number): LayoutPoint {
  const u = 1 - t
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y
  }
}

function headAt(
  a: LayoutPoint,
  c: LayoutPoint,
  b: LayoutPoint,
  t: number,
  backwards: boolean
): LayoutPoint & { angle: number } {
  const here = curvePoint(a, c, b, t)
  const next = curvePoint(a, c, b, t + (backwards ? -0.02 : 0.02))
  return { ...here, angle: (Math.atan2(next.y - here.y, next.x - here.x) * 180) / Math.PI }
}

/** A link that returns to its own node: a ring on the node's outer side. */
function loopLine(at: LayoutPoint, directed: boolean): NetworkLine {
  const dx = at.x - NET.width / 2
  const dy = at.y - NET.height / 2
  const length = Math.hypot(dx, dy)
  const out = length < 1 ? { x: 0, y: -1 } : { x: dx / length, y: dy / length }
  const centre = { x: at.x + out.x * NET_LOOP * 1.9, y: at.y + out.y * NET_LOOP * 1.9 }
  const far = { x: centre.x + out.x * NET_LOOP, y: centre.y + out.y * NET_LOOP }
  const near = { x: centre.x - out.x * NET_LOOP, y: centre.y - out.y * NET_LOOP }
  return {
    d: `M ${near.x} ${near.y} A ${NET_LOOP} ${NET_LOOP} 0 1 1 ${far.x} ${far.y} A ${NET_LOOP} ${NET_LOOP} 0 1 1 ${near.x} ${near.y}`,
    label: { x: far.x + out.x * 5, y: far.y + out.y * 5 },
    along: [],
    heads: directed ? [{ ...far, angle: (Math.atan2(out.x, -out.y) * 180) / Math.PI }] : []
  }
}

/**
 * Each link as a curve between its nodes' centres, which the node boxes cover. So an arrowhead
 * sits along the line rather than at its end, where a box of unknown size would hide it.
 */
function networkLines(edges: NetworkEdge[], points: LayoutPoint[]): NetworkLine[] {
  return edges.map((edge, index) => {
    const a = points[edge.from]
    const b = points[edge.to]
    if (edge.from === edge.to) return loopLine(a, edge.direction !== 'none')
    const shared = edges.some(
      (other, at) =>
        at !== index &&
        ((other.from === edge.from && other.to === edge.to) ||
          (other.from === edge.to && other.to === edge.from))
    )
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
    // Sideways as seen along the link, so the link back bows the other way.
    const bend = shared ? NET_BEND : 0
    const c = {
      x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * bend,
      y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * bend
    }
    return {
      d: `M ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`,
      label: curvePoint(a, c, b, 0.5),
      along: Array.from({ length: 21 }, (_, at) => curvePoint(a, c, b, at / 20)),
      heads: [
        ...(edge.direction === 'none' ? [] : [headAt(a, c, b, 0.72, false)]),
        ...(edge.direction === 'both' ? [headAt(a, c, b, 0.28, true)] : [])
      ]
    }
  })
}

const LINK_MARK: Record<NetworkEdge['direction'], string> = { forward: '→', both: '↔', none: '—' }

/** Kept clear round a node's box, and how much of a link's words nodes may hide before the plane
 * is too narrow for them. */
const NODE_ROOM = { x: 6, y: 4 }
const HIDDEN_WORDS = 0.2
/** Where on its line a link's words may stand, as an index into `along`, and what each costs. */
const LINK_SPOTS: Array<[number, number]> = [10, 9, 11, 8, 12, 7, 13, 6, 14, 5, 15].map((at) => [
  at,
  Math.abs(at - 10) * 1.5
])

/**
 * Where each link's words go, in the plane's units: on their own line, near its middle, clear of
 * the nodes, of other links and of each other. The boxes are measured as they are drawn, since
 * their words wrap; until then every label is at its line's middle. `crowded` when the plane is
 * too narrow for them: a node would hide a good part of the words wherever they stood.
 */
function useLinkLabels(
  lines: NetworkLine[],
  points: LayoutPoint[]
): { plane: React.RefObject<HTMLSpanElement | null>; labels: LayoutPoint[]; crowded: boolean } {
  const plane = useRef<HTMLSpanElement>(null)
  const [crowded, setCrowded] = useState(false)
  const middles = useMemo(() => lines.map((line) => line.label), [lines])
  const [placed, setPlaced] = useState(middles)
  useLayoutEffect(() => {
    const element = plane.current
    if (!element) return
    const place = (): void => {
      const width = element.offsetWidth
      const height = element.offsetHeight
      if (width === 0 || height === 0) return
      const pixel = ({ x, y }: LayoutPoint): Pixel => [
        (x / NET.width) * width,
        (y / NET.height) * height
      ]
      const areaAt = (at: Pixel, w: number, h: number): LabelObstacle & { type: 'area' } => ({
        type: 'area',
        x: at[0] - w / 2,
        y: at[1] - h / 2,
        w,
        h
      })
      const nodes = [...element.querySelectorAll<HTMLElement>('.md-network-node')].map((node, at) =>
        areaAt(pixel(points[at]), node.offsetWidth + NODE_ROOM.x, node.offsetHeight + NODE_ROOM.y)
      )
      const heads = lines.flatMap((line) => line.heads.map((head) => areaAt(pixel(head), 14, 12)))
      const next = [...middles]
      const taken: LabelObstacle[] = []
      let hides = false
      for (const label of element.querySelectorAll<HTMLElement>('.md-network-label')) {
        const index = Number(label.dataset.link)
        const own = lines[index]
        if (!own || own.along.length === 0) continue
        const others = lines.flatMap((line) =>
          line === own
            ? []
            : line.along.slice(1).map((to, at): LabelObstacle => ({
                type: 'segment',
                a: pixel(line.along[at]),
                b: pixel(to)
              }))
        )
        const { spots } = placeLabels(
          [
            {
              width: label.offsetWidth,
              ascent: label.offsetHeight / 2,
              descent: label.offsetHeight / 2,
              margin: 0,
              spots: LINK_SPOTS.map(([at, cost]) => ({
                at: pixel(own.along[at]),
                anchor: 'middle',
                cost
              }))
            }
          ],
          [...nodes, ...heads, ...others, ...taken],
          { width, height }
        )
        const spot = spots[0]
        if (!spot) continue
        next[index] = { x: (spot.at[0] / width) * NET.width, y: (spot.at[1] / height) * NET.height }
        // Words over words are worse than words over a line.
        const box = areaAt(spot.at, label.offsetWidth, label.offsetHeight)
        taken.push(box, box, box)
        const [w, h] = [label.offsetWidth, label.offsetHeight]
        const hidden = nodes.reduce((sum, node) => {
          const x = (node.w - NODE_ROOM.x + w) / 2 - Math.abs(node.x + node.w / 2 - spot.at[0])
          const y = (node.h - NODE_ROOM.y + h) / 2 - Math.abs(node.y + node.h / 2 - spot.at[1])
          return sum + Math.max(0, Math.min(x, w)) * Math.max(0, Math.min(y, h))
        }, 0)
        hides ||= hidden > w * h * HIDDEN_WORDS
      }
      setCrowded(hides)
      setPlaced((current) =>
        current.length === next.length &&
        current.every((at, index) => at.x === next[index].x && at.y === next[index].y)
          ? current
          : next
      )
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => observer.disconnect()
  }, [lines, points, middles])
  return { plane, labels: placed.length === lines.length ? placed : middles, crowded }
}

/** A few short names fit a plane of any width; more turn into a list on a narrow card. */
const SMALL_NETWORK = { nodes: 5, words: 6 }

function isSmallNetwork(nodes: string[], edges: NetworkEdge[]): boolean {
  return (
    nodes.length <= SMALL_NETWORK.nodes &&
    [...nodes, ...edges.map((edge) => edge.label ?? '')].every(
      (words) => words.length <= SMALL_NETWORK.words
    )
  )
}

/** Nodes joined by labelled links; a step is one link, in the order they were written. */
function Network({
  nodes,
  edges,
  step
}: {
  nodes: string[]
  edges: NetworkEdge[]
  step: number | null
}): React.JSX.Element {
  const points = useMemo(() => layoutNetwork(nodes.length, edges, NET), [nodes.length, edges])
  const lines = useMemo(() => networkLines(edges, points), [edges, points])
  const { plane, labels, crowded } = useLinkLabels(lines, points)
  const left = (x: number): string => `${(x / NET.width) * 100}%`
  const top = (y: number): string => `${(y / NET.height) * 100}%`
  /** A node appears with the first link that names it; one no link names is always there. */
  const nodeClass = (index: number): string => {
    if (step === null) return ''
    const first = edges.findIndex((edge) => edge.from === index || edge.to === index)
    const current = edges[step]
    if (current && (current.from === index || current.to === index)) return ' is-current'
    return first > step ? ' is-ahead' : ''
  }
  return (
    <span
      className={`md-visual-network${isSmallNetwork(nodes, edges) ? ' is-small' : crowded ? ' is-crowded' : ''}`}
    >
      <span ref={plane} className={`md-network-plane${nodes.length > 7 ? ' is-dense' : ''}`}>
        <svg viewBox={`0 0 ${NET.width} ${NET.height}`} aria-hidden="true">
          {lines.map((line, index) => (
            <g key={index} className={stepClass(index, step).trim() || undefined}>
              <path className="md-network-link" d={line.d} />
              {line.heads.map((head, at) => (
                <path
                  key={at}
                  className="md-network-head"
                  d="M-2.6 -2L2.6 0L-2.6 2z"
                  transform={`translate(${head.x} ${head.y}) rotate(${head.angle})`}
                />
              ))}
            </g>
          ))}
        </svg>
        {nodes.map((node, index) => (
          <span
            key={index}
            className={`md-visual-box md-network-node${nodeClass(index)}`}
            style={{ left: left(points[index].x), top: top(points[index].y) }}
          >
            <span className="md-visual-title">{node}</span>
          </span>
        ))}
        {edges.map((edge, index) =>
          edge.label ? (
            <span
              key={index}
              data-link={index}
              className={`md-network-label${stepClass(index, step)}`}
              style={{ left: left(labels[index].x), top: top(labels[index].y) }}
            >
              {edge.label}
            </span>
          ) : null
        )}
      </span>
      {/* Where the plane cannot fit its words, this list replaces it (see markdown.css). */}
      <span className="md-network-list">
        {edges.map((edge, index) => (
          <span key={index} className={`md-network-row${stepClass(index, step)}`}>
            <span className="md-visual-title">
              {nodes[edge.from]} {LINK_MARK[edge.direction]} {nodes[edge.to]}
            </span>
            {edge.label ? <span className="md-visual-detail">{edge.label}</span> : null}
          </span>
        ))}
      </span>
    </span>
  )
}

/* ---- Graph ---- */

const PLOT = { w: 400, h: 250, left: 34, right: 10, top: 10, bottom: 22 }
const SAMPLES = 400
const DEFAULT_X: [number, number] = [-5, 5]

/** 1, 2 or 5 times a power of ten, giving about `count` steps over `span`. */
function niceStep(span: number, count: number): number {
  const raw = span / count
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  const scaled = raw / power
  return (scaled < 1.5 ? 1 : scaled < 3.5 ? 2 : scaled < 7.5 ? 5 : 10) * power
}

function ticks([low, high]: [number, number], count: number): number[] {
  const step = niceStep(high - low, count)
  const first = Math.ceil(low / step) * step
  const values: number[] = []
  for (let value = first; value <= high + step / 1e6; value += step) {
    values.push(Math.abs(value) < step / 1e6 ? 0 : value)
  }
  return values
}

function formatTick(value: number): string {
  return Number(value.toPrecision(4)).toString()
}

/** Steady digits for the slider's span, so the number does not jitter in width as it plays. */
function formatParameter(value: number, param: GraphParam): string {
  const span = param.max - param.min
  return value.toFixed(span >= 100 ? 0 : span >= 10 ? 1 : 2)
}

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))]
}

function xDomain(graph: Graph, corners: Vars[]): [number, number] {
  if (graph.xRange) return graph.xRange
  const marks = corners
    .flatMap((vars) => [
      ...graph.points.map((p) => p.x(NaN, vars)),
      ...graph.verticals.map((v) => v.x(NaN, vars))
    ])
    .filter((x) => Number.isFinite(x))
  if (marks.length === 0) return DEFAULT_X
  const low = Math.min(DEFAULT_X[0], ...marks.map((x) => x - 1))
  const high = Math.max(DEFAULT_X[1], ...marks.map((x) => x + 1))
  return [low, high]
}

/** Fitted to the curves, ignoring the extreme 2% each way so an asymptote cannot flatten them. */
function yDomain(graph: Graph, xs: number[], corners: Vars[]): [number, number] {
  if (graph.yRange) return graph.yRange
  // Fewer samples per corner when there are many, so a graph with sliders costs about the same.
  const sampled = corners.length > 1 ? xs.filter((_, index) => index % 4 === 0) : xs
  const values = corners
    .flatMap((vars) => graph.curves.flatMap((curve) => sampled.map((x) => curve.fn(x, vars))))
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => a - b)
  const marks = corners
    .flatMap((vars) => graph.points.map((p) => p.y(NaN, vars)))
    .filter((y) => Number.isFinite(y))
  const low = Math.min(...(values.length ? [quantile(values, 0.02)] : []), ...marks)
  const high = Math.max(...(values.length ? [quantile(values, 0.98)] : []), ...marks)
  if (!Number.isFinite(low) || !Number.isFinite(high)) return [-5, 5]
  const span = high - low || Math.max(1, Math.abs(high))
  return [low - span * 0.1, high + span * 0.1]
}

function graphView(graph: Graph): { xs: number[]; x: [number, number]; y: [number, number] } {
  const corners = parameterCorners(graph.params)
  const x = xDomain(graph, corners)
  const xs = Array.from({ length: SAMPLES + 1 }, (_, i) => x[0] + ((x[1] - x[0]) * i) / SAMPLES)
  return { xs, x, y: yDomain(graph, xs, corners) }
}

/** One sweep of a playing slider from end to end. */
const SWEEP_MS = 3500
/** A button's change from one end to the other. */
const PRESS_MS = 700

/** The reader's own setting, or a page that only takes a picture (`data-still` on its root). */
const reducedMotion = (): boolean =>
  document.documentElement.hasAttribute('data-still') ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

/** Eased at both ends, as a hand would carry it. */
function easeInOut(time: number): number {
  return time < 0.5 ? 4 * time ** 3 : 1 - (-2 * time + 2) ** 3 / 2
}

/** 0 → 1 → 0 as `phase` goes 0 → 1 → 2, and round again. */
function triangle(phase: number): number {
  const turn = ((phase % 2) + 2) % 2
  return turn <= 1 ? turn : 2 - turn
}

interface Playing {
  name: string
  /** Where on the way up the slider stood when play was pressed, from 0 to 1. */
  from: number
  /** The end a button sends it to, where it stops; a slider goes back and forth. */
  to?: 0 | 1
}

/** The sliders' values: where the reader left each, or where it starts. */
function useParameters(params: GraphParam[]): {
  values: Vars
  playing: string | null
  set: (name: string, value: number) => void
  togglePlay: (param: GraphParam) => void
  /** Sends a button's value to its other end. */
  press: (param: GraphParam) => void
} {
  const [moved, setMoved] = useState<Vars>({})
  const [playing, setPlaying] = useState<Playing | null>(null)
  const values = useMemo(() => {
    const start = startValues(params)
    return Object.fromEntries(
      params.map((param) => [
        param.name,
        Math.min(param.max, Math.max(param.min, moved[param.name] ?? start[param.name]))
      ])
    )
  }, [params, moved])

  useEffect(() => {
    const param = playing && params.find((candidate) => candidate.name === playing.name)
    if (!playing || !param) return
    let frame = 0
    let began: number | null = null
    const tick = (now: number): void => {
      began ??= now
      const { from, to } = playing
      const time = to === undefined ? 0 : Math.min(1, (now - began) / PRESS_MS)
      const along =
        to === undefined
          ? triangle(from + (now - began) / SWEEP_MS)
          : from + (to - from) * easeInOut(time)
      setMoved((current) => ({
        ...current,
        [param.name]: param.min + along * (param.max - param.min)
      }))
      if (time < 1) frame = requestAnimationFrame(tick)
      else setPlaying(null)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, params])

  return {
    values,
    playing: playing?.name ?? null,
    set: (name, value) => {
      setPlaying(null)
      setMoved((current) => ({ ...current, [name]: value }))
    },
    togglePlay: (param) => {
      if (playing?.name === param.name) return setPlaying(null)
      // From the top, `triangle` leads back down.
      setPlaying({
        name: param.name,
        from: (values[param.name] - param.min) / (param.max - param.min)
      })
    },
    press: (param) => {
      const from = values[param.name]
      // Pressed on its way, it turns round.
      const to = playing?.name === param.name && playing.to === 1 ? 0 : from < 0.5 ? 1 : 0
      if (!reducedMotion()) return setPlaying({ name: param.name, from, to })
      setPlaying(null)
      setMoved((current) => ({ ...current, [param.name]: to }))
    }
  }
}

/**
 * A slider's value, which the reader may also type (T70): a number or an expression without x
 * (`pi/2`, `sqrt(2)`), taken on Enter or when the field is left and kept between the slider's
 * ends. Escape, or text that is not a number, puts the shown value back.
 */
function ParameterValue({
  param,
  value,
  onSet
}: {
  param: GraphParam
  value: number
  onSet: (value: number) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  // Escape blurs the field, and the blur must not take the text it just dropped.
  const dropped = useRef(false)
  const shown = formatParameter(value, param)
  const commit = (): void => {
    const text = dropped.current ? null : draft
    dropped.current = false
    setDraft(null)
    if (text === null) return
    const typed = constant(text)
    if (typed !== null) onSet(Math.min(param.max, Math.max(param.min, typed)))
  }
  return (
    <label className="md-graph-param-value">
      <span>{param.name} =</span>
      <input
        type="text"
        inputMode="decimal"
        className="md-graph-param-input"
        aria-label={`Type the value of ${param.name} (${formatParameter(param.min, param)} to ${formatParameter(param.max, param)})`}
        title={`Type a value from ${formatParameter(param.min, param)} to ${formatParameter(param.max, param)}`}
        spellCheck={false}
        size={Math.max(4, shown.length + 1)}
        value={draft ?? shown}
        onFocus={(e) => {
          dropped.current = false
          setDraft(shown)
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            dropped.current = true
            e.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

/** A row per slider: play it back and forth, its value, and the slider itself; buttons in one. */
function ParameterSliders({
  params,
  parameters
}: {
  params: GraphParam[]
  parameters: ReturnType<typeof useParameters>
}): React.JSX.Element {
  const buttons = params.filter((param) => param.button !== undefined)
  return (
    <>
      {buttons.length > 0 ? (
        <span className="md-visual-controls">
          {buttons.map((param) => (
            <button
              key={param.name}
              type="button"
              className="md-visual-control md-visual-control--text"
              aria-pressed={parameters.values[param.name] >= 0.5}
              onClick={() => parameters.press(param)}
            >
              {param.button}
            </button>
          ))}
        </span>
      ) : null}
      {params.map((param) => {
        if (param.button !== undefined) return null
        const value = parameters.values[param.name]
        const isPlaying = parameters.playing === param.name
        return (
          <span key={param.name} className="md-graph-param">
            <button
              type="button"
              className="md-visual-control"
              title={isPlaying ? 'Pause' : `Play ${param.name} back and forth`}
              onClick={() => parameters.togglePlay(param)}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} />
            </button>
            <ParameterValue
              param={param}
              value={value}
              onSet={(next) => parameters.set(param.name, next)}
            />
            <input
              type="range"
              className="md-graph-slider"
              aria-label={`Value of ${param.name}`}
              min={param.min}
              max={param.max}
              step="any"
              value={value}
              onChange={(e) => parameters.set(param.name, Number(e.target.value))}
            />
          </span>
        )
      })}
    </>
  )
}

/** The sides of its point a label may take, the usual one first; `dy` is to its baseline. */
const POINT_SIDES: Array<{ dx: number; dy: number; anchor: LabelAnchor; cost: number }> = [
  { dx: 6, dy: -6, anchor: 'start', cost: 0 },
  { dx: 6, dy: 13, anchor: 'start', cost: 3 },
  { dx: -6, dy: -6, anchor: 'end', cost: 3 },
  { dx: -6, dy: 13, anchor: 'end', cost: 4 },
  { dx: 0, dy: -20, anchor: 'middle', cost: 7 },
  { dx: 0, dy: 26, anchor: 'middle', cost: 7 }
]
/** Values tried of each slider when choosing the sides, and points taken along each curve. */
const SIDE_STOPS = 5
const SIDE_SAMPLES = 40

/**
 * The side of its point each label stands on, clear of the curves and of the other labels as well
 * as one side can be wherever the sliders are: a label that changed sides on the way would jump.
 */
function pointSides(graph: Graph, view: { x: [number, number]; y: [number, number] }): number[] {
  const [w, h] = [PLOT.w - PLOT.left - PLOT.right, PLOT.h - PLOT.top - PLOT.bottom]
  const [[x0, x1], [y0, y1]] = [view.x, view.y]
  const pixel = (x: number, y: number): Pixel => [
    ((x - x0) / (x1 - x0)) * w,
    ((y1 - y) / (y1 - y0)) * h
  ]
  const inView = ([x, y]: Pixel): boolean => x >= 0 && x <= w && y >= 0 && y <= h
  const start = startValues(graph.params)
  const moments = [
    start,
    ...graph.params.flatMap(({ name, min, max }) =>
      Array.from({ length: SIDE_STOPS }, (_, at) => ({
        ...start,
        [name]: min + ((max - min) * at) / (SIDE_STOPS - 1)
      }))
    )
  ]
  return settleLabels(
    moments.map((vars) => {
      const points = graph.points.map((point) => pixel(point.x(NaN, vars), point.y(NaN, vars)))
      const curves = graph.curves.flatMap((curve) => {
        const along = Array.from({ length: SIDE_SAMPLES + 1 }, (_, at) => {
          const x = x0 + ((x1 - x0) * at) / SIDE_SAMPLES
          return pixel(x, curve.fn(x, vars))
        })
        return along
          .slice(1)
          .flatMap((b, at): LabelObstacle[] =>
            inView(along[at]) && inView(b) ? [{ type: 'segment', a: along[at], b }] : []
          )
      })
      return {
        requests: points.map((at, index) => {
          const { label } = graph.points[index]
          if (!label || !inView(at)) return null
          return {
            width: label.length * 5.4,
            ascent: 8,
            descent: 2,
            margin: 0,
            spots: POINT_SIDES.map(({ dx, dy, anchor, cost }) => ({
              at: [at[0] + dx, at[1] + dy] as Pixel,
              anchor,
              cost
            }))
          }
        }),
        obstacles: [
          ...curves,
          ...points
            .filter(inView)
            .map(([x, y]): LabelObstacle => ({ type: 'area', x: x - 4, y: y - 4, w: 8, h: 8 }))
        ]
      }
    }),
    { width: w, height: h }
  )
}

function GraphView({ graph }: { graph: Graph }): React.JSX.Element {
  const clipId = `md-graph-clip-${useId().replace(/:/g, '')}`
  const view = useMemo(() => graphView(graph), [graph])
  const sides = useMemo(() => pointSides(graph, view), [graph, view])
  const parameters = useParameters(graph.params)
  const vars = parameters.values
  const { xs } = view
  const [x0, x1] = view.x
  const [y0, y1] = view.y
  const plotW = PLOT.w - PLOT.left - PLOT.right
  const plotH = PLOT.h - PLOT.top - PLOT.bottom
  const sx = (x: number): number => PLOT.left + ((x - x0) / (x1 - x0)) * plotW
  const sy = (y: number): number => PLOT.top + ((y1 - y) / (y1 - y0)) * plotH
  const span = y1 - y0
  const paths = graph.curves.map((curve) => {
    let d = ''
    let pen = false
    let last = NaN
    for (const x of xs) {
      const y = curve.fn(x, vars)
      // Off far beyond the view, or a jump across it: an asymptote, so the pen lifts.
      const usable = Number.isFinite(y) && y > y0 - span * 3 && y < y1 + span * 3
      if (!usable || (pen && Math.abs(y - last) > span * 1.5)) {
        pen = false
        if (!usable) continue
      }
      d += `${pen ? 'L' : 'M'}${sx(x).toFixed(2)} ${sy(y).toFixed(2)}`
      pen = true
      last = y
    }
    return d
  })
  const axisX = y0 <= 0 && y1 >= 0 ? sy(0) : PLOT.top + plotH
  const axisY = x0 <= 0 && x1 >= 0 ? sx(0) : PLOT.left
  return (
    <span className="md-visual-graph">
      <svg viewBox={`0 0 ${PLOT.w} ${PLOT.h}`} role="img" aria-label="Graph">
        <defs>
          <clipPath id={clipId}>
            <rect x={PLOT.left} y={PLOT.top} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {ticks([x0, x1], 8).map((x) => (
          <g key={`x${x}`}>
            <line
              className="md-graph-grid"
              x1={sx(x)}
              x2={sx(x)}
              y1={PLOT.top}
              y2={PLOT.top + plotH}
            />
            <text className="md-graph-tick" x={sx(x)} y={PLOT.h - 8} textAnchor="middle">
              {formatTick(x)}
            </text>
          </g>
        ))}
        {ticks([y0, y1], 6).map((y) => (
          <g key={`y${y}`}>
            <line
              className="md-graph-grid"
              x1={PLOT.left}
              x2={PLOT.left + plotW}
              y1={sy(y)}
              y2={sy(y)}
            />
            <text className="md-graph-tick" x={PLOT.left - 4} y={sy(y) + 3} textAnchor="end">
              {formatTick(y)}
            </text>
          </g>
        ))}
        <line
          className="md-graph-axis"
          x1={PLOT.left}
          x2={PLOT.left + plotW}
          y1={axisX}
          y2={axisX}
        />
        <line className="md-graph-axis" x1={axisY} x2={axisY} y1={PLOT.top} y2={PLOT.top + plotH} />
        <g clipPath={`url(#${clipId})`}>
          {graph.verticals.map((line, index) => (
            <line
              key={index}
              className="md-graph-vertical"
              x1={sx(line.x(NaN, vars))}
              x2={sx(line.x(NaN, vars))}
              y1={PLOT.top}
              y2={PLOT.top + plotH}
            />
          ))}
          {paths.map((d, index) => (
            <path key={index} className={`md-graph-curve md-graph-series-${index}`} d={d} />
          ))}
          {graph.points.map((point, index) => {
            const x = sx(point.x(NaN, vars))
            const y = sy(point.y(NaN, vars))
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null
            const side = POINT_SIDES[sides[index]] ?? POINT_SIDES[0]
            return (
              <g key={index}>
                <circle className="md-graph-point" cx={x} cy={y} r={3.5} />
                {point.label ? (
                  <text
                    className="md-graph-label"
                    x={x + side.dx}
                    y={y + side.dy}
                    textAnchor={side.anchor}
                  >
                    {point.label}
                  </text>
                ) : null}
              </g>
            )
          })}
        </g>
      </svg>
      {graph.curves.length + graph.verticals.length > 0 ? (
        <span className="md-graph-legend">
          {graph.curves.map((curve, index) => (
            <span key={index} className={`md-graph-key md-graph-series-${index}`}>
              {curve.label}
            </span>
          ))}
          {graph.verticals.map((line, index) => (
            <span key={`v${index}`} className="md-graph-key md-graph-key--vertical">
              {line.label}
            </span>
          ))}
        </span>
      ) : null}
      <ParameterSliders params={graph.params} parameters={parameters} />
    </span>
  )
}

/** The bars of every frame under one scale, in the order their labels first appear. */
function chartRows(frames: ChartFrame[]): { labels: string[]; largest: number } {
  const labels = [...new Set(frames.flatMap((frame) => frame.bars.map((bar) => bar.label)))]
  const values = frames.flatMap((frame) => frame.bars.map((bar) => Math.abs(bar.value)))
  return { labels, largest: Math.max(...values) || 1 }
}

function Chart({ title, frames }: { title?: string; frames: ChartFrame[] }): React.JSX.Element {
  const { labels, largest } = useMemo(() => chartRows(frames), [frames])
  return (
    <Stepped count={frames.length} rest={false} label={(step) => frames[step]?.heading ?? ''}>
      {(step) => {
        const frame = frames[step ?? 0] ?? frames[0]
        return (
          <span className="md-visual-chart">
            {title ? <span className="md-visual-title">{title}</span> : null}
            {labels.map((label) => {
              const value = frame.bars.find((bar) => bar.label === label)?.value
              return (
                <span key={label} className="md-chart-row">
                  <span className="md-chart-label">{label}</span>
                  <span className="md-chart-track">
                    <span
                      className={`md-chart-bar${(value ?? 0) < 0 ? ' is-negative' : ''}`}
                      style={{ width: `${(Math.abs(value ?? 0) / largest) * 100}%` }}
                    />
                  </span>
                  <span className="md-chart-value">
                    {value === undefined ? '–' : value.toLocaleString()}
                  </span>
                </span>
              )
            })}
          </span>
        )
      }}
    </Stepped>
  )
}

/* ---- Trace ---- */

function Trace({
  head,
  frames,
  parts
}: {
  head?: string[]
  frames: TraceFrame[]
  parts?: TracePart[]
}): React.JSX.Element {
  const columns = Math.max(
    head && !parts ? head.length : 0,
    ...frames.flatMap((frame) => frame.rows.map((row) => row.length))
  )
  // One table is one part as wide as all of it; matrices side by side are a part each, with the
  // signs between them.
  const layout: TracePart[] = parts ?? [{ span: columns }]
  const starts = layout.map((_, at) => layout.slice(0, at).reduce((sum, p) => sum + p.span, 0))
  return (
    <Stepped count={frames.length} rest={false}>
      {(step) => {
        const frame = frames[step ?? 0] ?? frames[0]
        const top = head ? 2 : 1
        const heads = parts
          ? layout.map((part, at) => ({ text: head?.[at] ?? '', at: starts[at], span: part.span }))
          : Array.from({ length: columns }, (_, at) => ({ text: head?.[at] ?? '', at, span: 1 }))
        return (
          <span className="md-visual-trace">
            <span
              className="md-trace-grid"
              style={{
                gridTemplateColumns: layout
                  .map((part) => (part.sign ? 'auto' : `repeat(${part.span}, minmax(2.4em, auto))`))
                  .join(' ')
              }}
            >
              {head
                ? heads.map(({ text, at, span }) => (
                    <span
                      key={`h${at}`}
                      className="md-trace-head"
                      style={{ gridRow: 1, gridColumn: `${at + 1} / span ${span}` }}
                    >
                      {text}
                    </span>
                  ))
                : null}
              {layout.flatMap((part, at) => {
                const from = starts[at]
                if (part.sign) {
                  const sign = frame.rows.map((row) => row[from]?.text).find(Boolean) ?? ''
                  const place = {
                    gridColumn: from + 1,
                    gridRow: `${top} / span ${frame.rows.length}`
                  }
                  return [
                    <span key={`s${from}`} className="md-trace-sign" style={place}>
                      {sign}
                    </span>
                  ]
                }
                // Beside other matrices, one with fewer rows ends where its values do.
                const rows = parts
                  ? frame.rows.filter((row) =>
                      row
                        .slice(from, from + part.span)
                        .some((cell) => cell.text !== '' || cell.blank)
                    ).length
                  : frame.rows.length
                return frame.rows.slice(0, rows).flatMap((row, r) =>
                  Array.from({ length: part.span }, (_, c) => {
                    const cell = row[from + c]
                    // The table's own corners are the only rounded ones.
                    const edges = [
                      r === 0 ? ' is-top' : '',
                      r === rows - 1 ? ' is-bottom' : '',
                      c === 0 ? ' is-left' : '',
                      c === part.span - 1 ? ' is-right' : ''
                    ].join('')
                    return (
                      <span
                        key={`${r}-${from + c}`}
                        className={`md-trace-cell${edges}${cell?.marked ? ' is-marked' : ''}`}
                        style={{ gridColumn: from + c + 1, gridRow: top + r }}
                      >
                        {/* Keyed by its text, so a value that changes arrives with a flash. */}
                        <span key={cell?.text ?? ''} className="md-trace-value">
                          {cell?.text ?? ''}
                        </span>
                      </span>
                    )
                  })
                )
              })}
            </span>
            {frame.caption ? <span className="md-trace-caption">{frame.caption}</span> : null}
          </span>
        )
      }}
    </Stepped>
  )
}

/* ---- Scene ---- */

/** The widest a scene is drawn, and the tallest; units stay square inside them. */
const SCENE_BOX = { w: 400, h: 300, pad: 14 }
const SCENE_HEAD = 7
/** A node's radius on screen, in pixels: a graph's vertex, whatever the scene's units. */
const SCENE_NODE_R = 11
/** The widest an array's cell of one unit is drawn: a short array is not blown up to fill the box. */
const SCENE_CELL = 30
/** An array's values and its numbers, in pixels on screen, and the smallest a long value gets. */
const CELL_FONT = { value: 12.5, least: 7.5, index: 9 }
/** How long an element takes to glide to its place in the next stage. */
const GLIDE_MS = 420
/** A node label longer than this sits beside the circle instead of inside it. */
const SCENE_NODE_INSIDE = 3

type Pixel = [number, number]

function sceneClass(shape: DrawnShape, extra = ''): string {
  const { tone, dashed, filled } = shape.style
  return [
    'md-scene-shape',
    extra,
    tone ? `md-scene-tone--${tone}` : '',
    dashed ? 'is-dashed' : '',
    filled ? 'is-filled' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

/** `$…$` in a label is TeX (#114 step 5); the rest is plain text. */
function hasMath(label: string): boolean {
  return /\$[^$]+\$/.test(label)
}

/** About how wide a label is drawn, in pixels at k = 1; TeX counted by its source, roughly. */
function labelWidth(label: string): number {
  const text = label.replace(/\$([^$]+)\$/g, (_, tex: string) =>
    tex.replace(/\\[a-z]+/gi, 'x').replace(/[{}^_]/g, '')
  )
  return Math.max(1, text.length) * 6.2
}

/** A box's half width and half height on screen, around its label's lines. */
function boxHalf(label: string, k: number): Pixel {
  const lines = label.split('\n')
  const width = Math.max(...lines.map(labelWidth)) + 16
  return [(width / 2) * k, (hasMath(label) ? 13 : 11 + (lines.length - 1) * (BOX_LINE / 2)) * k]
}
/** From one line of a box's words to the next, in pixels on screen. */
const BOX_LINE = 13
const BOX_LEAST = 56

/** Words broken into lines no wider than `width` pixels, where a word fits at all. */
function wrapWords(text: string, width: number): string {
  const lines: string[] = []
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1]
    if (last !== undefined && labelWidth(`${last} ${word}`) <= width) {
      lines[lines.length - 1] = `${last} ${word}`
    } else lines.push(word)
  }
  return lines.join('\n')
}

/**
 * Boxes keep their size on screen whatever the scene's units, so long words in two boxes near
 * each other would lie over one another: those are broken into lines that fit between them. An
 * edge stops at the box as it is drawn, so its ends learn the lines too.
 */
function wrapBoxes(
  shapes: DrawnShape[],
  toPixel: (point: [number, number]) => Pixel,
  k: number
): DrawnShape[] {
  const boxes = shapes.flatMap((shape) =>
    shape.type === 'box'
      ? [{ shape, at: toPixel(shape.at), half: boxHalf(shape.label ?? '', k) }]
      : []
  )
  const lines = new Map<string, string>()
  for (const { shape, at, half } of boxes) {
    if (!shape.label || hasMath(shape.label)) continue
    let room = Infinity
    for (const other of boxes) {
      const dx = Math.abs(other.at[0] - at[0])
      const dy = Math.abs(other.at[1] - at[1])
      if (other.shape === shape || dx < 1 || dy >= half[1] + other.half[1]) continue
      if (dx < half[0] + other.half[0] + 6 * k) room = Math.min(room, dx / k - 6)
    }
    if (room < Infinity) {
      lines.set(shape.at.join(), wrapWords(shape.label, Math.max(BOX_LEAST, room) - 16))
    }
  }
  if (lines.size === 0) return shapes
  const wrapped = (end: SceneEnd, at: [number, number]): SceneEnd =>
    end.type === 'box' ? { type: 'box', label: lines.get(at.join()) ?? end.label } : end
  return shapes.map((shape) => {
    if (shape.type === 'box') return { ...shape, label: lines.get(shape.at.join()) ?? shape.label }
    if (shape.type !== 'edge') return shape
    return {
      ...shape,
      fromEnd: wrapped(shape.fromEnd, shape.from),
      toEnd: wrapped(shape.toEnd, shape.to)
    }
  })
}

/** How far from its centre an element's outline is, along the unit direction (ux, uy). */
function outlineReach(end: SceneEnd, ux: number, uy: number, scale: number, k: number): number {
  const inBox = (hw: number, hh: number): number =>
    Math.min(
      Math.abs(ux) > 1e-9 ? hw / Math.abs(ux) : Infinity,
      Math.abs(uy) > 1e-9 ? hh / Math.abs(uy) : Infinity
    )
  switch (end.type) {
    case 'node':
      return SCENE_NODE_R * k
    case 'circle':
      return end.r * scale
    case 'point':
      return 5 * k
    case 'box': {
      const [hw, hh] = boxHalf(end.label, k)
      return inBox(hw, hh)
    }
    case 'rect':
      return inBox((end.w * scale) / 2, (end.h / 2 + (uy > 0.3 ? (end.under ?? 0) : 0)) * scale)
    case 'inside':
      return end.r * scale
  }
}

/** An edge's path between its ends' outlines, bowed when another joins the same two. */
function edgeGeometry(
  shape: Extract<DrawnShape, { type: 'edge' }>,
  toPixel: (point: [number, number]) => Pixel,
  scale: number,
  k: number
): {
  d: string
  start: Pixel
  end: Pixel
  startAngle: number
  endAngle: number
  middle: Pixel
  control: Pixel
} | null {
  const [x1, y1] = toPixel(shape.from)
  const [x2, y2] = toPixel(shape.to)
  const length = Math.hypot(x2 - x1, y2 - y1)
  if (length < 1e-6) return null
  // The bow's control point, off the middle to one side.
  const cx = (x1 + x2) / 2 - ((y2 - y1) / length) * shape.bend * length
  const cy = (y1 + y2) / 2 + ((x2 - x1) / length) * shape.bend * length
  const towards = (fx: number, fy: number, tx: number, ty: number): Pixel => {
    const l = Math.hypot(tx - fx, ty - fy) || 1
    return [(tx - fx) / l, (ty - fy) / l]
  }
  const [ux1, uy1] = towards(x1, y1, cx, cy)
  const [ux2, uy2] = towards(x2, y2, cx, cy)
  const r1 = outlineReach(shape.fromEnd, ux1, uy1, scale, k) + 1.5 * k
  const r2 = outlineReach(shape.toEnd, ux2, uy2, scale, k) + 1.5 * k
  if (r1 + r2 >= length) return null
  const start: Pixel = [x1 + ux1 * r1, y1 + uy1 * r1]
  const end: Pixel = [x2 + ux2 * r2, y2 + uy2 * r2]
  const d =
    shape.bend === 0
      ? `M${start[0].toFixed(2)} ${start[1].toFixed(2)}L${end[0].toFixed(2)} ${end[1].toFixed(2)}`
      : `M${start[0].toFixed(2)} ${start[1].toFixed(2)}Q${cx.toFixed(2)} ${cy.toFixed(2)} ${end[0].toFixed(2)} ${end[1].toFixed(2)}`
  const degrees = (dx: number, dy: number): number => (Math.atan2(dy, dx) * 180) / Math.PI
  return {
    d,
    start,
    end,
    // Heads point out of the line at each end.
    endAngle: degrees(-ux2, -uy2),
    startAngle: degrees(-ux1, -uy1),
    middle:
      shape.bend === 0
        ? [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]
        : [(x1 + 2 * cx + x2) / 4, (y1 + 2 * cy + y2) / 4],
    control: [cx, cy]
  }
}

/** A label's drawn width and its reach above and below the baseline. */
function labelMetrics(text: string, k: number): { width: number; ascent: number; descent: number } {
  return hasMath(text)
    ? { width: labelWidth(text) * k, ascent: 16 * k, descent: 6 * k }
    : { width: labelWidth(text) * k, ascent: 8.5 * k, descent: 2.5 * k }
}

/**
 * A spot whose box sits `gap` off the point `p` on the side (nx, ny) points to: to the right it
 * starts there, to the left it ends there, above or below it is centred.
 */
function beside(
  p: Pixel,
  nx: number,
  ny: number,
  gap: number,
  metrics: { ascent: number; descent: number },
  cost: number
): LabelSpot {
  const x = p[0] + nx * gap
  const y = p[1] + ny * gap
  const anchor = nx > 0.38 ? 'start' : nx < -0.38 ? 'end' : 'middle'
  const baseline =
    ny < -0.38
      ? y - metrics.descent
      : ny > 0.38
        ? y + metrics.ascent
        : y + (metrics.ascent - metrics.descent) / 2
  return { at: [x, baseline], anchor, cost }
}

/** The eight sides of a point, the first (up and right) free. */
const AROUND: Array<[number, number, number]> = [
  [0.71, -0.71, 0],
  [0.71, 0.71, 3],
  [-0.71, -0.71, 3],
  [-0.71, 0.71, 4],
  [0, -1, 2],
  [0, 1, 4],
  [1, 0, 3],
  [-1, 0, 4]
]

/**
 * Spots along a line: either side of each segment's middle and quarters, nearest the line's
 * middle cheapest, then past either end.
 */
function alongLine(
  points: Pixel[],
  metrics: { ascent: number; descent: number },
  k: number,
  base: number
): LabelSpot[] {
  const spots: LabelSpot[] = []
  const middle = (points.length - 2) / 2
  for (let index = 0; index + 1 < points.length; index++) {
    const [x1, y1] = points[index]
    const [x2, y2] = points[index + 1]
    const length = Math.hypot(x2 - x1, y2 - y1)
    if (length < 1e-6) continue
    // The normal that points up (or right on a vertical line) first.
    let nx = -(y2 - y1) / length
    let ny = (x2 - x1) / length
    if (ny > 0 || (Math.abs(ny) < 1e-9 && nx < 0)) {
      nx = -nx
      ny = -ny
    }
    const away = base + Math.abs(index - middle)
    for (const [t, extra] of [
      [0.5, 0],
      [0.25, 1.5],
      [0.75, 1.5]
    ]) {
      const p: Pixel = [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]
      spots.push(beside(p, nx, ny, 4 * k, metrics, away + extra))
      spots.push(beside(p, -nx, -ny, 4 * k, metrics, away + extra + 1))
      // Further off, for a leader to reach across a crowded row.
      spots.push(beside(p, nx, ny, 14 * k, metrics, away + extra + 2))
      spots.push(beside(p, -nx, -ny, 14 * k, metrics, away + extra + 3))
    }
  }
  const past = (from: Pixel, to: Pixel): void => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (length < 1e-6) return
    spots.push(
      beside(to, (to[0] - from[0]) / length, (to[1] - from[1]) / length, 5 * k, metrics, base + 3)
    )
  }
  if (points.length > 1) {
    past(points[points.length - 2], points[points.length - 1])
    past(points[1], points[0])
  }
  return spots
}

/**
 * Where a shape's words may go, the spot the shape would use first leading; empty when they are
 * drawn with the shape (a box's, a short node's).
 */
function sceneLabelSpots(
  shape: DrawnShape,
  toPixel: (point: [number, number]) => Pixel,
  scale: number,
  k: number
): LabelSpot[] {
  if (!shape.label || shape.type === 'box') return []
  const metrics = labelMetrics(shape.label, k)
  const around = (p: Pixel, gap: number): LabelSpot[] =>
    AROUND.map(([nx, ny, cost]) => beside(p, nx, ny, gap, metrics, cost))
  switch (shape.type) {
    case 'text': {
      // Words the model placed: there first, then nudged a little up, down or aside.
      const [x, y] = toPixel(shape.at)
      const spots: LabelSpot[] = [{ at: [x, y + 4 * k], anchor: 'middle', cost: 0 }]
      for (const step of [4, 8, 12, 16, 22, 28]) {
        const d = step * k
        spots.push({ at: [x, y + 4 * k - d], anchor: 'middle', cost: step * 0.5 })
        spots.push({ at: [x, y + 4 * k + d], anchor: 'middle', cost: step * 0.5 })
        spots.push({ at: [x + d, y + 4 * k], anchor: 'middle', cost: step * 0.6 })
        spots.push({ at: [x - d, y + 4 * k], anchor: 'middle', cost: step * 0.6 })
      }
      return spots
    }
    case 'dot':
      return around(toPixel(shape.at), 5 * k)
    case 'node':
      if (shape.label.length <= SCENE_NODE_INSIDE && !hasMath(shape.label)) return []
      return around(toPixel(shape.at), (SCENE_NODE_R + 3) * k)
    case 'circle':
      return around(toPixel(shape.at), shape.r * scale + 3 * k)
    case 'edge': {
      const geometry = edgeGeometry(shape, toPixel, scale, k)
      if (!geometry) return []
      const { start, end, middle } = geometry
      const points = shape.bend === 0 ? [start, end] : [start, middle, end]
      return alongLine(points, metrics, k, 0).sort((a, b) => a.cost - b.cost)
    }
    case 'component': {
      const [x, y] = toPixel([shape.at[0], shape.at[1] + shape.h])
      return [{ at: [x, y - 5 * k], anchor: 'start', cost: 0 }]
    }
    case 'cell':
      return []
    case 'array': {
      const [x, y] = toPixel(shape.at)
      const [hw, hh] = [(shape.w * scale) / 2, (shape.h * scale) / 2]
      const left = beside([x - hw, y], -1, 0, 7 * k, metrics, 0)
      const above: LabelSpot = { at: [x - hw, y - hh - 6 * k], anchor: 'start', cost: 1 }
      const right = beside([x + hw, y], 1, 0, 7 * k, metrics, 2)
      // A matrix has its row numbers on its left.
      return shape.rows > 1 && shape.indexed ? [above, right] : [left, above, right]
    }
    case 'path': {
      const points = shape.points.map(toPixel)
      if (shape.closed) {
        const sum = points.reduce<Pixel>((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0])
        const centre: Pixel = [sum[0] / points.length, sum[1] / points.length]
        const spots: LabelSpot[] = [beside(centre, 0, 0, 0, metrics, 0)]
        for (const step of [6, 12]) {
          spots.push(beside([centre[0], centre[1] - step * k], 0, 0, 0, metrics, step * 0.4))
          spots.push(beside([centre[0], centre[1] + step * k], 0, 0, 0, metrics, step * 0.4))
        }
        return spots
      }
      if (shape.arrow && points.length > 1) {
        const [x1, y1] = points[points.length - 2]
        const [x2, y2] = points[points.length - 1]
        const length = Math.hypot(x2 - x1, y2 - y1) || 1
        const head = beside([x2, y2], (x2 - x1) / length, (y2 - y1) / length, 8 * k, metrics, 0)
        return [head, ...alongLine(points, metrics, k, 2)]
      }
      return alongLine(points, metrics, k, 0).sort((a, b) => a.cost - b.cost)
    }
  }
}

/** The scene as lines and areas, for its words to keep clear of. */
function sceneObstacles(
  shapes: DrawnShape[],
  toPixel: (point: [number, number]) => Pixel,
  scale: number,
  k: number
): LabelObstacle[] {
  const obstacles: LabelObstacle[] = []
  let owner = 0
  const line = (points: Pixel[]): void => {
    for (let index = 0; index + 1 < points.length; index++)
      obstacles.push({ type: 'segment', a: points[index], b: points[index + 1], owner })
  }
  const area = ([x, y]: Pixel, hw: number, hh: number): void => {
    obstacles.push({ type: 'area', x: x - hw, y: y - hh, w: hw * 2, h: hh * 2, owner })
  }
  for (const [index, shape] of shapes.entries()) {
    owner = index
    switch (shape.type) {
      case 'dot':
        area(toPixel(shape.at), 4 * k, 4 * k)
        break
      case 'node':
        area(toPixel(shape.at), SCENE_NODE_R * k, SCENE_NODE_R * k)
        break
      case 'box': {
        const [hw, hh] = boxHalf(shape.label ?? '', k)
        area(toPixel(shape.at), hw, hh)
        break
      }
      case 'component': {
        const [x, y] = toPixel([shape.at[0], shape.at[1] + shape.h])
        obstacles.push({ type: 'area', x, y, w: shape.w * scale, h: shape.h * scale, owner })
        break
      }
      case 'cell':
        break
      case 'array':
        area(toPixel(shape.at), (shape.w * scale) / 2, (shape.h * scale) / 2)
        break
      case 'circle': {
        const [x, y] = toPixel(shape.at)
        const r = shape.r * scale
        line(
          Array.from({ length: 17 }, (_, index): Pixel => {
            const angle = (index / 16) * Math.PI * 2
            return [x + Math.cos(angle) * r, y + Math.sin(angle) * r]
          })
        )
        break
      }
      case 'edge': {
        const geometry = edgeGeometry(shape, toPixel, scale, k)
        if (!geometry) break
        const { start, end, control } = geometry
        line(
          Array.from({ length: 9 }, (_, index): Pixel => {
            const t = index / 8
            const u = 1 - t
            return [
              u * u * start[0] + 2 * u * t * control[0] + t * t * end[0],
              u * u * start[1] + 2 * u * t * control[1] + t * t * end[1]
            ]
          })
        )
        break
      }
      case 'path': {
        const points = shape.points.map(toPixel)
        line(shape.closed ? [...points, points[0]] : points)
        break
      }
      case 'text':
        break
    }
  }
  return obstacles
}

/**
 * Spots in the padding above and below the plane, straight over or under where the label would
 * first stand: when its row is crowded it may stand there, with a leader to its shape.
 */
function paddedSpots(
  spots: LabelSpot[],
  metrics: { width: number; ascent: number; descent: number },
  k: number,
  bounds: { width: number; height: number }
): LabelSpot[] {
  const first = spots[0]
  if (!first) return []
  const x =
    first.anchor === 'start'
      ? first.at[0] + metrics.width / 2
      : first.anchor === 'end'
        ? first.at[0] - metrics.width / 2
        : first.at[0]
  return [
    { at: [x, -4 * k - metrics.descent], anchor: 'middle', cost: 6 },
    { at: [x, bounds.height + 4 * k + metrics.ascent], anchor: 'middle', cost: 6 }
  ]
}

/**
 * Every shape's words, placed clear of the drawing and of each other and nearer their own shape
 * than any other: the words the model set down itself first, as they move least, then the
 * shapes' labels in order. Also the box the plane must show to hold them all.
 */
function placeSceneLabels(
  shapes: DrawnShape[],
  toPixel: (point: [number, number]) => Pixel,
  scale: number,
  k: number,
  bounds: { width: number; height: number }
): {
  spots: Array<LabelPlacement | null>
  extent: { x: number; y: number; width: number; height: number }
  score: number
} {
  const order = shapes
    .map((_, index) => index)
    .sort((a, b) => Number(shapes[b].type === 'text') - Number(shapes[a].type === 'text'))
  const requests: LabelRequest[] = order.map((index) => {
    const shape = shapes[index]
    const metrics = labelMetrics(shape.label ?? '', k)
    const spots = sceneLabelSpots(shape, toPixel, scale, k)
    const home = shape.type === 'text' ? { home: toPixel(shape.at) } : { owner: index }
    return {
      ...metrics,
      spots:
        shape.type === 'component' ? spots : [...spots, ...paddedSpots(spots, metrics, k, bounds)],
      margin: 4 * k,
      ...home
    }
  })
  const { spots: placed, score } = placeLabels(
    requests,
    sceneObstacles(shapes, toPixel, scale, k),
    bounds
  )
  const spots: Array<LabelPlacement | null> = shapes.map(() => null)
  order.forEach((index, at) => (spots[index] = placed[at]))
  return { spots, extent: labelsExtent(requests, placed, bounds), score }
}

/**
 * A label: plain SVG text, or, holding `$…$`, TeX set by KaTeX in a foreignObject (its HTML is
 * KaTeX's, with links and scripts off; see `renderMath`).
 */
function SceneLabel({
  text,
  at,
  anchor,
  k,
  className
}: {
  text: string
  at: Pixel
  anchor: 'start' | 'middle' | 'end'
  k: number
  className: string
}): React.JSX.Element {
  if (!hasMath(text)) {
    return (
      <text className={className} x={at[0]} y={at[1]} textAnchor={anchor}>
        {text}
      </text>
    )
  }
  const width = (labelWidth(text) + 40) * k
  const height = 26 * k
  const html = text
    .split(/(\$[^$]+\$)/)
    .map((part) =>
      /^\$[^$]+\$$/.test(part)
        ? renderMath(part.slice(1, -1), false)
        : part.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
    )
    .join('')
  return (
    <foreignObject
      className="md-scene-math"
      x={anchor === 'middle' ? at[0] - width / 2 : anchor === 'end' ? at[0] - width : at[0]}
      y={at[1] - height * 0.7}
      width={width}
      height={height}
    >
      <span
        className={`md-scene-math-text ${className}`}
        style={{ textAlign: anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left' }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </foreignObject>
  )
}

/** A diagram held in the scene as an element, drawn by its own view in its box. */
function SceneComponent({
  shape,
  toPixel,
  scale
}: {
  shape: Extract<DrawnShape, { type: 'component' }>
  toPixel: (point: [number, number]) => Pixel
  scale: number
}): React.JSX.Element {
  const visual = useMemo(
    () => parseVisual(shape.kind as VisualBlockKind, shape.source),
    [shape.kind, shape.source]
  )
  const [x, y] = toPixel([shape.at[0], shape.at[1] + shape.h])
  return (
    <foreignObject
      className="md-scene-component"
      x={x}
      y={y}
      width={shape.w * scale}
      height={shape.h * scale}
    >
      <span className={`md-visual md-visual--${shape.kind} md-scene-component-body`}>
        {visual && visual.kind !== 'layout' && visual.kind !== 'scene' ? (
          <VisualBody visual={visual} />
        ) : (
          <span className="md-visual-source">{shape.source}</span>
        )}
      </span>
    </foreignObject>
  )
}

/** A shape, drawn inside the plane's clip; its label is drawn apart, over the clip's edge. */
function SceneShapeView({
  shape,
  toPixel,
  scale,
  k
}: {
  shape: DrawnShape
  toPixel: (point: [number, number]) => Pixel
  scale: number
  /** Drawing units per screen pixel, for what keeps its size on screen. */
  k: number
}): React.JSX.Element | null {
  const head = SCENE_HEAD * k
  const arrowHead = (at: Pixel, angle: number): React.JSX.Element => (
    <path
      className={sceneClass(shape, 'md-scene-head')}
      d={`M0 0L${-head} ${head / 2}L${-head} ${-head / 2}Z`}
      transform={`translate(${at[0].toFixed(2)} ${at[1].toFixed(2)}) rotate(${angle.toFixed(1)})`}
    />
  )
  switch (shape.type) {
    case 'dot': {
      const [x, y] = toPixel(shape.at)
      return <circle className={sceneClass(shape, 'md-scene-dot')} cx={x} cy={y} r={3.5 * k} />
    }
    case 'text':
      // Drawn over the plane with the labels, where `placeSceneLabels` puts it.
      return null
    case 'node': {
      const [x, y] = toPixel(shape.at)
      const inside =
        shape.label && shape.label.length <= SCENE_NODE_INSIDE && !hasMath(shape.label)
          ? shape.label
          : null
      return (
        <>
          <circle
            className={sceneClass(shape, 'md-scene-node')}
            cx={x}
            cy={y}
            r={SCENE_NODE_R * k}
          />
          {inside ? (
            <text className="md-scene-node-label" x={x} y={y + 3.8 * k} textAnchor="middle">
              {inside}
            </text>
          ) : null}
        </>
      )
    }
    case 'box': {
      const [x, y] = toPixel(shape.at)
      const label = shape.label ?? ''
      const [hw, hh] = boxHalf(label, k)
      const lines = label.split('\n')
      return (
        <>
          <rect
            className={sceneClass(shape, 'md-scene-box')}
            x={x - hw}
            y={y - hh}
            width={hw * 2}
            height={hh * 2}
            rx={4 * k}
          />
          {label
            ? lines.map((line, at) => (
                <SceneLabel
                  key={at}
                  className="md-scene-box-label"
                  text={line}
                  at={[x, y + (3.8 + (at - (lines.length - 1) / 2) * BOX_LINE) * k]}
                  anchor="middle"
                  k={k}
                />
              ))
            : null}
        </>
      )
    }
    case 'cell': {
      const [x, y] = toPixel(shape.at)
      const [w, h] = [shape.w * scale, shape.h * scale]
      const label = shape.label ?? ''
      // A long value is set smaller rather than run into its neighbour's cell.
      const fits = (w / k - 5) / Math.max(1, label.length * 0.58)
      const size = Math.max(CELL_FONT.least, Math.min(CELL_FONT.value, fits))
      return (
        <>
          <rect
            className={sceneClass(shape, 'md-scene-cell')}
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
          />
          {hasMath(label) ? (
            <SceneLabel
              className="md-scene-cell-value"
              text={label}
              at={[x, y + 4.5 * k]}
              anchor="middle"
              k={k}
            />
          ) : label ? (
            <text
              // Keyed by its text, so a value that changes arrives with a flash, as in a trace.
              key={label}
              className="md-scene-cell-value"
              style={{ fontSize: size * k }}
              x={x}
              y={y + size * 0.36 * k}
              textAnchor="middle"
            >
              {label}
            </text>
          ) : null}
        </>
      )
    }
    case 'array': {
      if (!shape.indexed) return null
      const [x, y] = toPixel(shape.at)
      const [w, h] = [shape.w * scale, shape.h * scale]
      return (
        <g className="md-scene-index" style={{ fontSize: CELL_FONT.index * k }}>
          {Array.from({ length: shape.columns }, (_, column) => (
            <text
              key={`c${column}`}
              x={x - w / 2 + ((column + 0.5) * w) / shape.columns}
              y={y + h / 2 + 11 * k}
              textAnchor="middle"
            >
              {column}
            </text>
          ))}
          {shape.rows > 1
            ? Array.from({ length: shape.rows }, (_, row) => (
                <text
                  key={`r${row}`}
                  x={x - w / 2 - 6 * k}
                  y={y - h / 2 + ((row + 0.5) * h) / shape.rows + 3.2 * k}
                  textAnchor="end"
                >
                  {row}
                </text>
              ))
            : null}
        </g>
      )
    }
    case 'edge': {
      const geometry = edgeGeometry(shape, toPixel, scale, k)
      if (!geometry) return null
      return (
        <>
          <path className={sceneClass(shape)} d={geometry.d} />
          {shape.direction !== 'none' ? arrowHead(geometry.end, geometry.endAngle) : null}
          {shape.direction === 'both' ? arrowHead(geometry.start, geometry.startAngle) : null}
        </>
      )
    }
    case 'component':
      return <SceneComponent shape={shape} toPixel={toPixel} scale={scale} />
    case 'circle': {
      const [x, y] = toPixel(shape.at)
      return <circle className={sceneClass(shape)} cx={x} cy={y} r={shape.r * scale} />
    }
    case 'path': {
      const points = shape.points.map(toPixel)
      const d =
        points
          .map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`)
          .join('') + (shape.closed ? 'Z' : '')
      const [x1, y1] = points[points.length - 2] ?? points[0]
      const [x2, y2] = points[points.length - 1]
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
      return (
        <>
          <path className={sceneClass(shape)} d={d} />
          {shape.arrow ? arrowHead([x2, y2], angle) : null}
        </>
      )
    }
  }
}

/**
 * How many drawing units one screen pixel is, so labels and arrowheads keep their size when a
 * scene is drawn narrower (a layout panel) or wider than its drawing. 1 until measured.
 */
function useUnitsPerPixel(width: number): [React.RefObject<SVGSVGElement | null>, number] {
  const ref = useRef<SVGSVGElement>(null)
  const [k, setK] = useState(1)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = (): void => {
      const shown = element.getBoundingClientRect().width
      // The viewBox may be wider than the plane, grown to hold labels past its edge.
      const drawn = element.viewBox.baseVal?.width || width
      if (shown > 0) {
        const next = Math.min(3, Math.max(0.6, drawn / shown))
        // Labels resize the viewBox; a small change is not worth placing them again.
        setK((k) => (Math.abs(next - k) > k * 0.03 ? next : k))
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    const viewBox = new MutationObserver(measure)
    viewBox.observe(element, { attributes: true, attributeFilter: ['viewBox'] })
    return () => {
      observer.disconnect()
      viewBox.disconnect()
    }
  }, [width])
  return [ref, k]
}

/** How much taller than square a flat scene of bare lines may be drawn, and the steps tried. */
const SCENE_STRETCHES = [1, 1.5, 2, 2.5, 3]

/**
 * How much taller than its square units to draw the scene, so words crowded between its rows
 * fit beside what they name: the stretch whose labels sit best, each step up costing a little.
 * Only a scene of open lines, dots and words may stretch, as nothing in it has a shape that
 * square units keep (a circle, a closed figure, an angle between edges), and only while it
 * still fits the box.
 */
function sceneStretch(
  shapes: DrawnShape[],
  view: { x: [number, number]; y: [number, number] },
  scale: number,
  k: number
): number {
  const bare = shapes.every(
    (shape) =>
      shape.type === 'dot' || shape.type === 'text' || (shape.type === 'path' && !shape.closed)
  )
  const labels = shapes.filter((shape) => shape.label).length
  if (!bare || labels === 0) return 1
  const [x0, x1] = view.x
  const [y0, y1] = view.y
  const width = (x1 - x0) * scale + SCENE_BOX.pad * 2
  let best = { stretch: 1, score: Infinity }
  for (const stretch of SCENE_STRETCHES) {
    if (stretch > 1 && (y1 - y0) * scale * stretch > SCENE_BOX.h) break
    const height = (y1 - y0) * scale * stretch + SCENE_BOX.pad * 2
    const toPixel = ([x, y]: [number, number]): Pixel => [
      SCENE_BOX.pad + (x - x0) * scale,
      SCENE_BOX.pad + (y1 - y) * scale * stretch
    ]
    const { score } = placeSceneLabels(shapes, toPixel, scale, k, { width, height })
    const total = score + (stretch - 1) * 1.5 * labels
    if (total < best.score - 1e-9) best = { stretch, score: total }
  }
  return best.stretch
}

/**
 * How far the picture is on its way from the stage it left to the one shown: 1 once it is there.
 * Only a change of stage starts it; a slider or a play button already moves things itself.
 */
function useGlide(stage: number, ms: number): { from: number; along: number } {
  const [glide, setGlide] = useState({ from: stage, to: stage, along: 1 })
  if (glide.to !== stage) {
    setGlide({ from: glide.to, to: stage, along: reducedMotion() ? 1 : 0 })
  }
  const { from, to } = glide
  useEffect(() => {
    if (from === to || reducedMotion()) return
    let frame = 0
    let began: number | null = null
    const tick = (now: number): void => {
      began ??= now
      const time = Math.min(1, (now - began) / ms)
      const along = easeInOut(time)
      setGlide((current) => (current.to === to ? { ...current, along } : current))
      if (time < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [from, to, ms])
  return glide.to === stage ? glide : { from: stage, along: 1 }
}

/** The plane as one stage shows it, what moved since the last one gliding to its place. */
function SceneStage({
  scene,
  values,
  view,
  stage,
  seconds,
  toPixel,
  scale,
  k,
  width,
  height,
  planeRef
}: {
  scene: SceneVisual
  values: Vars
  view: { x: [number, number]; y: [number, number] }
  /** Undefined for a scene without stages. */
  stage: number | undefined
  seconds: number | undefined
  toPixel: (point: [number, number]) => Pixel
  scale: number
  k: number
  width: number
  height: number
  planeRef: React.RefObject<SVGSVGElement | null>
}): React.JSX.Element {
  const clipId = `md-scene-clip-${useId().replace(/:/g, '')}`
  const glide = useGlide(stage ?? 0, Math.min(GLIDE_MS, (seconds ?? Infinity) * 700))
  const shapes = wrapBoxes(drawScene(scene, values, view.x, stage), toPixel, k)
  const { spots, extent } = placeSceneLabels(shapes, toPixel, scale, k, { width, height })
  const gliding = stage !== undefined && glide.along < 1
  const before = new Map(
    gliding
      ? drawScene(scene, values, view.x, glide.from).map((shape) => [shape.id, shape] as const)
      : []
  )
  const partClass = (shape: DrawnShape): string =>
    `md-scene-part${shape.ahead ? ' is-ahead' : ''}${shape.current ? ' is-current' : ''}`
  /** How far a shape on its way still is from its place, in pixels: its words go with it. */
  const offset = (shape: DrawnShape): Pixel => {
    const shift = gliding ? shapeShift(shape, before.get(shape.id)) : null
    if (!shift) return [0, 0]
    const [origin, there] = [toPixel([0, 0]), toPixel(shift)]
    const left = 1 - glide.along
    return [(origin[0] - there[0]) * left, (origin[1] - there[1]) * left]
  }
  // Elements keep their size on screen or their cells, so one at the plane's edge is not cut
  // there; the picture grows to hold it. Bare shapes keep to the part of the plane shown.
  const whole = (shape: DrawnShape): boolean => {
    if (shape.type === 'cell' || shape.type === 'array' || shape.type === 'edge') return true
    if (shape.type !== 'node' && shape.type !== 'box') return false
    const [x, y] = toPixel(shape.at)
    return x >= 0 && x <= width && y >= 0 && y <= height
  }
  let [x0, y0, x1, y1] = [extent.x, extent.y, extent.x + extent.width, extent.y + extent.height]
  for (const shape of shapes) {
    if (!whole(shape) || shape.type === 'edge' || shape.type === 'path') continue
    const [x, y] = toPixel(shape.at)
    const [hw, hh] =
      shape.type === 'box'
        ? boxHalf(shape.label ?? '', k)
        : shape.type === 'cell' || shape.type === 'array'
          ? [(shape.w * scale) / 2, (shape.h * scale) / 2]
          : [SCENE_NODE_R * k, SCENE_NODE_R * k]
    x0 = Math.min(x0, x - hw - 3)
    x1 = Math.max(x1, x + hw + 3)
    y0 = Math.min(y0, y - hh - 3)
    y1 = Math.max(y1, y + hh + 3)
  }
  const draw = (shape: DrawnShape): React.JSX.Element => (
    <g key={shape.id} className={partClass(shape)}>
      <SceneShapeView
        shape={gliding ? shapeBetween(shape, before.get(shape.id), glide.along) : shape}
        toPixel={toPixel}
        scale={scale}
        k={k}
      />
    </g>
  )
  return (
    <svg
      ref={planeRef}
      className="md-scene-plane"
      viewBox={[x0, y0, x1 - x0, y1 - y0].map((value) => value.toFixed(1)).join(' ')}
      style={
        {
          maxWidth: `${Math.ceil((x1 - x0) * 1.4)}px`,
          '--scene-k': k
        } as React.CSSProperties
      }
      role="img"
      aria-label={scene.caption ?? 'Scene'}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={width} height={height} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>{shapes.filter((shape) => !whole(shape)).map(draw)}</g>
      {shapes.filter(whole).map(draw)}
      {shapes.map((shape, index) => {
        const spot = spots[index]
        if (!spot?.leader || !shape.label) return null
        const [[ax, ay], [bx, by]] = spot.leader
        const [dx, dy] = offset(shape)
        return (
          <line
            key={`leader-${shape.id}`}
            className={`md-scene-leader ${partClass(shape)}`}
            x1={ax + dx}
            y1={ay + dy}
            x2={bx + dx}
            y2={by + dy}
          />
        )
      })}
      {shapes.map((shape, index) => {
        const spot = spots[index]
        if (!spot || !shape.label) return null
        const [dx, dy] = offset(shape)
        return (
          <SceneLabel
            key={shape.id}
            className={`${shape.type === 'text' ? sceneClass(shape, 'md-scene-text') : 'md-scene-label'} ${partClass(shape)}`}
            text={shape.label}
            at={[spot.at[0] + dx, spot.at[1] + dy]}
            anchor={spot.anchor}
            k={k}
          />
        )
      })}
    </svg>
  )
}

/**
 * A drawing on its own plane, with square units fitted into the box (a flat scene of bare lines
 * may be drawn taller, `sceneStretch`, so its words fit). Its sliders move it, and
 * its stages add to it and change it; a shape not reached yet is dimmed, as in every stepped
 * diagram, and the stage's heading narrates below.
 */
function SceneView({ scene }: { scene: SceneVisual }): React.JSX.Element {
  const view = useMemo(() => sceneView(scene), [scene])
  const parameters = useParameters(scene.params)
  const [x0, x1] = view.x
  const [y0, y1] = view.y
  const shapes = drawScene(scene, parameters.values, view.x)
  const fitted = Math.min(SCENE_BOX.w / (x1 - x0), SCENE_BOX.h / (y1 - y0))
  const scale = shapes.some((shape) => shape.type === 'array')
    ? Math.min(SCENE_CELL, fitted)
    : fitted
  const width = (x1 - x0) * scale + SCENE_BOX.pad * 2
  const [planeRef, unitsPerPixel] = useUnitsPerPixel(width)
  // Every stage's lines at once, so the stretch holds still while the reader steps.
  const stretch = sceneStretch(shapes, view, scale, unitsPerPixel)
  const height = (y1 - y0) * scale * stretch + SCENE_BOX.pad * 2
  const toPixel = ([x, y]: [number, number]): Pixel => [
    SCENE_BOX.pad + (x - x0) * scale,
    SCENE_BOX.pad + (y1 - y) * scale * stretch
  ]
  const first = useMemo(() => firstSceneStep(scene), [scene])
  const count = scene.steps.length - first + 1
  const stepping = count > 1
  const secondsOf = (stage: number): number | undefined => scene.stages[stage - 1]?.seconds
  const duration = useMemo(
    () =>
      (step: number): number | undefined => {
        const seconds = scene.stages[first + step - 1]?.seconds
        return seconds === undefined ? undefined : seconds * 1000
      },
    [scene, first]
  )
  return (
    <span className="md-visual-scene">
      {scene.caption ? <span className="md-visual-caption">{scene.caption}</span> : null}
      <Stepped count={count} rest={false} duration={duration}>
        {(step) => {
          const at = first + (step ?? 0)
          return (
            <>
              <SceneStage
                scene={scene}
                values={parameters.values}
                view={view}
                stage={scene.steps.length > 0 ? at : undefined}
                seconds={secondsOf(at)}
                toPixel={toPixel}
                scale={scale}
                k={unitsPerPixel}
                width={width}
                height={height}
                planeRef={planeRef}
              />
              {stepping ? (
                <span className="md-scene-narration" aria-live="polite">
                  {at > 0 ? scene.steps[at - 1] : ''}
                </span>
              ) : null}
            </>
          )
        }}
      </Stepped>
      <ParameterSliders params={scene.params} parameters={parameters} />
    </span>
  )
}

/**
 * One diagram or arrangement of a layout. A panel still streaming in, or one whose lines draw
 * nothing, shows its lines instead.
 */
function LayoutPart({ node }: { node: LayoutNode }): React.JSX.Element {
  if (node.type === 'panel') {
    return (
      <span className={`md-visual-panel md-visual-panel--${node.kind}`}>
        {node.caption ? <span className="md-visual-caption">{node.caption}</span> : null}
        {node.visual ? (
          <VisualBody visual={node.visual} />
        ) : (
          <span className="md-visual-source">{node.source}</span>
        )}
      </span>
    )
  }
  return (
    <span className={`md-visual-group md-visual-group--${node.arrange}`}>
      {node.caption ? <span className="md-visual-caption">{node.caption}</span> : null}
      <span
        className="md-visual-group-items"
        style={
          node.arrange === 'grid'
            ? ({ '--md-visual-columns': node.columns } as React.CSSProperties)
            : undefined
        }
      >
        {node.children.map((child, index) => (
          <LayoutPart key={index} node={child} />
        ))}
      </span>
    </span>
  )
}

function VisualBody({ visual }: { visual: Visual }): React.JSX.Element {
  switch (visual.kind) {
    case 'layout':
      return (
        <span className="md-visual-layout">
          {visual.caption ? (
            <span className="md-visual-caption md-visual-caption--whole">{visual.caption}</span>
          ) : null}
          <LayoutPart node={visual.root} />
        </span>
      )
    case 'scene':
      return <SceneView scene={visual} />
    case 'flow':
      return (
        <Stepped count={visual.items.length} rest>
          {(step) => <Flow items={visual.items} step={step} />}
        </Stepped>
      )
    case 'cycle':
      return (
        <Stepped count={visual.items.length} rest>
          {(step) => <Cycle items={visual.items} step={step} />}
        </Stepped>
      )
    case 'network':
      return (
        <Stepped count={visual.edges.length} rest>
          {(step) => <Network nodes={visual.nodes} edges={visual.edges} step={step} />}
        </Stepped>
      )
    case 'timeline':
      return (
        <Stepped count={visual.items.length} rest>
          {(step) => <Timeline items={visual.items} step={step} />}
        </Stepped>
      )
    case 'tree':
      return <Tree roots={visual.roots} />
    case 'venn':
      return <Venn sections={visual.sections} />
    case 'matrix':
      return <Matrix sections={visual.sections} x={visual.x} y={visual.y} />
    case 'graph':
      return <GraphView graph={visual} />
    case 'chart':
      return <Chart title={visual.title} frames={visual.frames} />
    case 'trace':
      return <Trace head={visual.head} frames={visual.frames} parts={visual.parts} />
  }
}

function VisualBlock(props: VisualBlockProps): React.JSX.Element {
  const kind = props['data-kind'] as VisualBlockKind
  const source = props['data-source'] ?? ''
  const visual = useMemo(() => parseVisual(kind, source), [kind, source])
  const [showText, setShowText] = useState(false)
  const asText = showText || visual === null

  return (
    <span
      className={`md-visual md-visual--${kind}`}
      data-atom-start={props['data-atom-start']}
      data-atom-end={props['data-atom-end']}
    >
      {asText ? <span className="md-visual-source">{source}</span> : <VisualBody visual={visual} />}
      {visual ? (
        <button
          type="button"
          className="md-visual-toggle"
          title={showText ? 'Show the diagram' : 'Show the text it was drawn from'}
          onClick={() => setShowText((open) => !open)}
        >
          {showText ? 'Diagram' : 'Text'}
        </button>
      ) : null}
    </span>
  )
}

export default VisualBlock
