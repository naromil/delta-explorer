import { mkdirSync, renameSync, statSync } from 'fs'
import { appendFile } from 'fs/promises'
import { join } from 'path'
import { app } from 'electron'

/**
 * What a provider request was for (T91): the log counts requests per kind, so a session's cost
 * can be checked against "about two requests per card" (an answer, then the pass after it).
 */
export type RequestKind =
  | 'answer'
  | 'expand'
  | 'guidance'
  | 'notes'
  | 'title'
  | 'conversation-title'
  | 'transform'
  | 'dream'
  | 'other'

/** One model call: a tool loop makes one per step. Token counts are missing when not reported. */
export interface RequestLogEntry {
  at: string
  kind: RequestKind
  provider: string
  model: string
  /** 0 for the first call of a request, then one more per tool step. */
  step: number
  input?: number
  /** Input tokens the provider read from its prompt cache. */
  cached?: number
  output?: number
}

/** The log rolls over to `requests.1.jsonl` past this size, so it never grows without bound. */
const LOG_LIMIT_BYTES = 2 * 1024 * 1024

function logPath(): string {
  const dir = join(app.getPath('userData'), 'logs')
  mkdirSync(dir, { recursive: true })
  return join(dir, 'requests.jsonl')
}

function rollOver(path: string): void {
  try {
    if (statSync(path).size > LOG_LIMIT_BYTES)
      renameSync(path, path.replace(/\.jsonl$/, '.1.jsonl'))
  } catch {
    // No log yet.
  }
}

/** The last write, so each waits for the one before and the lines keep the order of the calls. */
let lastWrite: Promise<void> = Promise.resolve()

/** `{userData}/logs/requests.jsonl`, one JSON line per model call. Never throws. */
export function logRequest(entry: RequestLogEntry): void {
  try {
    const path = logPath()
    rollOver(path)
    const line = `${JSON.stringify(entry)}\n`
    lastWrite = lastWrite
      .then(() => appendFile(path, line))
      .catch((err) => console.warn('Could not write the request log:', err))
  } catch (err) {
    console.warn('Could not write the request log:', err)
  }
}

/** DeepSeek reports its cache hits in a field of its own rather than OpenAI's details. */
export function cachedTokensOf(usage: {
  inputTokenDetails?: { cacheReadTokens?: number }
  raw?: unknown
}): number | undefined {
  const raw = usage.raw as { prompt_cache_hit_tokens?: unknown } | undefined
  if (typeof raw?.prompt_cache_hit_tokens === 'number') return raw.prompt_cache_hit_tokens
  return usage.inputTokenDetails?.cacheReadTokens
}
