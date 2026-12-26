import { APICallError, JSONParseError, TypeValidationError, isStepCount, streamText } from 'ai'
import type { LanguageModel, ModelMessage, ToolSet } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { resolveRole, RoleUnassignedError, usesDemoModel } from './config'
import { DEMO_BASE_URL, DEMO_MODEL, demoFetch } from './demo-model'
import type { Connection } from './models/registries'
import type { ProviderMessage, ProviderType, RoleId } from './models/registries'
import type { ImageInput } from '@delta/core/messages'
import { withInstructions } from './streaming'
import {
  buildMcpToolNamesNote,
  TOOL_IMAGES_NOTE,
  WEB_NO_SEARCH,
  WEB_SEARCH
} from '@delta/core/prompts'
import {
  CLAUDE_CODE_SEARCH_TOOL,
  claudeCodeToolName,
  streamClaudeCode
} from './services/claude-code'
import { toolActivityLabel } from './tool-activity'
import { cachedTokensOf, logRequest } from './request-log'
import type { RequestKind } from './request-log'
export type { ProviderMessage }
export type { RequestKind }
export { RoleUnassignedError }

const FETCH_TIMEOUT_MS = 40_000
/** Reasoning models can think silently for minutes after the endpoint has answered. */
const FIRST_OUTPUT_TIMEOUT_MS = 180_000
const TIMEOUT_MESSAGE = `Request timed out after ${FETCH_TIMEOUT_MS / 1000}s. Check your API endpoint and network connection.`
const FIRST_OUTPUT_TIMEOUT_MESSAGE = `The model did not start answering within ${FIRST_OUTPUT_TIMEOUT_MS / 1000}s of the endpoint responding.`
const CANCEL_MESSAGE = 'Generation stopped.'

export class NoApiKeyError extends Error {}
export class UnsupportedProviderError extends Error {}
/** The endpoint refused the request itself, which is how a model without tool support fails. */
class RequestRejectedError extends Error {}

/** Application tools for one request; `instructions` joins the system prompt only alongside them. */
export interface AgentTools {
  tools: ToolSet
  instructions: string
  /** Tool steps plus the closing answer; the last step is forced to answer in text. */
  maxSteps: number
  /** The request is pointless without its tools: fail on rejection instead of answering plainly. */
  toolsRequired?: boolean
  /**
   * Pictures a tool call produced, by tool call id. A tool fills this while it runs, and the
   * next step shows them to the model; see `withToolImages`.
   */
  toolImages?: Map<string, ImageInput[]>
  /**
   * Hears each step end, in order with the text: after the step's last text and before the next
   * step's first, with why it ended ('tool-calls' when tools ran). Not heard from Claude Code.
   */
  onStepEnd?: (finishReason: string) => void
  /**
   * Set with the web tools (T130): a provider that can search the web itself, which is only
   * Claude Code, may, and hands each search's results here so that their addresses can be
   * opened. HTTP routes ignore it: one wire format, no provider tools.
   */
  webSearch?: (results: string, query: string) => void
  /** Shows what the model is doing, for steps that run outside these tools (a search). */
  activity?: (label: string) => void
}

const REJECTED_REQUEST_STATUSES = new Set([400, 404, 422])

/* ---- Routes ---- */

/**
 * Every HTTP provider speaks the OpenAI-compatible wire format, so a provider is a name
 * plus a default base URL. Nothing downstream branches on the provider type; adding
 * one means adding a row here. The only exception is Claude Code, a local CLI
 * (`services/claude-code.ts`). Google uses its OpenAI-compatible endpoint rather
 * than a dedicated SDK, so it gets no special treatment.
 */
interface ProviderRoute {
  name: string
  /** Used when the connection does not carry its own base URL. */
  baseUrl?: string
  requiresApiKey: boolean
}

