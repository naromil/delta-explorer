import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Save = (event: unknown, patch: unknown) => Promise<Record<string, unknown>>

const env = vi.hoisted(() => ({
  userDataDir: '',
  handlers: new Map<string, unknown>(),
  bind: vi.fn<(accelerator: string) => Promise<boolean>>(),
  release: vi.fn(async () => undefined)
}))

vi.mock('electron', () => ({
  app: { getPath: (): string => env.userDataDir },
  ipcMain: {
    handle: (channel: string, handler: unknown) => env.handlers.set(channel, handler),
    on: vi.fn()
  },
  globalShortcut: { register: vi.fn(), unregister: vi.fn(), isRegistered: vi.fn(() => false) },
  nativeTheme: { themeSource: 'system' }
}))
vi.mock('../../src/main/services/global-shortcut', () => ({
  registerGlobalShortcutPortal: env.bind,
  unregisterGlobalShortcutPortal: env.release
}))
vi.mock('../../src/main/lookup/lookup', () => ({ handleHotkeyPressed: vi.fn() }))
vi.mock('../../src/main/services/local-shortcut', () => ({
  configureLocalShortcut: vi.fn(),
  setHotkeyCaptureActive: vi.fn()
}))

let save: (patch: unknown) => Promise<Record<string, unknown>>
const stored = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(env.userDataDir, 'config', 'settings.json'), 'utf-8'))

/** The desktop's answer to the next key, given when the test says so. */
function slowDesktop(): (accepted: boolean) => void {
  let answer: (accepted: boolean) => void = () => undefined
  env.bind.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  return (accepted) => answer(accepted)
}

const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

beforeAll(() => {
  vi.stubEnv('XDG_SESSION_TYPE', 'wayland')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

beforeEach(async () => {
  env.userDataDir = mkdtempSync(join(tmpdir(), 'delta-save-settings-'))
  env.bind.mockReset().mockResolvedValue(true)
  env.release.mockClear()
  vi.resetModules()
  const { registerConfigIpcHandlers } = await import('../../src/main/config')
  registerConfigIpcHandlers()
  const handler = env.handlers.get('save-settings') as Save
  save = (patch) => handler({}, patch)
  return () => rmSync(env.userDataDir, { recursive: true, force: true })
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('save-settings', () => {
  it('keeps what was changed while the desktop was still binding the key', async () => {
    const answer = slowDesktop()
    const turnedOn = save({ lookupEnabled: true })
    await settled()
    expect(await save({ cardTextSize: 'large' })).toMatchObject({ success: true })
    answer(true)
    expect(await turnedOn).toEqual({ success: true, hotkeyMode: 'global' })
    expect(stored()).toMatchObject({ lookupEnabled: true, cardTextSize: 'large' })
  })

  it('asks the desktop only when the key or its switch changes', async () => {
    env.bind.mockResolvedValue(false)
    expect(await save({ lookupEnabled: true })).toEqual({ success: true, hotkeyMode: 'local' })
    await save({ hotkey: 'Ctrl+Shift+D', theme: 'light' })
    await save({ closeToTray: false })
    expect(env.bind).toHaveBeenCalledTimes(1)
    await save({ hotkey: 'Ctrl+Space' })
    expect(env.bind).toHaveBeenCalledTimes(2)
    expect(stored()).toMatchObject({ hotkey: 'Ctrl+Space', theme: 'light', closeToTray: false })
  })

  it('leaves no key bound when the look-up is switched off while its key is being bound', async () => {
    const answer = slowDesktop()
    const on = save({ lookupEnabled: true })
    const off = save({ lookupEnabled: false })
    await settled()
    answer(true)
    await on
    expect(await off).toMatchObject({ success: true, hotkeyMode: 'local' })
    expect(env.release).toHaveBeenCalledTimes(1)
    expect(stored().lookupEnabled).toBe(false)
  })

  it('names the key that still works when the new one is refused', async () => {
    await save({ lookupEnabled: true })
    env.bind.mockRejectedValueOnce(new Error('Invalid accelerator'))
    expect(await save({ hotkey: 'Ctrl+É', theme: 'light' })).toMatchObject({
      success: false,
      error:
        '"Ctrl+É" cannot be used as a shortcut. The previous one (Ctrl+Shift+D) is still active.',
      keptHotkey: 'Ctrl+Shift+D'
    })
    expect(stored()).toMatchObject({ hotkey: 'Ctrl+Shift+D', theme: 'dark' })
  })
})
