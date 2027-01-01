import { isAbsolute, join } from 'path'
import { readFileSync, existsSync, mkdirSync } from 'fs'
import { app, ipcMain, globalShortcut, nativeTheme } from 'electron'
import { materialsGrants } from './materials/grants'
import { copyableText } from './materials/store'
import type { MaterialsDropResult } from '../shared/materials'
import {
  registerGlobalShortcutPortal,
  unregisterGlobalShortcutPortal
} from './services/global-shortcut'
import { configureLocalShortcut, setHotkeyCaptureActive } from './services/local-shortcut'
import { handleHotkeyPressed } from './lookup/lookup'
import { writeFileAtomicSync } from './services/atomic-file'
import { isSealedSecret, openSecret, sealSecret } from './services/secret-store'
import {
  type RoleId,
  type ModelConfig,
  type Connection,
  type LookupContextMode,
  type ThemeMode,
  type WebSearchConfig,
  DEFAULT_WEB_SEARCH,
  createDefaultModelConfig,
  hasNoConnections
} from './models/registries'
import { migrateModelConfig } from './models/config-schema'
import {
  DEFAULT_BOARD_PREFERENCES,
  normalizeBoardPreferences,
  type BoardPreferences
} from '@delta/core/board-preferences'
import {
  discoverConnectionModels,
  testConnection,
  type ConnectionTestResult,
  type DiscoveredModels
} from './services/model-discovery'

/* ---- Errors ---- */

export class RoleUnassignedError extends Error {
  constructor(roleId: RoleId) {
    const label: Record<RoleId, string> = {
      chat: 'Assistant',
      'kb-maintenance': 'Memory Maintenance'
    }
    super(
      `No model assigned to the ${label[roleId] ?? roleId} role. Open Settings → Models to configure it.`
    )
    this.name = 'RoleUnassignedError'
  }
}

/* Re-export shared model-config types for main-process callers (provider.ts, handlers.ts). */
export type { Connection, RoleAssignment, ModelConfig } from './models/registries'

/** The stored settings: the General tab's switches plus the boards' preferences (#183). */
interface AppSettings extends BoardPreferences {
  /** The Chat view (off by default: the canvas is where people start). */
  chatEnabled: boolean
  /** The look-up popup and its global hotkey (off by default; nothing is bound while off). */
  lookupEnabled: boolean
  hotkey: string
  closeToTray: boolean
  lookupContextMode: LookupContextMode
  /** Learn the user's preferences in the background; see `kb/maintenance.ts`. */
  kbAutoMaintain: boolean
  /** Mark a few passages of each answer worth exploring; see `guidance.ts`. */
  guidanceMarks: boolean
  /**
   * Belief notes (experiment, #129): the curator records what the user said they believe, and
   * Delta marks push against it. Off: none are written or read.
   */
  beliefNotes: boolean
  /** Ask GitHub about once a day for a newer version; see `services/update-check.ts`. */
  updateCheck: boolean
  theme: ThemeMode
}

/* ---- Wayland detection ----
 * On a native Wayland session (KDE Plasma, GNOME) Electron's `globalShortcut`
 * cannot bind keys via X11/XTest, so we route through the XDG Desktop Portal
 * GlobalShortcuts backend instead (see globalShortcutPortal.ts).
 */
export function isWaylandSession(): boolean {
  return (
    process.env['XDG_SESSION_TYPE'] === 'wayland' ||
    !!process.env['WAYLAND_DISPLAY'] ||
    process.env['ELECTRON_OZONE_PLATFORM_HINT'] === 'wayland'
  )
}

export function isKdeWaylandSession(): boolean {
  const isKde = !!(process.env['XDG_CURRENT_DESKTOP'] ?? '').match(/\bkde\b/i)
  return isKde && isWaylandSession()
}

/* ---- Global shortcut management ---- */

export const DEFAULT_HOTKEY = 'Ctrl+Shift+D'

/** How the look-up key is currently reachable. */
export interface HotkeyStatus {
  accelerator: string
  /** `global` = bound system-wide; `local` = in-app fallback only. */
  mode: 'global' | 'local'
}

export let currentHotkey = DEFAULT_HOTKEY
let globalHotkeyRegistered = false

/**
 * Binds `accelerator` system-wide. When the desktop refuses the binding (a
 * terminal-launched dev run has no app id for the Wayland portal) the same key
 * is armed as an in-app shortcut instead — see `services/local-shortcut.ts`.
 */
