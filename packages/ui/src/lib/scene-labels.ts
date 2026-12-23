/**
 * Where a scene's words go so they do not sit on its lines and still read as whose they are.
 * Every label offers spots it could stand at, the one its shape would use first; `placeLabels`
 * takes, label by label, the spot whose box crosses the least drawing and other labels, stays
 * near its own shape and nearer it than to any other, and a placed label is in the way of the
 * next. A spot past the plane's edge costs a little: the plane grows to hold it
 * (`labelsExtent`). Pure: pixels in, pixels out.
 */

export type LabelPixel = [number, number]
export type LabelAnchor = 'start' | 'middle' | 'end'

/** A spot a label may take: its text's anchor point (baseline) and a cost for leaving the first. */
export type LabelSpot = { at: LabelPixel; anchor: LabelAnchor; cost: number }

/** A chosen spot, with a thin line to its shape when it had to stand apart from it. */
export type LabelPlacement = LabelSpot & { leader?: [LabelPixel, LabelPixel] }

export type LabelRequest = {
  /** Drawn width and the distance from the baseline to the top and to the bottom. */
  width: number
  ascent: number
  descent: number
  /** The first is where the shape would put it; an empty list places nothing. */
  spots: LabelSpot[]
  /** The shape it names, as the obstacles' `owner`; or the point it was set at (free words). */
  owner?: number
  home?: LabelPixel
  /** How much nearer its own shape than any other it should stay, in pixels. */
  margin: number
}

/** What the drawing is made of: lines, and areas such as a box or a node. */
export type LabelObstacle = { owner?: number } & (
  | { type: 'segment'; a: LabelPixel; b: LabelPixel }
  | { type: 'area'; x: number; y: number; w: number; h: number }
)

type Box = { x: number; y: number; w: number; h: number }

/** A label's weight against lines, against another label's area and against the edge. */
const LINE_WEIGHT = 1
const LABEL_WEIGHT = 0.25
const AREA_WEIGHT = 0.08
const EDGE_WEIGHT = 0.015
/** Per pixel off its own shape, and per pixel another shape is nearer than its own (+ margin). */
const DISTANCE_WEIGHT = 0.25
const AMBIGUITY_WEIGHT = 2.5
/** A leader line: what it costs to draw one, per pixel of it, and per line it crosses. */
const LEADER_COST = 7
const LEADER_LENGTH_WEIGHT = 0.08
const LEADER_CROSSING = 12
/** Free words name a shape this near them (in label margins), preferring one centred on them. */
const OWNER_REACH = 5

export function labelBox(request: LabelRequest, spot: LabelSpot): Box {
  const x =
    spot.anchor === 'start'
      ? spot.at[0]
      : spot.anchor === 'middle'
        ? spot.at[0] - request.width / 2
        : spot.at[0] - request.width
  return {
    x,
    y: spot.at[1] - request.ascent,
    w: request.width,
    h: request.ascent + request.descent
  }
}

/** How much of the segment lies inside the box (Liang–Barsky clipping). */
export function segmentInBox(a: LabelPixel, b: LabelPixel, box: Box): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  let t0 = 0
  let t1 = 1
  const edges: Array<[number, number]> = [
    [-dx, a[0] - box.x],
    [dx, box.x + box.w - a[0]],
    [-dy, a[1] - box.y],
    [dy, box.y + box.h - a[1]]
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return 0
      continue
    }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    if (t0 > t1) return 0
  }
  return (t1 - t0) * Math.hypot(dx, dy)
}

function pointBoxDistance([x, y]: LabelPixel, box: Box): number {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.w))
  const dy = Math.max(box.y - y, 0, y - (box.y + box.h))
  return Math.hypot(dx, dy)
}

function pointSegmentDistance(p: LabelPixel, a: LabelPixel, b: LabelPixel): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}

/** How far the box is from an obstacle: 0 when they touch. */
export function obstacleDistance(obstacle: LabelObstacle, box: Box): number {
  if (obstacle.type === 'area') {
    const dx = Math.max(obstacle.x - (box.x + box.w), 0, box.x - (obstacle.x + obstacle.w))
    const dy = Math.max(obstacle.y - (box.y + box.h), 0, box.y - (obstacle.y + obstacle.h))
    return Math.hypot(dx, dy)
  }
  if (segmentInBox(obstacle.a, obstacle.b, box) > 0) return 0
  const corners: LabelPixel[] = [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h]
  ]
  return Math.min(
    pointBoxDistance(obstacle.a, box),
    pointBoxDistance(obstacle.b, box),
    ...corners.map((corner) => pointSegmentDistance(corner, obstacle.a, obstacle.b))
  )
}

