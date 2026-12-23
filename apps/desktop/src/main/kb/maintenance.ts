import { BrowserWindow } from 'electron'
import type { ConversationMeta, ConversationRecord } from '@delta/core/conversation'
import type { KbMaintenanceStatus, KbRunResult } from '../../shared/kb'
import { loadAppSettings, onAppConfigChanged, resolveRole } from '../config'
import { listUnfedConversations, onConversationSaved } from '../conversations'
import { runKbAnalysis } from './run'
import {
  AUTO_CONFIG_DELAY_MS,
  AUTO_STARTUP_DELAY_MS,
  autoRetryDelayMs,
  continueDelayMs,
  DREAM_MAX_PASSES,
  dreamCheckDelayMs,
  leftOfDream,
  nextDreamAt,
  selectUnfed
} from '@delta/core/dream-schedule'
import { reopenModelQuestions } from './own-questions'
import { loadKbState, saveKbState } from './store'

/**
 * The dream: automatic Knowledge Base maintenance, about once a day (T91).
 *
 * Notes are taken after each answer; once a day, independently of the user's sessions, the
 * curator files, abstracts and connects them, reading each conversation changed since the last
 * dream once, and only what is new in it. Chat and look-up read the base per request, so a
 * finished dream takes effect without any user action.
 *
 * Pacing rules:
 * - a dream is due a day after the last one finished, checked at launch and every hour while
 *   the app is open, and waits until no conversation was saved for `DREAM_QUIET_MS`;
 * - runs are serialized through one queue, shared with the manual Analyze buttons;
 * - a run makes at most `DREAM_MAX_PASSES` passes, then the queue continues on a short
 *   timer, so first-run history never becomes one huge call; a conversation the user goes on
 *   with while a dream runs waits for the next one, so the dream never reads along with them;
 * - failures back off exponentially and land in `state.json` for the UI;
 * - nothing runs without a `kb-maintenance` model assignment.
 */

let timer: NodeJS.Timeout | undefined
let running = false
let started = false
let pendingCount = 0
let queue: Promise<unknown> = Promise.resolve()
let unsubscribeConversations: (() => void) | null = null
let unsubscribeConfig: (() => void) | null = null
let activeRunController: AbortController | null = null
/** The last conversation write this session; a dream waits until the user has left them alone. */
let lastSaveAt: number | null = null
/**
 * When the dream still draining its queue began, or null: the next run continues it without
 * waiting for the day, with what was saved before then.
 */
let dreamStartedAt: number | null = null
/** Invalidates startup probes and queue scans that straddle a stop. */
let lifecycle = 0

/* ---- Queue ---- */

/** Serializes every KB pass, manual or automatic, so two runs never interleave writes. */
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task)
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

/* ---- Status ---- */

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function countPending(): Promise<number> {
  return selectUnfed(await listUnfedConversations()).length
}

function savedAt(meta: ConversationMeta): number {
  return Date.parse(meta.updatedAt)
}

function dueAt(): number {
  return nextDreamAt({ lastDreamAt: loadKbState().lastDreamAt, lastSaveAt, now: Date.now() })
}

function buildStatus(): KbMaintenanceStatus {
  const state = loadKbState()
  return {
    enabled: loadAppSettings().kbAutoMaintain,
    configured: resolveRole('kb-maintenance') !== null,
    state: running ? 'running' : state.lastError ? 'error' : 'idle',
    pending: pendingCount,
    lastLearnedAt: state.lastLearnedAt,
    lastAnalyzed: state.lastAnalyzed,
    lastError: state.lastError,
    lastChanges: state.lastChanges,
    nextDreamAt: pendingCount > 0 ? new Date(dueAt()).toISOString() : null
  }
}

/** Pushes the current status to every window that may be showing it. */
function publishStatus(): KbMaintenanceStatus {
  const status = buildStatus()
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    try {
      win.webContents.send('kb-status', status)
    } catch (err) {
      console.warn('Failed to publish KB status:', err)
    }
  }
  return status
}