export async function registerHotkey(accelerator: string, onPressed: () => void): Promise<boolean> {
  const previousHotkey = currentHotkey
  const wasRegistered = globalHotkeyRegistered
  const wayland = isWaylandSession()

  // Re-registering the already-active shortcut would either churn the portal or
  // (if the desktop reports failure) arm the in-app fallback on top of a live
  // global binding, firing twice.
  if (wasRegistered && previousHotkey === accelerator) {
    configureLocalShortcut(accelerator, false)
    return true
  }

  let registered: boolean

  try {
    // On Wayland, route through the XDG GlobalShortcuts portal.
    if (wayland) {
      registered = await registerGlobalShortcutPortal(accelerator, () => {
        console.log(`Hotkey ${accelerator} pressed`)
        onPressed()
      })
    } else {
      // Bind the new accelerator before dropping the old one, so a refused or
      // invalid combination cannot leave the app without a working hotkey.
      registered = globalShortcut.register(accelerator, () => {
        console.log(`Hotkey ${accelerator} pressed`)
        onPressed()
      })
      if (
        registered &&
        previousHotkey !== accelerator &&
        globalShortcut.isRegistered(previousHotkey)
      ) {
        globalShortcut.unregister(previousHotkey)
      }
    }
  } catch (err) {
    // Restore the previous binding state and let the caller report the failure.
    currentHotkey = previousHotkey
    globalHotkeyRegistered = wasRegistered
    configureLocalShortcut(previousHotkey, !wasRegistered && previousHotkey !== '')
    throw err
  }

  if (registered) {
    currentHotkey = accelerator
    globalHotkeyRegistered = true
    configureLocalShortcut(accelerator, false)
    return true
  }

  // The desktop refused the new key. On X11 / macOS / Windows the old binding
  // is still live: keep it rather than silently switching to a local-only mode.
  if (
    !wayland &&
    wasRegistered &&
    previousHotkey !== accelerator &&
    globalShortcut.isRegistered(previousHotkey)
  ) {
    currentHotkey = previousHotkey
    globalHotkeyRegistered = true
    configureLocalShortcut(previousHotkey, false)
    return false
  }

  currentHotkey = accelerator
  globalHotkeyRegistered = false
  // Armed only as a fallback: a working global key must never fire twice.
  configureLocalShortcut(accelerator, true)
  console.warn(
    `Global shortcut ${accelerator} unavailable — using the in-app shortcut, ` +
      'which fires while a Delta Explorer window is focused.'
  )
  return false
}

/** Lets go of the look-up key everywhere, so a switched-off look-up holds no system shortcut. */
export async function releaseHotkey(): Promise<void> {
  configureLocalShortcut(currentHotkey, false)
  if (!globalHotkeyRegistered) return
  globalHotkeyRegistered = false
  if (isWaylandSession()) {
    await unregisterGlobalShortcutPortal().catch((err) => {
      console.warn('Failed to release the look-up shortcut:', err)
    })
  } else if (globalShortcut.isRegistered(currentHotkey)) {
    globalShortcut.unregister(currentHotkey)
  }
}

export function getHotkeyStatus(): HotkeyStatus {
  return {
    accelerator: currentHotkey,
    mode: globalHotkeyRegistered ? 'global' : 'local'
  }
}

export let currentCloseToTray = true
export let currentLookupEnabled = false
export let currentLookupContextMode: LookupContextMode = 'none'

/* ---- App general settings management -- */

const DEFAULT_SETTINGS: AppSettings = {
  chatEnabled: false,
  lookupEnabled: false,
  hotkey: DEFAULT_HOTKEY,
  closeToTray: true,
  lookupContextMode: 'none',
  kbAutoMaintain: true,
  guidanceMarks: true,
  beliefNotes: false,
  updateCheck: true,
  theme: 'dark',
  ...DEFAULT_BOARD_PREFERENCES
}

