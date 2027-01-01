import { readFileSync } from 'fs'
import { join } from 'path'
import { app, ipcMain } from 'electron'
import { isNewerVersion, offeredVersion } from '../../shared/app-update'
import { loadAppSettings } from '../config'
import { writeFileAtomicSync } from './atomic-file'

const LATEST_RELEASE_URL = 'https://api.github.com/repos/naromil/delta-explorer/releases/latest'
const FETCH_TIMEOUT_MS = 10_000
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const RETRY_AFTER_MS = 60 * 60 * 1000

interface LastCheck {
  checkedAt: number
  /** The newest version there was for this system, newer than this app or not. */
  version: string | null
}

let failedAt: number | null = null
let inFlight: Promise<string | null> | null = null

/* ---- The last answer, kept across launches ---- */

function lastCheckPath(): string {
  return join(app.getPath('userData'), 'cache', 'latest-release.json')
}

function readLastCheck(): LastCheck | null {
  try {
    const parsed = JSON.parse(readFileSync(lastCheckPath(), 'utf-8')) as Partial<LastCheck> | null
    if (!parsed || typeof parsed.checkedAt !== 'number') return null
    return {
      checkedAt: parsed.checkedAt,
      version: typeof parsed.version === 'string' ? parsed.version : null
    }
  } catch {
    return null
  }
}

function keepLastCheck(check: LastCheck): void {
  try {
    writeFileAtomicSync(lastCheckPath(), JSON.stringify(check))
  } catch (err) {
    console.warn('Failed to keep the last update check:', err)
  }
}

/* ---- Asking GitHub ---- */

async function fetchOfferedVersion(): Promise<string | null> {
  const res = await fetch(LATEST_RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'delta-explorer' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`)
  return offeredVersion(await res.json(), process.platform)
}

/** Within `span` before `now`; a time in the future (a clock set back) is not. */
function isWithin(time: number, span: number, now: number): boolean {
  return time <= now && now - time < span
}

async function newestVersion(): Promise<string | null> {
  const last = readLastCheck()
  const now = Date.now()
  if (last && isWithin(last.checkedAt, MAX_AGE_MS, now)) return last.version
  if (failedAt !== null && isWithin(failedAt, RETRY_AFTER_MS, now)) return last?.version ?? null
  try {
    const version = await fetchOfferedVersion()
    failedAt = null
    keepLastCheck({ checkedAt: now, version })
    return version
  } catch (err) {
    // Offline is no news: what the last check found still holds.
    console.warn('Update check failed:', err instanceof Error ? err.message : err)
    failedAt = now
    return last?.version ?? null
  }
}

/**
 * The version newer than this app, or `null`. GitHub is asked at most once a day, and never while
 * the check is switched off. It only tells: nothing is downloaded or installed.
 */
export async function availableUpdate(): Promise<string | null> {
  if (!loadAppSettings().updateCheck) return null
  inFlight ??= newestVersion().finally(() => {
    inFlight = null
  })
  const version = await inFlight
  return version !== null && isNewerVersion(version, app.getVersion()) ? version : null
}

/* ---- IPC ---- */

export function registerUpdateCheckIpcHandlers(): void {
  ipcMain.handle('available-update', () => availableUpdate())
}
