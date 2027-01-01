import { describe, expect, it, vi } from 'vitest'
import { nativeTheme } from 'electron'
import {
  applyAppSettings,
  mergeAppSettings,
  normalizeAppSettings,
  roleIn
} from '../../src/main/config'
import type { ModelConfig } from '../../src/main/config'
import { DEFAULT_BOARD_PREFERENCES } from '@delta/core/board-preferences'

// config.ts pulls in Electron, the portal and the lookup orchestrator. Everything
// under test (settings normalization) is pure, so replace the heavy edges.
vi.mock('electron', () => ({
  app: { getPath: (): string => '/tmp/delta-explorer-test' },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
    unregisterAll: vi.fn()
  },
  screen: { getDisplayNearestPoint: vi.fn(), getCursorScreenPoint: vi.fn() },
  clipboard: { readText: vi.fn(() => ''), readImage: vi.fn() },
  desktopCapturer: { getSources: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn() },
  nativeTheme: { themeSource: 'system' }
}))

vi.mock('../../src/main/services/global-shortcut', () => ({
  registerGlobalShortcutPortal: vi.fn(),
  unregisterGlobalShortcutPortal: vi.fn()
}))

vi.mock('../../src/main/lookup/lookup', () => ({
  handleHotkeyPressed: vi.fn()
}))

vi.mock('../../src/main/services/local-shortcut', () => ({
  configureLocalShortcut: vi.fn(),
  setHotkeyCaptureActive: vi.fn()
}))

const DEFAULTS = {
  chatEnabled: false,
  lookupEnabled: false,
  hotkey: 'Ctrl+Shift+D',
  closeToTray: true,
  lookupContextMode: 'none',
  kbAutoMaintain: true,
  guidanceMarks: true,
  beliefNotes: false,
  updateCheck: true,
  theme: 'dark',
  ...DEFAULT_BOARD_PREFERENCES
}

describe('normalizeAppSettings', () => {
  it('drops the old app-wide materials folder: drops belong to a conversation now (T77)', () => {
    expect(normalizeAppSettings({ materialsDir: '/home/me/notes' })).toEqual(DEFAULTS)
  })

  it('falls back to defaults for a non-object payload', () => {
    expect(normalizeAppSettings(null)).toEqual(DEFAULTS)
    expect(normalizeAppSettings('nope')).toEqual(DEFAULTS)
    expect(normalizeAppSettings([])).toEqual(DEFAULTS)
  })

  it('keeps a valid lookup context mode and rejects unknown ones', () => {
    expect(normalizeAppSettings({ lookupContextMode: 'none' }).lookupContextMode).toBe('none')
    expect(normalizeAppSettings({ lookupContextMode: 'fullscreen-ocr' }).lookupContextMode).toBe(
      'fullscreen-ocr'
    )
    expect(normalizeAppSettings({ lookupContextMode: 'clipboard' }).lookupContextMode).toBe(
      'clipboard'
    )
    expect(normalizeAppSettings({ lookupContextMode: 'telepathy' }).lookupContextMode).toBe('none')
    expect(normalizeAppSettings({ lookupContextMode: null }).lookupContextMode).toBe('none')
  })

  it('defaults look-up context capture to none', () => {
    expect(normalizeAppSettings({}).lookupContextMode).toBe('none')
  })

  it('trims a hotkey and replaces blank or non-string values with the default', () => {
    expect(normalizeAppSettings({ hotkey: '  Ctrl+Space  ' }).hotkey).toBe('Ctrl+Space')
    expect(normalizeAppSettings({ hotkey: '   ' }).hotkey).toBe(DEFAULTS.hotkey)
    expect(normalizeAppSettings({ hotkey: 42 }).hotkey).toBe(DEFAULTS.hotkey)
  })

  it('only accepts a boolean closeToTray, preserving an explicit false', () => {
    expect(normalizeAppSettings({ closeToTray: false }).closeToTray).toBe(false)
    expect(normalizeAppSettings({ closeToTray: 'false' }).closeToTray).toBe(true)
    expect(normalizeAppSettings({ closeToTray: null }).closeToTray).toBe(true)
  })

  it('defaults automatic KB maintenance on, and preserves an explicit opt-out', () => {
    expect(normalizeAppSettings({}).kbAutoMaintain).toBe(true)
    expect(normalizeAppSettings({ kbAutoMaintain: false }).kbAutoMaintain).toBe(false)
    expect(normalizeAppSettings({ kbAutoMaintain: 'false' }).kbAutoMaintain).toBe(true)
    expect(normalizeAppSettings({ kbAutoMaintain: null }).kbAutoMaintain).toBe(true)
  })

  it('defaults guidance marks on, and preserves an explicit opt-out', () => {
    expect(normalizeAppSettings({}).guidanceMarks).toBe(true)
    expect(normalizeAppSettings({ guidanceMarks: false }).guidanceMarks).toBe(false)
    expect(normalizeAppSettings({ guidanceMarks: 'no' }).guidanceMarks).toBe(true)
  })

  it('defaults chat and look-up off, so the canvas is where people start', () => {
    expect(normalizeAppSettings({}).chatEnabled).toBe(false)
    expect(normalizeAppSettings({}).lookupEnabled).toBe(false)
    expect(normalizeAppSettings({ chatEnabled: true, lookupEnabled: true })).toMatchObject({
      chatEnabled: true,
      lookupEnabled: true
    })
    expect(normalizeAppSettings({ chatEnabled: 'yes' }).chatEnabled).toBe(false)
  })

  it('defaults belief notes off, an experiment the user switches on (#129)', () => {
    expect(normalizeAppSettings({}).beliefNotes).toBe(false)
    expect(normalizeAppSettings({ beliefNotes: true }).beliefNotes).toBe(true)
    expect(normalizeAppSettings({ beliefNotes: 'yes' }).beliefNotes).toBe(false)
  })

  it("keeps the boards' preferences it can honour and defaults the rest (#183)", () => {
    expect(
      normalizeAppSettings({
        markDensity: 'fewer',
        defaultLength: 'brief',
        expansionWidth: 560,
        transformDefault: '  give an example  ',
        cardTextSize: 'large',
        motion: 'calm'
      })
    ).toMatchObject({
      markDensity: 'fewer',
      defaultLength: 'brief',
      expansionWidth: 560,
      transformDefault: 'give an example',
      cardTextSize: 'large',
      motion: 'calm'
    })
    expect(
      normalizeAppSettings({
        markDensity: 'lots',
        defaultLength: 'huge',
        expansionWidth: 333,
        transformDefault: 7,
        cardTextSize: 'xl',
        motion: 'fast'
      })
    ).toMatchObject(DEFAULT_BOARD_PREFERENCES)
    expect(
      normalizeAppSettings({ transformDefault: 'x'.repeat(500) }).transformDefault
    ).toHaveLength(300)
  })
})