/** Accept only the shapes the app can honour; a hand-edited file must not poison them. */
export function normalizeAppSettings(raw: unknown): AppSettings {
  const record =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : ({} as const)
  const hotkey =
    typeof record.hotkey === 'string' && record.hotkey.trim() !== ''
      ? record.hotkey.trim()
      : DEFAULT_SETTINGS.hotkey
  return {
    chatEnabled:
      typeof record.chatEnabled === 'boolean' ? record.chatEnabled : DEFAULT_SETTINGS.chatEnabled,
    lookupEnabled:
      typeof record.lookupEnabled === 'boolean'
        ? record.lookupEnabled
        : DEFAULT_SETTINGS.lookupEnabled,
    hotkey,
    closeToTray:
      typeof record.closeToTray === 'boolean' ? record.closeToTray : DEFAULT_SETTINGS.closeToTray,
    lookupContextMode:
      record.lookupContextMode === 'none' ||
      record.lookupContextMode === 'clipboard' ||
      record.lookupContextMode === 'fullscreen-ocr'
        ? record.lookupContextMode
        : DEFAULT_SETTINGS.lookupContextMode,
    kbAutoMaintain:
      typeof record.kbAutoMaintain === 'boolean'
        ? record.kbAutoMaintain
        : DEFAULT_SETTINGS.kbAutoMaintain,
    guidanceMarks:
      typeof record.guidanceMarks === 'boolean'
        ? record.guidanceMarks
        : DEFAULT_SETTINGS.guidanceMarks,
    beliefNotes:
      typeof record.beliefNotes === 'boolean' ? record.beliefNotes : DEFAULT_SETTINGS.beliefNotes,
    updateCheck:
      typeof record.updateCheck === 'boolean' ? record.updateCheck : DEFAULT_SETTINGS.updateCheck,
    theme:
      record.theme === 'system' || record.theme === 'light' || record.theme === 'dark'
        ? record.theme
        : DEFAULT_SETTINGS.theme,
    ...normalizeBoardPreferences(record)
  }
}

/**
 * Applies a partial update over the stored settings, so a caller that only
 * knows one field (the Look-Up Guide) cannot reset the others.
 */
export function mergeAppSettings(current: AppSettings, patch: unknown): AppSettings {
  const fields = typeof patch === 'object' && patch !== null && !Array.isArray(patch) ? patch : {}
  return normalizeAppSettings({ ...current, ...fields })
}

export function loadAppSettings(): AppSettings {
  const settingsPath = join(app.getPath('userData'), 'config', 'settings.json')
  try {
    if (!existsSync(settingsPath)) return { ...DEFAULT_SETTINGS }
    return normalizeAppSettings(JSON.parse(readFileSync(settingsPath, 'utf-8')))
  } catch (err) {
    console.warn(`Failed to load app settings from ${settingsPath}:`, err)
    return { ...DEFAULT_SETTINGS }
  }
}

export function applyAppSettings(settings: AppSettings): void {
  currentCloseToTray = settings.closeToTray
  currentLookupEnabled = settings.lookupEnabled
  currentLookupContextMode = settings.lookupContextMode
  // Every window follows through `prefers-color-scheme`, so an open popup restyles
  // live and a new one paints correctly from its first frame, with no extra IPC.
  nativeTheme.themeSource = settings.theme
}

function ensureConfigDir(): string {
  const configDir = join(app.getPath('userData'), 'config')
  if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true })
  return configDir
}

export function saveAppSettings(settings: AppSettings): boolean {
  try {
    const configDir = ensureConfigDir()
    writeFileAtomicSync(
      join(configDir, 'settings.json'),
      JSON.stringify(normalizeAppSettings(settings), null, 2)
    )
    return true
  } catch {
    return false
  }
}

/* ---- App model config ---- */

function modelConfigPath(): string {
  return join(app.getPath('userData'), 'config', 'providers.json')
}

function mapConnections(
  config: ModelConfig,
  map: (connection: Connection) => Connection
): ModelConfig {
  const connections: Record<string, Connection> = {}
  for (const [id, connection] of Object.entries(config.connections)) {
    connections[id] = map(connection)
  }
  return { ...config, connections }
}

