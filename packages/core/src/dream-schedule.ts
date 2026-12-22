/**
 * Timing and selection policy for the dream, the daily Knowledge Base review (T91), in both apps.
 *
 * Pure functions only: each app's scheduler (`kb/maintenance.ts` on the desktop, `kb.js` in the
 * extension) owns timers, storage and messages, so the decisions that matter (when to run, what
 * to run on, how long to back off) can be tested without either.
 */

/** About once a day: the next dream is due this long after the last one finished. */
export const DREAM_INTERVAL_MS = 20 * 60 * 60_000
/** How often an open app looks again, so a sleeping laptop or a changed clock is caught up. */
export const DREAM_CHECK_INTERVAL_MS = 60 * 60_000
/** A dream waits for this long after the last conversation write, so it never runs mid-session. */
export const DREAM_QUIET_MS = 10 * 60_000
/** Enabling learning or assigning its model has no session to wait for. */
export const AUTO_CONFIG_DELAY_MS = 20_000
/** Gap between passes while a dream's queue remains, so history drains in bounded runs. */
export const AUTO_BACKLOG_INTERVAL_MS = 45_000
/** Minimum delay after launch, so window creation and the first paint win the CPU. */
export const AUTO_STARTUP_DELAY_MS = 60_000
export const AUTO_RETRY_BASE_MS = 2 * 60_000
export const AUTO_RETRY_MAX_MS = 30 * 60_000

/** Conversation material one curator pass reads, so several small conversations share a pass. */
export const DREAM_BATCH_CHARS = 60_000
/** Conversations one curator pass reads at most. */
export const DREAM_BATCH_SIZE = 8
/** Curator passes one run makes at most; a longer queue continues after `AUTO_BACKLOG_INTERVAL_MS`. */
export const DREAM_MAX_PASSES = 6

/** Exponential retry with a ceiling: a broken provider must never be hammered. */
export function autoRetryDelayMs(failedAttempts: number): number {
  const attempts = Math.max(1, Math.trunc(failedAttempts))
  return Math.min(AUTO_RETRY_MAX_MS, AUTO_RETRY_BASE_MS * 2 ** (attempts - 1))
}

/** The conversations still to curate, newest first; the caller's list is already sorted. */
export function selectUnfed<T extends { kbFed: boolean }>(metas: T[]): T[] {
  return metas.filter((meta) => !meta.kbFed)
}

/**
 * What is left of a dream that began at `startedAt`: the unread items saved before it did. What
 * the user has written since belongs to the next dream; reading it now would be reading along
 * with them, again after every answer.
 */
export function leftOfDream<T>(
  unfed: readonly T[],
  startedAt: number,
  savedAt: (item: T) => number
): T[] {
  return unfed.filter((item) => !(savedAt(item) > startedAt))
}

/** When the rest of a dream goes on: shortly, but not while the user is in a session. */
export function continueDelayMs(lastSaveAt: number | null, now: number): number {
  const quiet = lastSaveAt === null ? 0 : lastSaveAt + DREAM_QUIET_MS - now
  return Math.max(AUTO_BACKLOG_INTERVAL_MS, quiet)
}

function parsed(iso: string | null): number {
  const time = iso ? Date.parse(iso) : NaN
  return Number.isFinite(time) ? time : NaN
}

/**
 * When the next dream may start: a day after the last one, and only once the user has left the
 * conversations alone for `DREAM_QUIET_MS`. Never dreamed before means due now.
 */
export function nextDreamAt(input: {
  lastDreamAt: string | null
  lastSaveAt: number | null
  now: number
}): number {
  const last = parsed(input.lastDreamAt)
  // A clock set back must not postpone the dream by the difference.
  const due = Number.isFinite(last) && last <= input.now ? last + DREAM_INTERVAL_MS : input.now
  const quiet = input.lastSaveAt === null ? input.now : input.lastSaveAt + DREAM_QUIET_MS
  return Math.max(due, quiet)
}

/** How long to wait before looking again: until the dream is due, but at most an hour. */
export function dreamCheckDelayMs(dueAt: number, now: number): number {
  return Math.min(DREAM_CHECK_INTERVAL_MS, Math.max(0, dueAt - now))
}

/**
 * Packs conversations into curator passes in their order: a pass takes up to `size` of them and
 * `budget` characters of material, and a conversation larger than the budget gets a pass alone.
 */
export function packDreamBatches<T extends { chars: number }>(
  items: T[],
  budget: number = DREAM_BATCH_CHARS,
  size: number = DREAM_BATCH_SIZE
): T[][] {
  const batches: T[][] = []
  let current: T[] = []
  let chars = 0
  for (const item of items) {
    if (current.length > 0 && (current.length >= size || chars + item.chars > budget)) {
      batches.push(current)
      current = []
      chars = 0
    }
    current.push(item)
    chars += item.chars
  }
  if (current.length > 0) batches.push(current)
  return batches
}
