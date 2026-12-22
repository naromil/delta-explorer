import { describe, expect, it } from 'vitest'
import {
  AUTO_RETRY_BASE_MS,
  AUTO_RETRY_MAX_MS,
  autoRetryDelayMs,
  DREAM_CHECK_INTERVAL_MS,
  DREAM_INTERVAL_MS,
  DREAM_QUIET_MS,
  dreamCheckDelayMs,
  nextDreamAt,
  packDreamBatches,
  selectUnfed,
  AUTO_BACKLOG_INTERVAL_MS,
  continueDelayMs,
  leftOfDream
} from '../src/dream-schedule'

const NOW = Date.parse('2026-12-14T12:00:00.000Z')
const HOUR = 60 * 60_000

describe('autoRetryDelayMs', () => {
  it('backs off exponentially and caps the wait', () => {
    expect(autoRetryDelayMs(1)).toBe(AUTO_RETRY_BASE_MS)
    expect(autoRetryDelayMs(2)).toBe(AUTO_RETRY_BASE_MS * 2)
    expect(autoRetryDelayMs(3)).toBe(AUTO_RETRY_BASE_MS * 4)
    expect(autoRetryDelayMs(20)).toBe(AUTO_RETRY_MAX_MS)
  })

  it('treats a zero or fractional attempt count as the first attempt', () => {
    expect(autoRetryDelayMs(0)).toBe(AUTO_RETRY_BASE_MS)
    expect(autoRetryDelayMs(1.7)).toBe(AUTO_RETRY_BASE_MS)
  })
})

describe('selectUnfed', () => {
  it('keeps the unfed conversations in the given order', () => {
    const metas = [
      { id: 'a', kbFed: false },
      { id: 'b', kbFed: true },
      { id: 'c', kbFed: false }
    ]
    expect(selectUnfed(metas).map((meta) => meta.id)).toEqual(['a', 'c'])
  })
})

describe('nextDreamAt', () => {
  it('is due at once when there never was a dream and nothing was saved', () => {
    expect(nextDreamAt({ lastDreamAt: null, lastSaveAt: null, now: NOW })).toBe(NOW)
  })

  it('comes about a day after the last dream', () => {
    const last = new Date(NOW - 2 * HOUR).toISOString()
    expect(nextDreamAt({ lastDreamAt: last, lastSaveAt: null, now: NOW })).toBe(
      NOW - 2 * HOUR + DREAM_INTERVAL_MS
    )
  })

  it('waits until the user has left the conversations alone', () => {
    const last = new Date(NOW - 2 * DREAM_INTERVAL_MS).toISOString()
    const lastSaveAt = NOW - 60_000
    expect(nextDreamAt({ lastDreamAt: last, lastSaveAt, now: NOW })).toBe(
      lastSaveAt + DREAM_QUIET_MS
    )
  })

  it('does not let a clock set back postpone it', () => {
    const future = new Date(NOW + 5 * HOUR).toISOString()
    expect(nextDreamAt({ lastDreamAt: future, lastSaveAt: null, now: NOW })).toBe(NOW)
    expect(nextDreamAt({ lastDreamAt: 'garbage', lastSaveAt: null, now: NOW })).toBe(NOW)
  })
})

describe('dreamCheckDelayMs', () => {
  it('looks again when the dream is due, but at least every hour', () => {
    expect(dreamCheckDelayMs(NOW + 5 * 60_000, NOW)).toBe(5 * 60_000)
    expect(dreamCheckDelayMs(NOW + 10 * HOUR, NOW)).toBe(DREAM_CHECK_INTERVAL_MS)
    expect(dreamCheckDelayMs(NOW - HOUR, NOW)).toBe(0)
  })
})

describe('the rest of a dream', () => {
  it('leaves what was written after it began to the next one', () => {
    const items = [{ at: 5 }, { at: 10 }, { at: 11 }, { at: NaN }]
    expect(leftOfDream(items, 10, (item) => item.at)).toEqual([{ at: 5 }, { at: 10 }, { at: NaN }])
  })

  it('goes on shortly, or once the user has left the conversations alone', () => {
    expect(continueDelayMs(null, 1000)).toBe(AUTO_BACKLOG_INTERVAL_MS)
    expect(continueDelayMs(1000, 1000)).toBe(DREAM_QUIET_MS)
    expect(continueDelayMs(0, 2 * DREAM_QUIET_MS)).toBe(AUTO_BACKLOG_INTERVAL_MS)
  })
})

describe('packDreamBatches', () => {
  const item = (id: string, chars: number): { id: string; chars: number } => ({ id, chars })
  const ids = (batches: Array<Array<{ id: string }>>): string[][] =>
    batches.map((batch) => batch.map(({ id }) => id))

  it('lets several small conversations share one pass', () => {
    expect(ids(packDreamBatches([item('a', 10), item('b', 10), item('c', 10)], 100, 8))).toEqual([
      ['a', 'b', 'c']
    ])
  })

  it('starts a new pass at the character budget or the size limit', () => {
    expect(ids(packDreamBatches([item('a', 60), item('b', 60), item('c', 10)], 100, 8))).toEqual([
      ['a'],
      ['b', 'c']
    ])
    expect(ids(packDreamBatches([item('a', 1), item('b', 1), item('c', 1)], 100, 2))).toEqual([
      ['a', 'b'],
      ['c']
    ])
  })

  it('gives a conversation larger than the budget a pass of its own', () => {
    expect(ids(packDreamBatches([item('a', 500), item('b', 10)], 100, 8))).toEqual([['a'], ['b']])
    expect(packDreamBatches([], 100, 8)).toEqual([])
  })
})