export function saveModelConfig(config: ModelConfig): { ok: boolean; error?: string } {
  const { config: normalized, ok, notes } = migrateModelConfig(config)
  if (!ok) {
    return { ok: false, error: notes.join('; ') || 'invalid model config' }
  }
  const sealed = mapConnections(normalized, (connection) =>
    connection.apiKey ? { ...connection, apiKey: sealSecret(connection.apiKey) } : connection
  )
  if (sealed.webSearch?.apiKey) {
    sealed.webSearch = { ...sealed.webSearch, apiKey: sealSecret(sealed.webSearch.apiKey) }
  }
  try {
    const configDir = ensureConfigDir()
    writeFileAtomicSync(join(configDir, 'providers.json'), JSON.stringify(sealed, null, 2))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Loads `providers.json`, migrating older schema versions and repairing dangling
 * role references, and decrypts the API keys. A repaired file (or one still
 * holding plaintext keys) is written back immediately so the fix sticks.
 */
export function loadModelConfig(): ModelConfig {
  const configPath = modelConfigPath()
  try {
    if (!existsSync(configPath)) return createDefaultModelConfig()
    const parsed = JSON.parse(readFileSync(configPath, 'utf-8')) as unknown
    const { config, changed, notes } = migrateModelConfig(parsed)
    if (notes.length > 0) console.log(`Model config: ${notes.join('; ')}`)

    let hasPlaintextKey = false
    let hasUnreadableKey = false
    const openKey = <T extends { apiKey?: string }>(holder: T): T => {
      if (!holder.apiKey) return holder
      if (!isSealedSecret(holder.apiKey)) hasPlaintextKey = true
      const apiKey = openSecret(holder.apiKey)
      if (apiKey !== null) return { ...holder, apiKey }
      hasUnreadableKey = true
      const rest = { ...holder }
      delete rest.apiKey
      return rest
    }
    const opened = mapConnections(config, openKey)
    if (opened.webSearch) opened.webSearch = openKey(opened.webSearch)

    if (hasUnreadableKey) {
      // The keychain may simply be locked; never write back, or the key is lost.
      console.warn('Model config: an API key could not be decrypted; re-enter it in Settings.')
    } else if (changed || hasPlaintextKey) {
      saveModelConfig(opened)
    }
    return opened
  } catch (err) {
    console.warn(`Failed to load model config from ${configPath}:`, err)
    return createDefaultModelConfig()
  }
}

/** What the renderer may see: whether a key is stored, never the key itself. */
export function redactModelConfig(config: ModelConfig): ModelConfig {
  const redacted = mapConnections(config, ({ apiKey, ...connection }) => ({
    ...connection,
    hasApiKey: !!apiKey
  }))
  if (config.webSearch) {
    const { apiKey, ...webSearch } = config.webSearch
    redacted.webSearch = { ...webSearch, hasApiKey: !!apiKey }
  }
  return redacted
}

/** The search service's stored key, kept when the renderer sent none, as for connections. */
function withStoredSearchKey(
  webSearch: WebSearchConfig | undefined,
  stored: string | undefined
): WebSearchConfig | undefined {
  if (!webSearch) return webSearch
  const rest = { ...webSearch }
  delete rest.hasApiKey
  if (rest.apiKey !== undefined || !stored) return rest
  return { ...rest, apiKey: stored }
}

/**
 * Fills in the stored key for a connection the renderer sent without one: the
 * renderer only carries a key the user has just typed.
 */
export function withStoredApiKey(connection: Connection, stored: ModelConfig): Connection {
  const rest = { ...connection }
  delete rest.hasApiKey
  if (rest.apiKey !== undefined) return rest
  const apiKey = stored.connections[rest.id]?.apiKey
  return apiKey ? { ...rest, apiKey } : rest
}

/**
 * Sealed keys on disk that this session cannot decrypt (a locked keychain), by
 * connection id. They are invisible to `loadModelConfig`, so a save must carry
 * them over or it would erase them.
 */
function undecryptableStoredKeys(): { connections: Record<string, string>; search?: string } {
  const unreadable = (apiKey: unknown): apiKey is string =>
    typeof apiKey === 'string' && isSealedSecret(apiKey) && openSecret(apiKey) === null
  try {
    const raw = JSON.parse(readFileSync(modelConfigPath(), 'utf-8')) as {
      connections?: Record<string, { apiKey?: unknown } | null>
      webSearch?: { apiKey?: unknown } | null
    }
    const keys: Record<string, string> = {}
    for (const [id, connection] of Object.entries(raw.connections ?? {})) {
      const apiKey = connection?.apiKey
      if (unreadable(apiKey)) keys[id] = apiKey
    }
    const search = raw.webSearch?.apiKey
    return { connections: keys, ...(unreadable(search) ? { search } : {}) }
  } catch {
    return { connections: {} }
  }
}

/**
 * The config the renderer sent, with every key it did not replace taken from disk:
 * a readable key from `stored`, or an undecryptable one kept sealed as it is.
 */
export function withStoredApiKeys(config: ModelConfig): ModelConfig {
  const stored = loadModelConfig()
  const sealed = undecryptableStoredKeys()
  const merged = mapConnections(config, (connection) => {
    const withKey = withStoredApiKey(connection, stored)
    const kept = sealed.connections[withKey.id]
    return withKey.apiKey === undefined && kept ? { ...withKey, apiKey: kept } : withKey
  })
  const webSearch = withStoredSearchKey(config.webSearch, stored.webSearch?.apiKey ?? sealed.search)
  return webSearch ? { ...merged, webSearch } : merged
}

/** The web search setting as stored, with its key; the default when none was chosen. */
export function loadWebSearchConfig(): WebSearchConfig {
  return loadModelConfig().webSearch ?? { ...DEFAULT_WEB_SEARCH }
}

type ResolvedRole = { connection: Connection; model: string }

/** The connection and model a role is served by, or null where one of them is still to be chosen. */
export function roleIn(config: ModelConfig, roleId: RoleId): ResolvedRole | null {
  const assignment = config.roles[roleId]
  if (!assignment || !assignment.connectionId) return null
  const connection = config.connections[assignment.connectionId]
  if (!connection) return null
  // LM Studio and custom endpoints start with no model named. Only the CLI has a default of its own.
  if (!assignment.model?.trim() && connection.providerType !== 'claude-code') return null
  return { connection, model: assignment.model }
}

export function resolveRole(roleId: RoleId): ResolvedRole | null {
  return roleIn(loadModelConfig(), roleId)
}

/**
 * The demo model answers for the assistant while there is no connection at all (T151). Once there
 * is one, a missing piece fails with what to fix, never with a made-up answer; and the daily review
 * has no demo, as it writes notes that stay.
 */
export function usesDemoModel(roleId: RoleId): boolean {
  return roleId === 'chat' && hasNoConnections(loadModelConfig())
}

/* ---- Config change notifications ---- */

type AppConfigChangedListener = () => void

const configChangedListeners = new Set<AppConfigChangedListener>()

/**
 * Notifies listeners after a successful settings/model-config save. The
 * Knowledge Base maintenance loop uses it to start learning as soon as it is
 * configured or re-enabled, instead of waiting for the next chat.
 */
export function onAppConfigChanged(listener: AppConfigChangedListener): () => void {
  configChangedListeners.add(listener)
  return () => {
    configChangedListeners.delete(listener)
  }
}

function notifyAppConfigChanged(): void {
  for (const listener of configChangedListeners) {
    try {
      listener()
    } catch (err) {
      console.warn('Config change listener failed:', err)
    }
  }
}

/* ---- IPC handlers ---- */

export interface SaveSettingsResult {
  success: boolean
  hotkeyMode: 'global' | 'local'
  error?: string
  /** The new look-up key was refused and nothing was saved; this one is still the key. */
  keptHotkey?: string
}

function persistSettings(settings: AppSettings): SaveSettingsResult {
  const ok = saveAppSettings(settings)
  if (ok) {
    applyAppSettings(settings)
    notifyAppConfigChanged()
  }
  return {
    success: ok,
    hotkeyMode: getHotkeyStatus().mode,
    ...(ok ? {} : { error: 'Failed to save settings.' })
  }
}

/** Binds or releases the look-up key as `patch` asks, then saves the patch. */
async function saveWithHotkey(patch: Partial<AppSettings>): Promise<SaveSettingsResult> {
  const previous = loadAppSettings()
  const wanted = mergeAppSettings(previous, patch)
  const refused = (error: string): SaveSettingsResult => ({
    success: false,
    hotkeyMode: getHotkeyStatus().mode,
    error,
    keptHotkey: previous.hotkey
  })

  if (!wanted.lookupEnabled) {
    await releaseHotkey()
  } else if (!previous.lookupEnabled || wanted.hotkey !== getHotkeyStatus().accelerator) {
    let registered: boolean
    try {
      registered = await registerHotkey(wanted.hotkey, handleHotkeyPressed)
    } catch (err) {
      // Electron throws at a key it has no name for, such as É. Put the previous key back and
      // report instead of rejecting the IPC.
      console.warn(`Failed to register the hotkey "${wanted.hotkey}":`, err)
      const unusable = `"${wanted.hotkey}" cannot be used as a shortcut.`
      if (!previous.lookupEnabled) return refused(unusable)
      await registerHotkey(previous.hotkey, handleHotkeyPressed).catch(() => undefined)
      return refused(`${unusable} The previous one (${previous.hotkey}) is still active.`)
    }

    // registerHotkey keeps the previous binding when the new key is refused.
    // Do not persist a shortcut that is not actually active.
    if (!registered && getHotkeyStatus().accelerator !== wanted.hotkey) {
      return refused(
        `The desktop did not accept "${wanted.hotkey}". ` +
          `The previous shortcut (${previous.hotkey}) is still active.`
      )
    }
  }

  // The desktop can take seconds to answer: merge over what is stored by now, not before.
  return persistSettings(mergeAppSettings(loadAppSettings(), patch))
}

let hotkeyQueue: Promise<unknown> = Promise.resolve()

/**
 * Saves a partial update. One that names the look-up key or its switch waits for the one before
 * it, so the key that stays bound is the last one asked for; any other is saved at once.
 */
function saveSettingsPatch(patch: Partial<AppSettings>): Promise<SaveSettingsResult> {
  if (patch?.hotkey === undefined && patch?.lookupEnabled === undefined) {
    return Promise.resolve(persistSettings(mergeAppSettings(loadAppSettings(), patch)))
  }
  const saved = hotkeyQueue.then(() => saveWithHotkey(patch))
  hotkeyQueue = saved.catch(() => undefined)
  return saved
}

export function registerConfigIpcHandlers(): void {
  ipcMain.handle('save-settings', (_event, patch: Partial<AppSettings>) => saveSettingsPatch(patch))

  ipcMain.handle('load-settings', (): AppSettings => {
    return loadAppSettings()
  })

  /*
   * A file or folder dropped on a canvas or a chat (T77). The preload takes the path from the
   * dropped `File` (`webUtils.getPathForFile`), so it names something the user dragged in; main
   * checks it is still there and grants it an id, which is all a request can name. The assistant
   * reads it where it is, except a short plain text file: its text comes back as the
   * conversation's copy (T147), so no answer has to read it again.
   */
  ipcMain.handle('materials-drop', async (_event, path: unknown): Promise<MaterialsDropResult> => {
    // eslint-disable-next-line no-control-regex
    if (typeof path !== 'string' || !isAbsolute(path) || /[\x00-\x1f]/.test(path)) {
      return { ok: false, error: 'Only a file or folder from this computer can be dropped.' }
    }
    try {
      const item = materialsGrants().grant(path)
      if (!item) return { ok: false, error: 'That file or folder cannot be read.' }
      const text = item.kind === 'file' ? await copyableText(path) : null
      return { ok: true, item: text === null ? item : { ...item, text } }
    } catch (err) {
      console.warn('Failed to keep a dropped file or folder:', err)
      return { ok: false, error: 'That file or folder could not be kept.' }
    }
  })

  /* Where the look-up key currently works (system-wide or in-app only) */
  ipcMain.handle('hotkey-status', (): HotkeyStatus => getHotkeyStatus())

  /* Suspend the in-app fallback while the hotkey field captures a combination */
  ipcMain.on('hotkey-capture-active', (_event, active: boolean) => {
    setHotkeyCaptureActive(!!active)
  })

  /* v2 model config IPC */
  ipcMain.handle('load-model-config', (): ModelConfig => {
    return redactModelConfig(loadModelConfig())
  })

  ipcMain.handle(
    'save-model-config',
    (_event, config: ModelConfig): { success: boolean; error?: string } => {
      if (
        typeof config !== 'object' ||
        config === null ||
        typeof config.connections !== 'object' ||
        config.connections === null
      ) {
        return { success: false, error: 'Invalid model config.' }
      }
      const result = saveModelConfig(withStoredApiKeys(config))
      if (!result.ok) console.warn(`Failed to save model config: ${result.error}`)
      if (result.ok) notifyAppConfigChanged()
      return result.ok ? { success: true } : { success: false, error: result.error }
    }
  )

  /* Provider discovery + connection test (accept the renderer's current, unsaved connection) */
  ipcMain.handle('provider-models', (_event, connection: Connection): Promise<DiscoveredModels> =>
    discoverConnectionModels(withStoredApiKey(connection, loadModelConfig()))
  )

  ipcMain.handle(
    'provider-test',
    (_event, connection: Connection, probeModel?: string): Promise<ConnectionTestResult> =>
      testConnection(withStoredApiKey(connection, loadModelConfig()), probeModel)
  )
}
