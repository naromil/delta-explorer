import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultModelConfig } from '../../src/shared/models'
import type { ModelConfig } from '../../src/shared/models'

const h = vi.hoisted(() => ({ userData: '', encryptionAvailable: true, decryptFails: false }))

// A reversible stand-in for the OS keychain.
vi.mock('electron', () => ({
  app: { getPath: (): string => h.userData },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn(), unregisterAll: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: (): boolean => h.encryptionAvailable,
    encryptString: (plain: string): Buffer => Buffer.from(`sealed(${plain})`),
    decryptString: (data: Buffer): string => {
      if (h.decryptFails) throw new Error('keychain locked')
      return data.toString().replace(/^sealed\((.*)\)$/, '$1')
    }
  }
}))
vi.mock('../../src/main/services/global-shortcut', () => ({
  registerGlobalShortcutPortal: vi.fn(),
  unregisterGlobalShortcutPortal: vi.fn()
}))
vi.mock('../../src/main/lookup/lookup', () => ({ handleHotkeyPressed: vi.fn() }))
vi.mock('../../src/main/services/local-shortcut', () => ({
  configureLocalShortcut: vi.fn(),
  setHotkeyCaptureActive: vi.fn()
}))

import {
  loadModelConfig,
  redactModelConfig,
  saveModelConfig,
  usesDemoModel,
  withStoredApiKey,
  withStoredApiKeys
} from '../../src/main/config'

function configWithKey(apiKey: string): ModelConfig {
  const config = createDefaultModelConfig()
  config.connections = {
    c1: { id: 'c1', label: 'OpenAI', providerType: 'openai', apiKey }
  }
  config.roles.chat = { connectionId: 'c1', model: 'gpt-x' }
  return config
}

function providersFile(): string {
  return join(h.userData, 'config', 'providers.json')
}

function storedKey(): string | undefined {
  return JSON.parse(readFileSync(providersFile(), 'utf-8')).connections.c1.apiKey
}

describe('API key storage', () => {
  beforeEach(() => {
    h.userData = mkdtempSync(join(tmpdir(), 'delta-explorer-secrets-'))
    h.encryptionAvailable = true
    h.decryptFails = false
  })

  afterEach(() => {
    rmSync(h.userData, { recursive: true, force: true })
  })

  it('never writes a key in plaintext and reads it back decrypted', () => {
    expect(saveModelConfig(configWithKey('sk-secret')).ok).toBe(true)
    expect(readFileSync(providersFile(), 'utf-8')).not.toContain('"sk-secret"')
    expect(storedKey()?.startsWith('enc:v1:')).toBe(true)
    expect(loadModelConfig().connections.c1.apiKey).toBe('sk-secret')
  })

  it('reseals a legacy plaintext key on load', () => {
    mkdirSync(join(h.userData, 'config'), { recursive: true })
    writeFileSync(providersFile(), JSON.stringify(configWithKey('sk-legacy')))
    expect(loadModelConfig().connections.c1.apiKey).toBe('sk-legacy')
    expect(storedKey()?.startsWith('enc:v1:')).toBe(true)
  })

  it('falls back to plaintext without a keychain', () => {
    h.encryptionAvailable = false
    saveModelConfig(configWithKey('sk-plain'))
    expect(storedKey()).toBe('sk-plain')
  })

  it('keeps an undecryptable key on disk instead of overwriting it', () => {
    saveModelConfig(configWithKey('sk-secret'))
    const sealed = storedKey()
    h.decryptFails = true
    expect(loadModelConfig().connections.c1.apiKey).toBeUndefined()
    expect(storedKey()).toBe(sealed)
  })

  it('keeps an undecryptable key when the settings are saved without it', () => {
    saveModelConfig(configWithKey('sk-secret'))
    const sealed = storedKey()
    h.decryptFails = true
    // What the renderer sends back after changing a role: no key, since none could be shown.
    const edited = redactModelConfig(loadModelConfig())
    edited.roles.chat = { connectionId: 'c1', model: 'gpt-y' }
    expect(saveModelConfig(withStoredApiKeys(edited)).ok).toBe(true)
    expect(storedKey()).toBe(sealed)
    h.decryptFails = false
    expect(loadModelConfig().connections.c1.apiKey).toBe('sk-secret')
    expect(loadModelConfig().roles.chat?.model).toBe('gpt-y')
  })

  it('still lets a new or removed key replace an undecryptable one', () => {
    saveModelConfig(configWithKey('sk-secret'))
    h.decryptFails = true
    const edited = redactModelConfig(loadModelConfig())
    edited.connections.c1 = { ...edited.connections.c1, apiKey: '' }
    saveModelConfig(withStoredApiKeys(edited))
    expect(storedKey()).toBeUndefined()
  })
})

