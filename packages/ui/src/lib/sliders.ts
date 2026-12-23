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
