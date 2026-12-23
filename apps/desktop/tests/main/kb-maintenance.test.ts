import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationMeta, ConversationRecord } from '@delta/core/conversation'
import { emptyKbState, type KbMaintenanceStatus, type KbPersistedState } from '../../src/shared/kb'

const h = vi.hoisted(() => {
  const events: string[] = []
  const windows = [
    {
      isDestroyed: (): boolean => false,
      webContents: {
        isDestroyed: (): boolean => false,
        send: (_channel: string, status: KbMaintenanceStatus): void => {
          events.push(`status:${status.state}`)
        }
      }
    }
  ]
  return {
    events,
    windows,
    loadAppSettings: vi.fn(),
    resolveRole: vi.fn(),
    onAppConfigChanged: vi.fn(),
    listUnfedConversations: vi.fn(),
    onConversationSaved: vi.fn(),
    runKbAnalysis: vi.fn(),
    loadKbState: vi.fn(),
    saveKbState: vi.fn()
  }
})

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: (): unknown[] => h.windows }
}))
vi.mock('../../src/main/config', () => ({
  loadAppSettings: h.loadAppSettings,
  resolveRole: h.resolveRole,
  onAppConfigChanged: h.onAppConfigChanged
}))
vi.mock('../../src/main/conversations', () => ({
  listUnfedConversations: h.listUnfedConversations,
  onConversationSaved: h.onConversationSaved
}))
vi.mock('../../src/main/kb/own-questions', () => ({
  reopenModelQuestions: () => Promise.resolve()
}))
vi.mock('../../src/main/kb/run', () => ({ runKbAnalysis: h.runKbAnalysis }))
vi.mock('../../src/main/kb/store', () => ({
  loadKbState: h.loadKbState,
  saveKbState: h.saveKbState
}))

import {
  resetKbMaintenanceForTests,
  runKbAnalysisExclusive,
  startKbAutoMaintenance,
  stopKbAutoMaintenance
} from '../../src/main/kb/maintenance'
import {
  AUTO_BACKLOG_INTERVAL_MS,
  AUTO_CONFIG_DELAY_MS,
  AUTO_RETRY_BASE_MS,
  AUTO_STARTUP_DELAY_MS,
  DREAM_INTERVAL_MS,
  DREAM_QUIET_MS
} from '@delta/core/dream-schedule'

const DEFAULT_SETTINGS = {
  hotkey: 'Ctrl+Shift+D',
  closeToTray: true,
  lookupContextMode: 'none',
  kbAutoMaintain: true
}

let state: KbPersistedState
let unfed: ConversationMeta[]
let savedListener: ((record: ConversationRecord) => void) | null

function chat(id: string, overrides: Partial<ConversationMeta> = {}): ConversationMeta {
  return {
    id,
    title: `Conversation ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    source: 'chat',
    kbFed: false,
    turnCount: 2,
    ...overrides
  }
}

function record(id: string, overrides: Partial<ConversationRecord> = {}): ConversationRecord {
  return {
    id,
    title: `Conversation ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    source: 'chat',
    state: { turns: [{ id: 1, role: 'user', content: 'Explain entropy.' }] },
    kbFed: false,
    ...overrides
  }
}