function closestOnSegment(p: LabelPixel, a: LabelPixel, b: LabelPixel): LabelPixel {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    : 0
  return [a[0] + t * dx, a[1] + t * dy]
}

/** The point of an obstacle nearest the given point. */
function closestOn(obstacle: LabelObstacle, p: LabelPixel): LabelPixel {
  if (obstacle.type === 'segment') return closestOnSegment(p, obstacle.a, obstacle.b)
  return [
    Math.max(obstacle.x, Math.min(obstacle.x + obstacle.w, p[0])),
    Math.max(obstacle.y, Math.min(obstacle.y + obstacle.h, p[1]))
  ]
}

function segmentsCross(a: LabelPixel, b: LabelPixel, c: LabelPixel, d: LabelPixel): boolean {
  const side = (p: LabelPixel, q: LabelPixel, r: LabelPixel): number =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

/**
 * The shape free words most likely name: one near the point they were set at, the nearer and
 * the more centred on them the likelier (a word under a short dash names the dash, not the long
 * line just below it). None when nothing is within reach.
 */
export function inferOwner(
  home: LabelPixel,
  obstacles: LabelObstacle[],
  reach: number
): number | undefined {
  let best: { owner: number; score: number } | undefined
  for (const obstacle of obstacles) {
    if (obstacle.owner === undefined) continue
    const near = closestOn(obstacle, home)
    const distance = Math.hypot(near[0] - home[0], near[1] - home[1])
    if (distance > reach) continue
    const centre: LabelPixel =
      obstacle.type === 'segment'
        ? [(obstacle.a[0] + obstacle.b[0]) / 2, (obstacle.a[1] + obstacle.b[1]) / 2]
        : [obstacle.x + obstacle.w / 2, obstacle.y + obstacle.h / 2]
    const offCentre = Math.hypot(near[0] - centre[0], near[1] - centre[1])
    const score = distance + offCentre * 0.25
    if (!best || score < best.score) best = { owner: obstacle.owner, score }
  }
  return best?.owner
}

/** How the box stands to its own shape: how far, the nearest pair of points, the nearest other. */
function standing(
  owner: number | undefined,
  home: LabelPixel | undefined,
  box: Box,
  obstacles: LabelObstacle[]
): { own: number; other: number; from?: LabelPixel; to?: LabelPixel } {
  let own = Infinity
  let other = Infinity
  let to: LabelPixel | undefined
  const centre: LabelPixel = [box.x + box.w / 2, box.y + box.h / 2]
  for (const obstacle of obstacles) {
    if (obstacle.owner === undefined) continue
    const distance = obstacleDistance(obstacle, box)
    if (owner !== undefined && obstacle.owner === owner) {
      if (distance < own) {
        own = distance
        to = closestOn(obstacle, centre)
      }
    } else other = Math.min(other, distance)
  }
  if (owner === undefined && home) {
    own = pointBoxDistance(home, box)
    to = home
  }
  if (!to) return { own, other }
  const from: LabelPixel = [
    Math.max(box.x, Math.min(box.x + box.w, to[0])),
    Math.max(box.y, Math.min(box.y + box.h, to[1]))
  ]
  return { own, other, from, to }
}

/**
 * What it costs for the box to read as its shape's: beside it, its distance from it and how much
 * nearer another shape is; apart from it, a leader line to it, by its length and what it
 * crosses. The cheaper of the two, with the leader when that is the one.
 */
function ownership(
  request: LabelRequest,
  owner: number | undefined,
  box: Box,
  obstacles: LabelObstacle[]
): { penalty: number; leader?: [LabelPixel, LabelPixel] } {
  const { own, other, from, to } = standing(owner, request.home, box, obstacles)
  if (own === Infinity || !from || !to) return { penalty: 0 }
  const beside =
    own * DISTANCE_WEIGHT + Math.max(0, own + request.margin - other) * AMBIGUITY_WEIGHT
  if (own <= request.margin) return { penalty: beside }
  let crossings = 0
  for (const obstacle of obstacles) {
    if (obstacle.type !== 'segment' || obstacle.owner === owner) continue
    if (segmentsCross(from, to, obstacle.a, obstacle.b)) crossings++
  }
  const apart = LEADER_COST + own * LEADER_LENGTH_WEIGHT + crossings * LEADER_CROSSING
  return apart < beside ? { penalty: apart, leader: [from, to] } : { penalty: beside }
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

function spotPenalty(
  box: Box,
  obstacles: LabelObstacle[],
  placed: Box[],
  bounds: { width: number; height: number }
): number {
  let penalty = 0
  for (const obstacle of obstacles) {
    penalty +=
      obstacle.type === 'segment'
        ? segmentInBox(obstacle.a, obstacle.b, box) * LINE_WEIGHT
        : overlapArea(box, obstacle) * AREA_WEIGHT
  }
  for (const other of placed) penalty += overlapArea(box, other) * LABEL_WEIGHT
  const inside = overlapArea(box, { x: 0, y: 0, w: bounds.width, h: bounds.height })
  penalty += (box.w * box.h - inside) * EDGE_WEIGHT
  return penalty
}

/**
 * The chosen spot of every request, in order; null for a request with no spots. Free words (a
 * `home`, no `owner`) are held to the shape they most likely name. The score is what the
 * placement cost in all: 0 when every label stands where its shape put it, clear of everything.
 */
export function placeLabels(
  requests: LabelRequest[],
  obstacles: LabelObstacle[],
  bounds: { width: number; height: number }
): { spots: Array<LabelPlacement | null>; score: number } {
  const placed: Box[] = []
  let total = 0
  const spots = requests.map((request) => {
    const owner =
      request.owner ??
      (request.home ? inferOwner(request.home, obstacles, request.margin * OWNER_REACH) : undefined)
    let best: { spot: LabelPlacement; box: Box; score: number } | null = null
    for (const spot of request.spots) {
      const box = labelBox(request, spot)
      const { penalty, leader } = ownership(request, owner, box, obstacles)
      const score = spot.cost + penalty + spotPenalty(box, obstacles, placed, bounds)
      if (!best || score < best.score - 1e-9)
        best = { spot: leader ? { ...spot, leader } : spot, box, score }
    }
    if (!best) return null
    placed.push(best.box)
    total += best.score
    return best.spot
  })
  return { spots, score: total }
}

/** What a picture that moves looks like at one moment: its labels, some out of sight, and lines. */
export type LabelFrame = {
  requests: Array<LabelRequest | null>
  obstacles: LabelObstacle[]
}

/**
 * One spot per label for a picture that moves, as its index: the spot that is clearest over all
 * the moments given, so that a label keeps its side of its shape instead of jumping about it.
 */
export function settleLabels(
  frames: LabelFrame[],
  bounds: { width: number; height: number }
): number[] {
  const placed: Box[][] = frames.map(() => [])
  return (frames[0]?.requests ?? []).map((_, label) => {
    const options = Math.max(...frames.map((frame) => frame.requests[label]?.spots.length ?? 0))
    let best = { spot: 0, score: Infinity }
    for (let spot = 0; spot < options; spot += 1) {
      let score = 0
      frames.forEach(({ requests, obstacles }, at) => {
        const request = requests[label]
        const place = request?.spots[spot]
        if (!request || !place) return
        const box = labelBox(request, place)
        score += place.cost + spotPenalty(box, obstacles, placed[at], bounds)
      })
      if (score < best.score - 1e-9) best = { spot, score }
    }
    frames.forEach(({ requests }, at) => {
      const request = requests[label]
      const place = request?.spots[best.spot]
      if (request && place) placed[at].push(labelBox(request, place))
    })
    return best.spot
  })
}

/** The plane and every placed label's box together: what the drawing must show. */
export function labelsExtent(
  requests: LabelRequest[],
  spots: Array<LabelSpot | null>,
  bounds: { width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  let x0 = 0
  let y0 = 0
  let x1 = bounds.width
  let y1 = bounds.height
  spots.forEach((spot, index) => {
    if (!spot) return
    const box = labelBox(requests[index], spot)
    x0 = Math.min(x0, box.x - 2)
    y0 = Math.min(y0, box.y - 2)
    x1 = Math.max(x1, box.x + box.w + 2)
    y1 = Math.max(y1, box.y + box.h + 2)
  })
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}