describe('the web search key (#186)', () => {
  beforeEach(() => {
    h.userData = mkdtempSync(join(tmpdir(), 'delta-explorer-search-'))
    h.encryptionAvailable = true
    h.decryptFails = false
  })

  afterEach(() => {
    rmSync(h.userData, { recursive: true, force: true })
  })

  const withSearch = (apiKey?: string): ModelConfig => ({
    ...configWithKey('sk-secret'),
    webSearch: { service: 'exa', ...(apiKey !== undefined ? { apiKey } : {}) }
  })
  const storedSearch = (): { service?: string; apiKey?: string } | undefined =>
    JSON.parse(readFileSync(providersFile(), 'utf-8')).webSearch

  it('is sealed like a connection key and read back', () => {
    saveModelConfig(withSearch('exa-secret'))
    expect(readFileSync(providersFile(), 'utf-8')).not.toContain('exa-secret')
    expect(storedSearch()?.apiKey?.startsWith('enc:v1:')).toBe(true)
    expect(loadModelConfig().webSearch).toEqual({ service: 'exa', apiKey: 'exa-secret' })
  })

  it('reaches the renderer only as hasApiKey, and survives a save without it', () => {
    saveModelConfig(withSearch('exa-secret'))
    const redacted = redactModelConfig(loadModelConfig())
    expect(redacted.webSearch).toEqual({ service: 'exa', hasApiKey: true })
    expect(saveModelConfig(withStoredApiKeys(redacted)).ok).toBe(true)
    expect(loadModelConfig().webSearch?.apiKey).toBe('exa-secret')
  })

  it('keeps an undecryptable key, and lets Remove clear it', () => {
    saveModelConfig(withSearch('exa-secret'))
    const sealed = storedSearch()?.apiKey
    h.decryptFails = true
    const edited = redactModelConfig(loadModelConfig())
    saveModelConfig(withStoredApiKeys(edited))
    expect(storedSearch()?.apiKey).toBe(sealed)
    edited.webSearch = { service: 'exa', apiKey: '' }
    saveModelConfig(withStoredApiKeys(edited))
    expect(storedSearch()?.apiKey).toBeUndefined()
  })

  it('is absent until chosen, and an unknown service falls back to the default', () => {
    saveModelConfig(configWithKey('sk-secret'))
    expect(storedSearch()).toBeUndefined()
    mkdirSync(join(h.userData, 'config'), { recursive: true })
    writeFileSync(
      providersFile(),
      JSON.stringify({ ...configWithKey('sk-x'), webSearch: { service: 'bing' } })
    )
    expect(loadModelConfig().webSearch).toBeUndefined()
    expect(loadModelConfig().connections.c1.apiKey).toBe('sk-x')
  })
})

describe('renderer-facing config', () => {
  it('redacts keys to a hasApiKey flag', () => {
    const redacted = redactModelConfig(configWithKey('sk-secret'))
    expect(redacted.connections.c1.apiKey).toBeUndefined()
    expect(redacted.connections.c1.hasApiKey).toBe(true)
    expect(JSON.stringify(redacted)).not.toContain('sk-secret')
  })

  it('fills in the stored key only when the renderer sent none', () => {
    const stored = configWithKey('sk-stored')
    const withoutKey = { ...stored.connections.c1 }
    delete withoutKey.apiKey
    expect(withStoredApiKey({ ...withoutKey, hasApiKey: true }, stored)).toEqual(
      stored.connections.c1
    )
    expect(withStoredApiKey({ ...withoutKey, apiKey: 'sk-new' }, stored).apiKey).toBe('sk-new')
    // An explicit empty key is the user removing it.
    expect(withStoredApiKey({ ...withoutKey, apiKey: '' }, stored).apiKey).toBe('')
  })
})

describe('usesDemoModel (T151)', () => {
  beforeEach(() => {
    h.userData = mkdtempSync(join(tmpdir(), 'delta-demo-'))
  })
  afterEach(() => rmSync(h.userData, { recursive: true, force: true }))

  it('is for the assistant alone, and only while there is no connection', () => {
    expect(usesDemoModel('chat')).toBe(true)
    expect(usesDemoModel('kb-maintenance')).toBe(false)

    const unassigned = configWithKey('sk-1')
    unassigned.roles.chat = { connectionId: null, model: '' }
    saveModelConfig(unassigned)
    expect(usesDemoModel('chat')).toBe(false)
  })
})
