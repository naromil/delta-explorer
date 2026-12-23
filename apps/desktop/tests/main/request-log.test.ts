import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  app: { getPath: (): string => paths.userData }
}))

import { cachedTokensOf, logRequest } from '../../src/main/request-log'

describe('request log (T91)', () => {
  beforeEach(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'delta-request-log-'))
  })

  afterEach(() => {
    rmSync(paths.userData, { recursive: true, force: true })
  })

  it('appends one JSON line per model call', async () => {
    const entry = {
      at: '2026-12-14T12:00:00.000Z',
      kind: 'answer' as const,
      provider: 'deepseek',
      model: 'deepseek-chat',
      step: 0,
      input: 1200,
      cached: 1000,
      output: 80
    }
    logRequest(entry)
    logRequest({ ...entry, kind: 'guidance' })
    await vi.waitFor(() => {
      const lines = readFileSync(join(paths.userData, 'logs', 'requests.jsonl'), 'utf-8')
        .trim()
        .split('\n')
      expect(lines.map((line) => JSON.parse(line).kind)).toEqual(['answer', 'guidance'])
    })
  })

  it('keeps the order of the calls', async () => {
    const steps = Array.from({ length: 200 }, (_, step) => step)
    for (const step of steps)
      logRequest({ at: '', kind: 'answer', provider: 'deepseek', model: 'deepseek-chat', step })
    await vi.waitFor(() => {
      const lines = readFileSync(join(paths.userData, 'logs', 'requests.jsonl'), 'utf-8')
        .trim()
        .split('\n')
      expect(lines.map((line) => JSON.parse(line).step)).toEqual(steps)
    })
  })

  it("reads DeepSeek's cache hits, else the OpenAI details", () => {
    expect(cachedTokensOf({ raw: { prompt_cache_hit_tokens: 900 } })).toBe(900)
    expect(cachedTokensOf({ inputTokenDetails: { cacheReadTokens: 300 }, raw: {} })).toBe(300)
    expect(cachedTokensOf({})).toBeUndefined()
  })
})
