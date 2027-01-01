import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ userDataDir: '', version: '1.0.2', updateCheck: true }))

vi.mock('electron', () => ({
  app: { getPath: (): string => env.userDataDir, getVersion: (): string => env.version },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('../../src/main/config', () => ({
  loadAppSettings: () => ({ updateCheck: env.updateCheck })
}))

const HOUR = 60 * 60 * 1000
const START = Date.parse('2027-01-01T12:00:00Z')
const INSTALLERS = ['a.deb', 'a.dmg', 'a.exe']

const fetchMock = vi.fn<typeof fetch>()

function answer(tag: string): void {
  fetchMock.mockImplementation(async () =>
    Response.json({ tag_name: tag, assets: INSTALLERS.map((name) => ({ name })) })
  )
}

/** A fresh module, as after a restart: only the file on disk is left of the last check. */
async function launch(): Promise<() => Promise<string | null>> {
  vi.resetModules()
  return (await import('../../src/main/services/update-check')).availableUpdate
}

beforeEach(() => {
  env.userDataDir = mkdtempSync(join(tmpdir(), 'delta-update-'))
  env.version = '1.0.2'
  env.updateCheck = true
  vi.useFakeTimers({ toFake: ['Date'], now: START })
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  fetchMock.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(env.userDataDir, { recursive: true, force: true })
})

describe('availableUpdate', () => {
  it('names a newer version and says nothing about the one in use', async () => {
    answer('v1.0.3')
    expect(await (await launch())()).toBe('1.0.3')
    env.version = '1.0.3'
    expect(await (await launch())()).toBeNull()
  })

  it('asks GitHub once a day, also across launches, and sends nothing of its own', async () => {
    answer('v1.0.3')
    const first = await launch()
    await Promise.all([first(), first()])
    vi.setSystemTime(START + 23 * HOUR)
    expect(await (await launch())()).toBe('1.0.3')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.github.com/repos/naromil/delta-explorer/releases/latest')
    expect(init?.body).toBeUndefined()
    expect(JSON.stringify(init?.headers)).not.toContain('1.0.2')

    answer('v1.0.4')
    vi.setSystemTime(START + 25 * HOUR)
    expect(await first()).toBe('1.0.4')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('asks nobody while it is switched off', async () => {
    answer('v1.0.3')
    env.updateCheck = false
    expect(await (await launch())()).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps what it knew when offline, and waits an hour before it tries again', async () => {
    answer('v1.0.3')
    const check = await launch()
    await check()
    fetchMock.mockRejectedValue(new Error('offline'))
    vi.setSystemTime(START + 30 * HOUR)
    expect(await check()).toBe('1.0.3')
    expect(await check()).toBe('1.0.3')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    answer('v1.0.4')
    vi.setSystemTime(START + 31.5 * HOUR)
    expect(await check()).toBe('1.0.4')
  })

  it('takes a refusal as no news and leaves no file behind', async () => {
    fetchMock.mockImplementation(async () => new Response('rate limited', { status: 403 }))
    expect(await (await launch())()).toBeNull()
    expect(existsSync(join(env.userDataDir, 'cache', 'latest-release.json'))).toBe(false)
  })

  it('checks again when the clock was set back', async () => {
    answer('v1.0.3')
    const check = await launch()
    await check()
    vi.setSystemTime(START - 48 * HOUR)
    await check()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const kept = JSON.parse(
      readFileSync(join(env.userDataDir, 'cache', 'latest-release.json'), 'utf-8')
    )
    expect(kept).toEqual({ checkedAt: START - 48 * HOUR, version: '1.0.3' })
  })
})