async function refreshStatus(): Promise<KbMaintenanceStatus> {
  pendingCount = await countPending()
  return publishStatus()
}

/** Latest status for the Knowledge view; recounts the queue before answering. */
export async function getKbMaintenanceStatus(): Promise<KbMaintenanceStatus> {
  pendingCount = await countPending()
  return buildStatus()
}

/* ---- Scheduling ---- */

function schedule(delayMs: number): void {
  clearTimeout(timer)
  timer = setTimeout(
    () => {
      timer = undefined
      void runDream().catch((err) => console.warn('The dream failed:', err))
    },
    Math.max(0, delayMs)
  )
  // A pending learning pass must never be the reason Electron stays alive.
  timer.unref()
}

/** Looks again when the dream is due, or in an hour at most. */
function planNextCheck(): void {
  schedule(dreamCheckDelayMs(dueAt(), Date.now()))
}

/**
 * One bounded run of the dream. Safe to call at any time: it re-reads the setting, the model
 * assignment, the time of the last dream and the queue, so a stale timer cannot do wrong work.
 */
async function runDream(): Promise<void> {
  if (running) return
  if (!loadAppSettings().kbAutoMaintain) return
  if (!resolveRole('kb-maintenance')) {
    await refreshStatus()
    return
  }
  if (dreamStartedAt === null && dueAt() > Date.now()) {
    planNextCheck()
    return
  }

  // Claim the pass before the first await: two timer callbacks must never both
  // select the same batch and enqueue overlapping runs.
  const generation = lifecycle
  running = true
  let controller: AbortController | null = null

  try {
    const startedAt = dreamStartedAt ?? Date.now()
    await reopenModelQuestions()
    const all = selectUnfed(await listUnfedConversations())
    // A stop landed while the queue was being read.
    if (generation !== lifecycle) return
    pendingCount = all.length
    const unfed = dreamStartedAt === null ? all : leftOfDream(all, startedAt, savedAt)
    if (unfed.length === 0) {
      const state = loadKbState()
      // The rest was written to meanwhile: this dream is done, unless it never read anything.
      if (dreamStartedAt !== null && state.failedAttempts === 0) {
        saveKbState({ ...state, lastDreamAt: new Date().toISOString() })
      }
      dreamStartedAt = null
      planNextCheck()
      return
    }
    dreamStartedAt = startedAt

    const runController = new AbortController()
    controller = runController
    activeRunController = runController
    publishStatus()

    const result = await runExclusive(() =>
      runKbAnalysis(unfed, {
        markFed: true,
        signal: runController.signal,
        maxPasses: DREAM_MAX_PASSES
      })
    )
    if (runController.signal.aborted || generation !== lifecycle) return

    const now = new Date().toISOString()
    const waiting = selectUnfed(await listUnfedConversations())
    pendingCount = waiting.length
    if (runController.signal.aborted || generation !== lifecycle) return
    // A run that read nothing has nothing left it can read: a record that does not load
    // would otherwise keep the dream going for good.
    const unfinished =
      result.conversationsAnalyzed > 0 && leftOfDream(waiting, startedAt, savedAt).length > 0
    // A manual pass may have finished while this pass waited in the queue; keep
    // its learning event instead of restoring the snapshot taken before it.
    const state = loadKbState()
    saveKbState({
      lastRunAt: now,
      lastLearnedAt: result.conversationsAnalyzed > 0 ? now : state.lastLearnedAt,
      lastAnalyzed: result.conversationsAnalyzed,
      lastError: null,
      failedAttempts: 0,
      lastChanges: result.conversationsAnalyzed > 0 ? result.changes : state.lastChanges,
      // The dream is over once its queue is; until then it continues shortly.
      lastDreamAt: unfinished ? state.lastDreamAt : now,
      questionsSorted: state.questionsSorted
    })
    if (unfinished) schedule(continueDelayMs(lastSaveAt, Date.now()))
    else {
      dreamStartedAt = null
      planNextCheck()
    }
  } catch (err) {
    if (controller?.signal.aborted || generation !== lifecycle) return
    // Read the state as it is *now*: another pass may have finished while this
    // one waited in the queue, and its learning event must not be overwritten.
    const state = loadKbState()
    const failedAttempts = state.failedAttempts + 1
    const message = errorMessage(err)
    saveKbState({
      ...state,
      lastRunAt: new Date().toISOString(),
      lastError: message,
      failedAttempts
    })
    // A failed dream is retried with backoff, still as the same dream.
    schedule(autoRetryDelayMs(failedAttempts))
  } finally {
    if (activeRunController === controller) activeRunController = null
    running = false
    if (generation === lifecycle && !controller?.signal.aborted) publishStatus()
  }
}