const ROUTES: Partial<Record<ProviderType, ProviderRoute>> = {
  'google-ai-studio': {
    name: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    requiresApiKey: true
  },
  openai: {
    name: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true
  },
  openrouter: {
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true
  },
  'openai-compatible': {
    name: 'openai-compatible',
    requiresApiKey: true
  },
  ollama: {
    name: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    requiresApiKey: false
  },
  anthropic: { name: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', requiresApiKey: true },
  mistral: { name: 'mistral', baseUrl: 'https://api.mistral.ai/v1', requiresApiKey: true },
  groq: { name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', requiresApiKey: true },
  deepseek: { name: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', requiresApiKey: true },
  xai: { name: 'xai', baseUrl: 'https://api.x.ai/v1', requiresApiKey: true },
  together: { name: 'together', baseUrl: 'https://api.together.xyz/v1', requiresApiKey: true },
  lmstudio: { name: 'lmstudio', baseUrl: 'http://localhost:1234/v1', requiresApiKey: false }
}

function stripTrailingSlashes(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function baseUrlFor(connection: Connection, route: ProviderRoute): string {
  if (connection.providerType === 'ollama') {
    const host = stripTrailingSlashes(connection.host ?? 'http://localhost:11434')
    return stripTrailingSlashes(connection.baseUrl || `${host}/v1`)
  }
  const baseUrl = stripTrailingSlashes(connection.baseUrl ?? route.baseUrl ?? '')
  if (!baseUrl) {
    throw new NoApiKeyError('Base URL is required for OpenAI Compatible provider.')
  }
  return baseUrl
}

/* ---- AI SDK transport ---- */

/** Tells the stream when the endpoint has answered a request, which the SDK does not report. */
interface ResponseWatch {
  onResponse?: () => void
}

/** What the request log records of a request besides each step's usage (T91). */
interface RequestLabel {
  kind: RequestKind
  provider: string
  model: string
}

function watchedFetch(watch: ResponseWatch, send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await send(input, init)
    watch.onResponse?.()
    return response
  }
}

/** The SDK's OpenAI-compatible route turns `file` parts into `image_url` data URLs. */
function toModelMessage(message: ProviderMessage): ModelMessage {
  const { role, content, images } = message
  if (!images?.length) return { role, content } as ModelMessage
  return {
    role: 'user',
    content: [
      ...(content === '' ? [] : [{ type: 'text' as const, text: content }]),
      ...images.map(({ mediaType, data }) => ({ type: 'file' as const, data, mediaType }))
    ]
  }
}

function isToolImagesMessage(message: ModelMessage | undefined): boolean {
  if (message?.role !== 'user' || typeof message.content === 'string') return false
  const first = message.content[0]
  return first?.type === 'text' && first.text === TOOL_IMAGES_NOTE
}

/**
 * A tool result can only be text on the OpenAI-compatible route, so the pictures a tool call
 * produced follow its results as a user message. Rebuilt from the same map on every step, and
 * a message already followed by its pictures is left alone, so each step sends the same prefix.
 */
export function withToolImages(
  messages: ModelMessage[],
  toolImages: Map<string, ImageInput[]>
): ModelMessage[] {
  const result: ModelMessage[] = []
  for (const [index, message] of messages.entries()) {
    result.push(message)
    if (message.role !== 'tool') continue
    const images = message.content.flatMap((part) =>
      part.type === 'tool-result' ? (toolImages.get(part.toolCallId) ?? []) : []
    )
    if (images.length === 0 || isToolImagesMessage(messages[index + 1])) continue
    result.push({
      role: 'user',
      content: [
        { type: 'text', text: TOOL_IMAGES_NOTE },
        ...images.map(({ mediaType, data }) => ({ type: 'file' as const, data, mediaType }))
      ]
    })
  }
  return result
}

function splitPrompt(messages: ProviderMessage[]): {
  instructions: Array<{ role: 'system'; content: string }> | undefined
  messages: ModelMessage[]
} {
  const systemMessages = messages.filter((message) => message.role === 'system')
  return {
    instructions:
      systemMessages.length > 0
        ? systemMessages.map((message) => ({ role: 'system' as const, content: message.content }))
        : undefined,
    messages: messages.filter((message) => message.role !== 'system').map(toModelMessage)
  }
}

const API_ERROR_BODY_LIMIT = 500

function translateError(error: unknown): Error {
  if (APICallError.isInstance(error)) {
    if (error.statusCode === undefined) return new Error(error.message)
    const body = (error.responseBody ?? '').trim()
    const detail =
      body.length > API_ERROR_BODY_LIMIT ? `${body.slice(0, API_ERROR_BODY_LIMIT)}…` : body
    const message = detail
      ? `API error ${error.statusCode}: ${detail}`
      : `API error ${error.statusCode}`
    return REJECTED_REQUEST_STATUSES.has(error.statusCode)
      ? new RequestRejectedError(message)
      : new Error(message)
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new Error(TIMEOUT_MESSAGE)
  }
  return error instanceof Error ? error : new Error(String(error))
}

async function* streamModel(
  model: LanguageModel,
  messages: ProviderMessage[],
  label: RequestLabel,
  externalSignal?: AbortSignal,
  agent?: AgentTools,
  watch?: ResponseWatch
): AsyncGenerator<string> {
  const prompt = splitPrompt(messages)
  const controller = new AbortController()
  let timeoutMessage: string | null = null
  let timer: NodeJS.Timeout | undefined

  // The limit is an *idle* timeout: a long answer that keeps producing tokens
  // must not be cut off at 40s, but a stalled connection must be. Once the endpoint
  // has answered a step's request, the model may still think silently before its
  // first part, so that wait gets the longer limit.
  const armTimeout = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timeoutMessage = ms === FETCH_TIMEOUT_MS ? TIMEOUT_MESSAGE : FIRST_OUTPUT_TIMEOUT_MESSAGE
      controller.abort()
    }, ms)
  }
  armTimeout(FETCH_TIMEOUT_MS)
  if (watch) watch.onResponse = () => armTimeout(FIRST_OUTPUT_TIMEOUT_MS)

  const onExternalAbort = (): void => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }

  try {
    const result = streamText({
      model,
      instructions: prompt.instructions,
      messages: prompt.messages,
      maxRetries: 0,
      abortSignal: controller.signal,
      // The loop below throws what failed. Left out, the SDK prints it too, with the whole request in
      // it: the conversation, the notes and any picture.
      onError: () => undefined,
      ...(agent && {
        tools: agent.tools,
        stopWhen: isStepCount(agent.maxSteps),
        prepareStep: ({
          stepNumber,
          messages: stepMessages
        }: {
          stepNumber: number
          messages: ModelMessage[]
        }) => ({
          ...(stepNumber === agent.maxSteps - 1 && { toolChoice: 'none' as const }),
          ...(agent.toolImages?.size && {
            messages: withToolImages(stepMessages, agent.toolImages)
          })
        })
      })
    })

    // Text from separate tool steps must not run together in one answer.
    let hasText = false
    let stepEnded = false
    let step = 0
    for await (const part of result.fullStream) {
      if (part.type !== 'start') armTimeout(FETCH_TIMEOUT_MS)
      if (part.type === 'text-delta') {
        if (hasText && stepEnded) yield '\n\n'
        hasText = true
        stepEnded = false
        yield part.text
      } else if (part.type === 'finish-step') {
        stepEnded = true
        agent?.onStepEnd?.(part.finishReason)
        logRequest({
          at: new Date().toISOString(),
          ...label,
          step: step++,
          input: part.usage.inputTokens,
          cached: cachedTokensOf(part.usage),
          output: part.usage.outputTokens
        })
      } else if (part.type === 'error') {
        if (!JSONParseError.isInstance(part.error) && !TypeValidationError.isInstance(part.error)) {
          throw part.error
        }
      } else if (part.type === 'abort') {
        throw new Error(timeoutMessage ?? TIMEOUT_MESSAGE)
      }
    }
  } catch (error) {
    if (externalSignal?.aborted) throw new Error(CANCEL_MESSAGE)
    if (timeoutMessage) throw new Error(timeoutMessage)
    throw translateError(error)
  } finally {
    clearTimeout(timer)
    if (watch) watch.onResponse = undefined
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

/**
 * Tool support can only be discovered by asking for custom endpoints and Ollama, so a
 * rejected tool request falls back to a plain answer rather than failing the message,
 * unless the caller has no use for an answer without tools.
 */
async function* streamModelWithTools(
  model: LanguageModel,
  messages: ProviderMessage[],
  label: RequestLabel,
  agent: AgentTools,
  signal?: AbortSignal,
  watch?: ResponseWatch
): AsyncGenerator<string> {
  let emitted = false
  try {
    const instructed = withInstructions(messages, agent.instructions)
    for await (const chunk of streamModel(model, instructed, label, signal, agent, watch)) {
      emitted = true
      yield chunk
    }
  } catch (error) {
    if (emitted || agent.toolsRequired || !(error instanceof RequestRejectedError)) throw error
    console.warn('Retrying without tools after the endpoint rejected the request:', error.message)
    yield* streamModel(model, messages, label, signal, undefined, watch)
  }
}

/** One request on the OpenAI-compatible route; the demo model brings the `fetch` that answers it. */
async function* streamRoute(
  endpoint: { name: string; baseURL: string; apiKey?: string; fetch?: typeof fetch },
  messages: ProviderMessage[],
  label: RequestLabel,
  signal?: AbortSignal,
  agent?: AgentTools
): AsyncGenerator<string> {
  const watch: ResponseWatch = {}
  const model = createOpenAICompatible({
    ...endpoint,
    fetch: watchedFetch(watch, endpoint.fetch ?? fetch),
    // Streams report token usage only when asked; the request log needs it (T91).
    includeUsage: true
  })(label.model)
  if (agent) {
    yield* streamModelWithTools(model, messages, label, agent, signal, watch)
  } else {
    yield* streamModel(model, messages, label, signal, undefined, watch)
  }
}

/* ---- Public dispatch ---- */

export async function* callProviderStream(
  messages: ProviderMessage[],
  roleId: RoleId,
  signal?: AbortSignal,
  agent?: AgentTools,
  kind: RequestKind = 'other'
): AsyncGenerator<string> {
  const resolved = resolveRole(roleId)
  if (!resolved) {
    if (!usesDemoModel(roleId)) throw new RoleUnassignedError(roleId)
    const demo = { name: DEMO_MODEL, baseURL: DEMO_BASE_URL, fetch: demoFetch(kind) }
    const label: RequestLabel = { kind, provider: DEMO_MODEL, model: DEMO_MODEL }
    yield* streamRoute(demo, messages, label, signal, agent)
    return
  }
  const { connection, model } = resolved
  // The one provider that is not an HTTP route: a local CLI, which reaches our tools over MCP.
  if (connection.providerType === 'claude-code') {
    const instructions = agent?.webSearch
      ? agent.instructions.replace(WEB_NO_SEARCH, WEB_SEARCH)
      : agent?.instructions
    const instructed = agent
      ? withInstructions(
          messages,
          `${instructions}\n\n${buildMcpToolNamesNote(claudeCodeToolName(''))}`
        )
      : messages
    const tools = agent && {
      tools: agent.tools,
      maxSteps: agent.maxSteps,
      ...(agent.webSearch
        ? {
            webSearch: agent.webSearch,
            onSearchStart: (query: string) =>
              agent.activity?.(toolActivityLabel(CLAUDE_CODE_SEARCH_TOOL, { query }))
          }
        : {})
    }
    // The CLI reports no usage per step here: the log counts the request only.
    logRequest({
      at: new Date().toISOString(),
      kind,
      provider: connection.providerType,
      model,
      step: 0
    })
    yield* streamClaudeCode(connection.command, model, instructed, signal, tools || undefined)
    return
  }
  const route = ROUTES[connection.providerType]
  if (!route) {
    throw new UnsupportedProviderError(
      `Provider "${connection.providerType}" is not supported yet.`
    )
  }
  if (route.requiresApiKey && !connection.apiKey) {
    throw new NoApiKeyError('No API key configured. Open Settings to add your provider API key.')
  }

  const label: RequestLabel = { kind, provider: connection.providerType, model }
  const endpoint = {
    name: route.name,
    baseURL: baseUrlFor(connection, route),
    apiKey: connection.apiKey || undefined
  }
  yield* streamRoute(endpoint, messages, label, signal, agent)
}

/* ---- Non-streaming: drain the single streaming dispatch ---- */

export async function callProvider(
  messages: ProviderMessage[],
  roleId: RoleId,
  signal?: AbortSignal,
  agent?: AgentTools,
  kind: RequestKind = 'other'
): Promise<string> {
  let response = ''
  for await (const chunk of callProviderStream(messages, roleId, signal, agent, kind)) {
    response += chunk
  }
  return response || '(No response received)'
}
