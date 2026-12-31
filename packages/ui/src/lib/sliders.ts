/**
 * Sliders and fixed numbers shared by the diagrams that compute (`graph`, `scene`): a line
 * `a: 0 | 5 | 1` makes a value the reader drags or plays, and every number may be written as an
 * expression without x (`-2`, `pi/2`, `sqrt(2)`).
 */
import type { Vars } from './math-expression'
import { compileExpression, isParameterName } from './math-expression'

/** `a: 0 | 5 | 1`: a value the reader slides between `min` and `max`, starting at `start`. */
export interface GraphParam {
  name: string
  min: number
  max: number
  start: number
  /** `button t: Transpose`: a button with these words that plays t from 0 to 1 and back. */
  button?: string
}

/** A number written as an expression without x (`-2`, `pi/2`, `sqrt(2)`). */
export function constant(text: string): number | null {
  const fn = compileExpression(text)
  const value = fn ? fn(0) : NaN
  return Number.isFinite(value) ? value : null
}

/** The values every parameter starts at. */
export function startValues(params: GraphParam[]): Vars {
  return Object.fromEntries(params.map((param) => [param.name, param.start]))
}

/**
 * `a: 0 | 5` or `a: 0 | 5 | 1`, or `button t: what it does`; anything else on the line is not a
 * parameter.
 */
export function parseParam(line: string): GraphParam | null {
  const button = /^button\s+([a-z])\s*:\s*(\S.*)$/i.exec(line)
  if (button) {
    const name = button[1].toLowerCase()
    const words = button[2].replace(/[*_`]{2,}|`/g, '').trim()
    return isParameterName(name) ? { name, min: 0, max: 1, start: 0, button: words } : null
  }
  const match = /^([a-z])\s*:\s*(.+\|.+)$/i.exec(line)
  const name = match?.[1].toLowerCase()
  if (!match || !name || !isParameterName(name)) return null
  const [min, max, start] = match[2].split('|').map((part) => constant(part))
  if (min === null || max === null || min === undefined || max === undefined || max <= min) {
    return null
  }
  const first = start ?? (min <= 1 && max >= 1 ? 1 : (min + max) / 2)
  return { name, min, max, start: Math.min(max, Math.max(min, first)) }
}

/** `low | high` with high above low. */
export function parseRange(text: string): [number, number] | undefined {
  const [low, high] = text.split('|').map((part) => constant(part))
  return low !== null && high !== null && low !== undefined && high !== undefined && high > low
    ? [low, high]
    : undefined
}

/**
 * Every combination of each parameter's ends and start. A view is fitted to all of them once,
 * so it stands still while a slider moves and the drawing is what changes.
 */
export function parameterCorners(params: GraphParam[]): Vars[] {
  return params.reduce<Vars[]>(
    (corners, param) =>
      corners.flatMap((vars) =>
        [param.min, param.start, param.max].map((value) => ({ ...vars, [param.name]: value }))
      ),
    [{}]
  )
}

/** One sweep of a playing slider from end to end. */
const SWEEP_MS = 3500
/** A button's change from one end to the other. */
const PRESS_MS = 700

/** Something moving a parameter by itself: a slider sent back and forth, or a pressed button. */
export interface Playing {
  name: string
  /** Where on the way up it stood when it was set going, from 0 to 1. */
  from: number
  /** The end a button goes to, where it stops; a slider goes back and forth. */
  to?: 0 | 1
  /** When it was set going, in ms on the page's clock. */
  since: number
}

/** Eased at both ends, as a hand would carry it. */
export function easeInOut(time: number): number {
  return time < 0.5 ? 4 * time ** 3 : 1 - (-2 * time + 2) ** 3 / 2
}

/** 0 → 1 → 0 as `phase` goes 0 → 1 → 2, and round again. */
function triangle(phase: number): number {
  const turn = ((phase % 2) + 2) % 2
  return turn <= 1 ? turn : 2 - turn
}

/** Where it stands at `now`, from 0 to 1 between the parameter's ends. */
export function playedTo({ from, to, since }: Playing, now: number): number {
  // A frame's own time may lie just before the press that it draws.
  const passed = Math.max(0, now - since)
  return to === undefined
    ? triangle(from + passed / SWEEP_MS)
    : from + (to - from) * easeInOut(Math.min(1, passed / PRESS_MS))
}

/** Whether a button has reached its end; a slider never does. */
export function hasArrived({ to, since }: Playing, now: number): boolean {
  return to !== undefined && now - since >= PRESS_MS
}

/** What goes on by itself once a slider is taken hold of: only the buttons on their way. */
export function buttonsOnly(playing: readonly Playing[]): Playing[] {
  return playing.filter((item) => item.to !== undefined)
}

/**
 * `playing` with the button `name`, now at `value`, sent to its other end; pressed on its way, it
 * turns round. The others keep going, or a change begun would stand half done.
 */
export function pressed(
  playing: readonly Playing[],
  name: string,
  value: number,
  now: number
): Playing[] {
  const going = playing.find((item) => item.name === name)
  const to = going?.to === undefined ? (value < 0.5 ? 1 : 0) : going.to === 1 ? 0 : 1
  return [...playing.filter((item) => item.name !== name), { name, from: value, to, since: now }]
}