/**
 * A conversation write is the only source of new learning material, and a sign the user is
 * in a session: a dream that is due waits until they have left the conversations alone.
 */
function handleConversationSaved(record: ConversationRecord): void {
  lastSaveAt = Date.now()
  if (record.kbFed || running) return
  if (!loadAppSettings().kbAutoMaintain) return
  if (!resolveRole('kb-maintenance')) return
  planNextCheck()
}

/**
 * Enabling automatic learning, or assigning the maintenance model, must take
 * effect without waiting for the next chat: re-check the queue on any save.
 */
function handleAppConfigChanged(): void {
  void refreshStatus()
    .then((status) => {
      if (!started || !status.enabled || !status.configured || status.pending === 0) return
      schedule(AUTO_CONFIG_DELAY_MS)
    })
    .catch((err) => console.warn('Failed to react to a config change:', err))
}

/* ---- Lifecycle ---- */

export function startKbAutoMaintenance(): void {
  if (started) return
  started = true
  const token = ++lifecycle
  unsubscribeConversations = onConversationSaved(handleConversationSaved)
  unsubscribeConfig = onAppConfigChanged(handleAppConfigChanged)

  void (async () => {
    try {
      const status = await refreshStatus()
      // A stop (or stop/start pair) may have landed while the probe ran.
      if (token !== lifecycle || !started) return
      if (!status.enabled || !status.configured || status.pending === 0) return
      // A save during the probe already planned the next look.
      if (timer !== undefined) return
      schedule(Math.max(AUTO_STARTUP_DELAY_MS, dreamCheckDelayMs(dueAt(), Date.now())))
    } catch (err) {
      console.warn('Failed to start automatic Knowledge Base maintenance:', err)
    }
  })()
}

export function stopKbAutoMaintenance(): void {
  lifecycle++
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
  // A quitting app must not keep a provider request alive.
  activeRunController?.abort()
  unsubscribeConversations?.()
  unsubscribeConversations = null
  unsubscribeConfig?.()
  unsubscribeConfig = null
  started = false
}

/** Test-only: drop timers, subscriptions and queue state between isolated cases. */
export function resetKbMaintenanceForTests(): void {
  stopKbAutoMaintenance()
  queue = Promise.resolve()
  running = false
  pendingCount = 0
  activeRunController = null
  lastSaveAt = null
  dreamStartedAt = null
}

/* ---- Manual runs (Analyze / Re-Analyze) ---- */

/** Manual passes join the same queue, so an automatic pass cannot interleave. */
export function runKbAnalysisExclusive(
  metas: Array<Pick<ConversationMeta, 'id'>>,
  options: { markFed: boolean }
): Promise<KbRunResult> {
  return runExclusive(() => runKbAnalysis(metas, options))
}

/** Records a manual pass as a learning event so pacing and the UI stay truthful. */
export async function recordManualKbRun({
  conversationsAnalyzed,
  changes
}: KbRunResult): Promise<void> {
  if (conversationsAnalyzed > 0) {
    const now = new Date().toISOString()
    saveKbState({
      ...loadKbState(),
      lastRunAt: now,
      lastLearnedAt: now,
      lastAnalyzed: conversationsAnalyzed,
      lastError: null,
      failedAttempts: 0,
      lastChanges: changes
    })
  }
  await refreshStatus()
}