/** Let pending promise chains (startup probe, pass selection) settle. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-24T12:00:00.000Z'))
  resetKbMaintenanceForTests()
  h.events.length = 0
  state = emptyKbState()
  unfed = []
  savedListener = null

  h.loadAppSettings.mockReset().mockReturnValue({ ...DEFAULT_SETTINGS })
  h.resolveRole.mockReset().mockReturnValue({ connection: {}, model: 'test-model' })
  h.onAppConfigChanged.mockReset().mockReturnValue(() => undefined)
  h.listUnfedConversations
    .mockReset()
    .mockImplementation(async () => unfed.filter((meta) => !meta.kbFed))
  h.onConversationSaved.mockReset().mockImplementation((listener) => {
    savedListener = listener
    return () => {
      savedListener = null
    }
  })
  h.runKbAnalysis.mockReset().mockImplementation(async (metas: Array<{ id: string }>) => {
    for (const meta of metas) {
      const target = unfed.find((candidate) => candidate.id === meta.id)
      if (target) target.kbFed = true
    }
    return { conversationsAnalyzed: metas.length }
  })
  h.loadKbState.mockReset().mockImplementation(() => ({ ...state }))
  h.saveKbState.mockReset().mockImplementation((next: KbPersistedState) => {
    state = { ...next }
  })
})

afterEach(() => {
  resetKbMaintenanceForTests()
  vi.useRealTimers()
})

const HOUR = 60 * 60_000

describe('the dream (T91)', () => {
  it('dreams shortly after launch when it never has, then not again for a day', async () => {
    unfed = [chat('chat_a')]
    startKbAutoMaintenance()
    await settle()

    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS - 1)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    expect(h.runKbAnalysis.mock.calls[0][0].map((meta) => meta.id)).toEqual(['chat_a'])
    expect(h.runKbAnalysis.mock.calls[0][1]).toMatchObject({ markFed: true, maxPasses: 6 })
    expect(state.lastDreamAt).toBe(new Date().toISOString())
    expect(state.lastLearnedAt).toBe(new Date().toISOString())
    expect(state.lastAnalyzed).toBe(1)

    // A conversation the same day waits for tomorrow's dream.
    unfed = [chat('chat_b')]
    savedListener?.(record('chat_b'))
    await vi.advanceTimersByTimeAsync(DREAM_INTERVAL_MS - 2 * HOUR)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(2)
  })

  it('waits a day after the last dream, looking again every hour', async () => {
    state = { ...emptyKbState(), lastDreamAt: new Date(Date.now() - 2 * HOUR).toISOString() }
    unfed = [chat('chat_a')]
    startKbAutoMaintenance()
    await settle()

    await vi.advanceTimersByTimeAsync(DREAM_INTERVAL_MS - 2 * HOUR - 1)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
  })

  it('never runs mid-session: it waits until the conversations were left alone', async () => {
    unfed = [chat('chat_a')]
    startKbAutoMaintenance()
    await settle()

    savedListener?.(record('chat_a'))
    await vi.advanceTimersByTimeAsync(DREAM_QUIET_MS - 60_000)
    savedListener?.(record('chat_a'))
    await vi.advanceTimersByTimeAsync(DREAM_QUIET_MS - 1)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
  })

  it('drains a long queue on a short timer, and finishes the dream only once it is empty', async () => {
    unfed = ['a', 'b', 'c'].map((id) => chat(id))
    h.runKbAnalysis.mockImplementation(async (metas: Array<{ id: string }>) => {
      const first = unfed.find((candidate) => candidate.id === metas[0].id)
      if (first) first.kbFed = true
      return { conversationsAnalyzed: 1, changes: [] }
    })
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    expect(state.lastDreamAt).toBeNull()

    await vi.advanceTimersByTimeAsync(AUTO_BACKLOG_INTERVAL_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(2)
    expect(h.runKbAnalysis.mock.calls[1][0].map((meta) => meta.id)).toEqual(['b', 'c'])
    await vi.advanceTimersByTimeAsync(AUTO_BACKLOG_INTERVAL_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(3)
    expect(state.lastDreamAt).toBe(new Date().toISOString())
  })

  it('leaves what the user writes while it runs to the next dream', async () => {
    unfed = [chat('chat_a')]
    h.runKbAnalysis.mockImplementation(async () => {
      // The user came back meanwhile and asked something new in another conversation.
      vi.setSystemTime(Date.now() + 60_000)
      const now = new Date().toISOString()
      unfed = [chat('chat_b', { updatedAt: now })]
      savedListener?.(record('chat_b', { updatedAt: now }))
      return { conversationsAnalyzed: 1, changes: [] }
    })
    vi.setSystemTime('2026-10-24T12:00:00.000Z')
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS + 5000)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    expect(state.lastDreamAt).not.toBeNull()

    await vi.advanceTimersByTimeAsync(DREAM_INTERVAL_MS / 2)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(DREAM_INTERVAL_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(2)
    expect(h.runKbAnalysis.mock.calls[1][0].map((meta) => meta.id)).toEqual(['chat_b'])
  })

  it('goes on with a long queue only once the user has left the conversations alone', async () => {
    unfed = [chat('chat_a'), chat('chat_b')]
    h.runKbAnalysis.mockImplementation(async (metas: Array<{ id: string }>) => {
      unfed = unfed.filter((meta) => meta.id !== metas[0].id)
      savedListener?.(record('chat_c'))
      return { conversationsAnalyzed: 1, changes: [] }
    })
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS)
    await vi.advanceTimersByTimeAsync(DREAM_QUIET_MS - 1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(2)
  })

  it('ends when nothing left can be read, rather than looking again for good', async () => {
    unfed = [chat('chat_broken')]
    h.runKbAnalysis.mockResolvedValue({ conversationsAnalyzed: 0, changes: [] })
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS + 10 * AUTO_BACKLOG_INTERVAL_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    expect(state.lastDreamAt).not.toBeNull()
  })

  it('does not start a pass twice when two timers fire mid-scan', async () => {
    startKbAutoMaintenance()
    await settle()
    unfed = [chat('chat_a')]
    const scan = Promise.withResolvers<ConversationMeta[]>()
    h.listUnfedConversations.mockImplementationOnce(() => scan.promise)

    savedListener?.(record('chat_a'))
    await vi.advanceTimersByTimeAsync(DREAM_QUIET_MS)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()

    // A config change fires its timer while the first run is still scanning the queue.
    vi.clearAllTimers()
    await vi.advanceTimersByTimeAsync(AUTO_CONFIG_DELAY_MS)
    scan.resolve(unfed)
    await settle()

    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
  })

  it('keeps a learning event recorded while a failing pass was queued', async () => {
    unfed = [chat('chat_a')]
    h.runKbAnalysis.mockImplementationOnce(async () => {
      // A manual pass finished between selection and this provider failure.
      state = {
        ...emptyKbState(),
        lastRunAt: '2026-10-23T00:00:00.000Z',
        lastLearnedAt: '2026-10-22T00:00:00.000Z',
        lastAnalyzed: 7,
        failedAttempts: 2
      }
      throw new Error('API error 503')
    })
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS)

    expect(state.lastError).toBe('API error 503')
    expect(state.failedAttempts).toBe(3)
    expect(state.lastLearnedAt).toBe('2026-10-22T00:00:00.000Z')
    expect(state.lastAnalyzed).toBe(7)
  })

  it('records a failure and retries with exponential backoff, still as the same dream', async () => {
    state = {
      ...emptyKbState(),
      lastLearnedAt: '2026-10-20T00:00:00.000Z',
      lastDreamAt: new Date(Date.now() - 2 * DREAM_INTERVAL_MS).toISOString()
    }
    unfed = [chat('chat_a')]
    h.runKbAnalysis.mockRejectedValueOnce(new Error('API error 500'))
    startKbAutoMaintenance()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS)

    expect(state.lastError).toBe('API error 500')
    expect(state.failedAttempts).toBe(1)
    expect(state.lastLearnedAt).toBe('2026-10-20T00:00:00.000Z')

    await vi.advanceTimersByTimeAsync(AUTO_RETRY_BASE_MS - 1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(2)
    expect(state.lastError).toBeNull()
    expect(state.failedAttempts).toBe(0)
  })

  it('does not schedule work when the startup probe finishes after shutdown', async () => {
    unfed = [chat('chat_a')]
    const scan = Promise.withResolvers<ConversationMeta[]>()
    h.listUnfedConversations.mockImplementationOnce(() => scan.promise)

    startKbAutoMaintenance()
    stopKbAutoMaintenance()
    scan.resolve(unfed)
    await settle()

    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
  })

  it('ignores a startup probe left over from a previous start', async () => {
    const staleScan = Promise.withResolvers<ConversationMeta[]>()
    h.listUnfedConversations.mockImplementationOnce(() => staleScan.promise)

    startKbAutoMaintenance()
    stopKbAutoMaintenance()

    h.listUnfedConversations.mockResolvedValueOnce([])
    startKbAutoMaintenance()
    await settle()

    staleScan.resolve([chat('chat_a')])
    await settle()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing when automatic learning is disabled', async () => {
    h.loadAppSettings.mockReturnValue({ ...DEFAULT_SETTINGS, kbAutoMaintain: false })
    unfed = [chat('chat_a')]

    startKbAutoMaintenance()
    await settle()
    expect(vi.getTimerCount()).toBe(0)

    savedListener?.(record('chat_a'))
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
  })

  it('does nothing when the maintenance role is unassigned', async () => {
    h.resolveRole.mockReturnValue(null)
    unfed = [chat('chat_a')]

    startKbAutoMaintenance()
    await settle()
    expect(vi.getTimerCount()).toBe(0)

    savedListener?.(record('chat_a'))
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.runKbAnalysis).not.toHaveBeenCalled()
  })

  it('re-checks the setting when an already-scheduled timer fires', async () => {
    unfed = [chat('chat_a')]
    startKbAutoMaintenance()
    await settle()

    h.loadAppSettings.mockReturnValue({ ...DEFAULT_SETTINGS, kbAutoMaintain: false })
    await vi.advanceTimersByTimeAsync(AUTO_STARTUP_DELAY_MS)

    expect(h.runKbAnalysis).not.toHaveBeenCalled()
  })

  it('runs a due dream soon after the model is assigned', async () => {
    let configListener: (() => void) | undefined
    h.onAppConfigChanged.mockImplementation((listener: () => void) => {
      configListener = listener
      return () => undefined
    })
    startKbAutoMaintenance()
    await settle()
    vi.clearAllTimers()

    unfed = [chat('chat_a')]
    configListener?.()
    await settle()
    await vi.advanceTimersByTimeAsync(AUTO_CONFIG_DELAY_MS)
    expect(h.runKbAnalysis).toHaveBeenCalledTimes(1)
  })

  it('keeps the shared queue alive after a rejected task', async () => {
    h.runKbAnalysis.mockRejectedValueOnce(new Error('provider exploded'))
    await expect(runKbAnalysisExclusive([{ id: 'chat_a' }], { markFed: true })).rejects.toThrow(
      'provider exploded'
    )

    h.runKbAnalysis.mockResolvedValueOnce({ conversationsAnalyzed: 1 })
    await expect(runKbAnalysisExclusive([{ id: 'chat_b' }], { markFed: true })).resolves.toEqual({
      conversationsAnalyzed: 1
    })
  })

  it('ignores saves that carry no learning signal', async () => {
    startKbAutoMaintenance()
    await settle()

    savedListener?.(record('chat_a', { kbFed: true }))
    savedListener?.(record('lookup_a', { source: 'lookup', kbFed: true }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('looks again when a look-up is saved', async () => {
    startKbAutoMaintenance()
    await settle()

    savedListener?.(record('lookup_a', { source: 'lookup' }))
    expect(vi.getTimerCount()).toBe(1)
  })
})