describe('mergeAppSettings', () => {
  const current = {
    chatEnabled: true,
    lookupEnabled: true,
    hotkey: 'Ctrl+Space',
    closeToTray: false,
    lookupContextMode: 'clipboard' as const,
    kbAutoMaintain: false,
    guidanceMarks: false,
    beliefNotes: true,
    updateCheck: false,
    theme: 'dark',
    ...DEFAULT_BOARD_PREFERENCES,
    markDensity: 'more' as const,
    expansionWidth: 400
  }

  it('changes only the fields in the patch', () => {
    expect(mergeAppSettings(current, { lookupContextMode: 'fullscreen-ocr' })).toEqual({
      ...current,
      lookupContextMode: 'fullscreen-ocr'
    })
  })

  it('keeps the stored settings for an empty or non-object patch', () => {
    expect(mergeAppSettings(current, {})).toEqual(current)
    expect(mergeAppSettings(current, null)).toEqual(current)
    expect(mergeAppSettings(current, ['x'])).toEqual(current)
  })

  it('still normalizes invalid patched values', () => {
    expect(mergeAppSettings(current, { lookupContextMode: 'telepathy' }).lookupContextMode).toBe(
      'none'
    )
  })
})

describe('theme setting', () => {
  it('defaults to dark, so existing installs keep their look', () => {
    expect(normalizeAppSettings({}).theme).toBe('dark')
  })

  it.each(['system', 'light', 'dark'])('accepts %s', (theme) => {
    expect(normalizeAppSettings({ theme }).theme).toBe(theme)
  })

  it('rejects a hand-edited value', () => {
    expect(normalizeAppSettings({ theme: 'neon' }).theme).toBe('dark')
  })

  it('keeps the theme when another field is patched', () => {
    const current = normalizeAppSettings({ theme: 'light' })
    expect(mergeAppSettings(current, { closeToTray: false }).theme).toBe('light')
  })

  it('applies the theme to every window through nativeTheme', () => {
    applyAppSettings(normalizeAppSettings({ theme: 'light' }))
    expect(nativeTheme.themeSource).toBe('light')
  })
})

describe('roleIn', () => {
  const config = (providerType: string, model: string): ModelConfig =>
    ({
      connections: { c: { id: 'c', providerType, label: 'C' } },
      roles: { chat: { connectionId: 'c', model } }
    }) as unknown as ModelConfig

  it('gives the connection and model a role is assigned to', () => {
    expect(roleIn(config('lmstudio', 'qwen'), 'chat')).toMatchObject({ model: 'qwen' })
  })

  it('has none while no model is named, except for the CLI, which has its own default', () => {
    expect(roleIn(config('lmstudio', ''), 'chat')).toBeNull()
    expect(roleIn(config('openai-compatible', ' '), 'chat')).toBeNull()
    expect(roleIn(config('claude-code', ''), 'chat')).toMatchObject({ model: '' })
  })
})
