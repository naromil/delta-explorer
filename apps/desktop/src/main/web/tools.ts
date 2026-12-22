import { tool } from 'ai'
import type { ToolSet } from 'ai'
import { z } from 'zod'
import {
  MATERIALS_IMAGES_ATTACHED,
  MATERIALS_IMAGES_EXHAUSTED,
  MATERIALS_IMAGES_UNREADABLE,
  WEB_FETCH_TOOL_DESCRIPTION,
  WEB_PART_HINT,
  WEB_NO_SEARCH,
  WEB_PROMPT,
  WEB_QUERY_HINT,
  WEB_SEARCH_TOOL_DESCRIPTION,
  WEB_URL_HINT,
  webSearchPrompt
} from '@delta/core/prompts'
import type { ImageInput, ProviderMessage } from '@delta/core/messages'
import type { ImageSupport } from '../image-support'
import type { AgentTools } from '../provider'
import { renderMaterial } from '../materials/render'
import type { RenderedMaterial } from '../materials/render'
import { decodeText, fetchWebPage, parseWebUrl, WebFetchError } from './fetch'
import type { FetchedPage } from './fetch'
import { AllowedWebUrls, webUrlKey } from './urls'
import { formatSearchResults, searchExa, WebSearchError } from './search'
import type { SearchResult } from './search'
import type { WebSearchConfig } from '../../shared/models'

/** A page or two of reading on top of the memory notes. */
const WEB_MAX_STEPS = 16
/** Fetches per answer, parts of one page included. */
const MAX_FETCHES = 8
/** Searches per answer through the search service. */
const MAX_SEARCHES = 4
export const WEB_SEARCH_TOOL = 'web_search'
/** One part of a long page: a few thousand words. */
const PART_CHARS = 12_000
const PDF_PAGES_PER_PART = 4
/** Pictures are large and stay in the request for every later step. */
const MAX_IMAGES_PER_REQUEST = 12
const PAGE_MEDIA_TYPE = 'image/jpeg'
/** A page with less text than this was most likely built by JavaScript. */
const THIN_PAGE_CHARS = 80
const TEXT_TYPES = /^(text\/|application\/(json|xml|[\w.+-]+\+(json|xml)|javascript|x-tex))/
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

export type WebRenderer = (job: Parameters<typeof renderMaterial>[0]) => Promise<RenderedMaterial>
export type WebFetcher = (url: string, signal?: AbortSignal) => Promise<FetchedPage>

export interface WebToolOptions {
  allowed: AllowedWebUrls
  /** Whether the model can be shown pictures; without it a PDF gives only its text. */
  images: boolean
  /** Receives the pictures of one tool call; the provider loop shows them to the model. */
  toolImages: Map<string, ImageInput[]>
  fetchPage?: WebFetcher
  render?: WebRenderer
  /** Offers `web_search`, backed by the search service; without it there is no such tool. */
  search?: WebSearcher
}

export type WebSearcher = (query: string, signal?: AbortSignal) => Promise<SearchResult[]>

type LoadedPage =
  | { kind: 'text'; url: string; title: string; parts: string[] }
  | { kind: 'pdf' | 'image'; url: string; page: FetchedPage }

/** Text cut into parts at paragraph breaks, so a part never ends inside a link. */
export function splitIntoParts(text: string, size = PART_CHARS): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n\n', size)
    if (cut < size / 2) cut = rest.lastIndexOf('\n', size)
    if (cut < size / 2) cut = size
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts
}

function attachedCount(toolImages: Map<string, ImageInput[]>): number {
  let count = 0
  for (const images of toolImages.values()) count += images.length
  return count
}

async function loadPage(
  url: string,
  options: WebToolOptions,
  signal: AbortSignal | undefined
): Promise<LoadedPage> {
  const page = await (options.fetchPage ?? fetchWebPage)(url, signal)
  const type = page.mediaType
  if (type === 'application/pdf') return { kind: 'pdf', url: page.url, page }
  if (IMAGE_TYPES.has(type)) return { kind: 'image', url: page.url, page }
  const isHtml = type === '' || type.includes('html')
  if (!isHtml && !TEXT_TYPES.test(type)) {
    throw new WebFetchError(`This kind of file (${type}) cannot be read.`)
  }
  const text = decodeText(page.bytes, page.charset, isHtml)
  if (!isHtml) {
    return { kind: 'text', url: page.url, title: '', parts: splitIntoParts(text) }
  }
  const rendered = await (options.render ?? renderMaterial)({
    kind: 'html',
    html: text,
    url: page.url,
    data: new Uint8Array(),
    firstPage: 1,
    lastPage: 1,
    images: false
  })
  const markdown = rendered.pages[0]?.text ?? ''
  return {
    kind: 'text',
    url: page.url,
    title: rendered.title ?? '',
    parts: splitIntoParts(markdown)
  }
}

function header(loaded: LoadedPage, title: string): string {
  return [title ? `Title: ${title}` : '', `Address: ${loaded.url}`].filter(Boolean).join('\n')
}

function readText(loaded: Extract<LoadedPage, { kind: 'text' }>, part: number): string {
  const total = loaded.parts.length
  const body = loaded.parts.join('').trim()
  if (body.length < THIN_PAGE_CHARS) {
    return `${header(loaded, loaded.title)}\n\nThe page has almost no text without JavaScript: it is probably an app that builds its content in the browser, so it cannot be read here. Say so to the user.${body ? `\n\n${body}` : ''}`
  }
  if (part > total) throw new WebFetchError(`The page has only ${total} part(s).`)
  const more = part < total ? ` Ask for part ${part + 1} to read on.` : ''
  return `${header(loaded, loaded.title)}\nPart ${part} of ${total}.${more}\n\n${loaded.parts[part - 1]}`
}

async function readDocument(
  loaded: Extract<LoadedPage, { kind: 'pdf' | 'image' }>,
  part: number,
  options: WebToolOptions,
  toolCallId: string
): Promise<string> {
  const room = MAX_IMAGES_PER_REQUEST - attachedCount(options.toolImages)
  const wantImages = options.images && room > 0
  if (loaded.kind === 'image' && !wantImages) {
    return `${header(loaded, '')}\n\n${options.images ? MATERIALS_IMAGES_EXHAUSTED : MATERIALS_IMAGES_UNREADABLE}`
  }
  const first = (part - 1) * PDF_PAGES_PER_PART + 1
  const rendered = await (options.render ?? renderMaterial)({
    kind: loaded.kind,
    mediaType: loaded.kind === 'image' ? loaded.page.mediaType : undefined,
    data: loaded.page.bytes,
    firstPage: first,
    lastPage: first + PDF_PAGES_PER_PART - 1,
    images: wantImages
  })
  const images = rendered.pages
    .flatMap((page) => (page.image ? [{ mediaType: PAGE_MEDIA_TYPE, data: page.image }] : []))
    .slice(0, room)
  if (images.length > 0) options.toolImages.set(toolCallId, images)
  const imagesNote = !options.images
    ? MATERIALS_IMAGES_UNREADABLE
    : images.length > 0
      ? MATERIALS_IMAGES_ATTACHED
      : MATERIALS_IMAGES_EXHAUSTED
  if (loaded.kind === 'image') return `${header(loaded, '')}\n\nAn image. ${imagesNote}`

  const shown = rendered.pages.map((page) => page.page).filter((page) => page >= first)
  const parts = Math.ceil(rendered.pageCount / PDF_PAGES_PER_PART)
  if (shown.length === 0) {
    throw new WebFetchError(`The PDF has ${rendered.pageCount} pages, so only ${parts} part(s).`)
  }
  const range = shown.length === 1 ? `page ${shown[0]}` : `pages ${shown[0]}-${shown.at(-1)}`
  const more = part < parts ? ` Ask for part ${part + 1} to read on.` : ''
  return [
    `${header(loaded, '')}\nA PDF: part ${part} of ${parts}, ${range} of ${rendered.pageCount}. ${imagesNote}${more}`,
    ...rendered.pages
      .filter((page) => page.page >= first)
      .map((page) => `--- Page ${page.page} text ---\n${page.text || '(no text on this page)'}`)
  ].join('\n\n')
}

/** The model reads a failure as a tool result and can tell the user. */
async function report(operation: () => Promise<string>): Promise<string> {
  try {
    return await operation()
  } catch (err) {
    if (err instanceof WebFetchError) return `Error: ${err.message}`
    if (err instanceof WebSearchError) return `Error: the search failed (${err.message}).`
    const reason = err instanceof Error ? err.message : 'unknown error'
    return `Error: the page could not be read (${reason}).`
  }
}

/** What stopped a search before the service answered, said of the search and not of a page. */
function searchFailed(err: unknown): never {
  if (err instanceof WebSearchError) throw err
  const reason = err instanceof Error ? err.message : 'unknown error'
  throw new WebSearchError(
    err instanceof Error && err.name === 'TimeoutError'
      ? 'the search service did not answer in time'
      : reason
  )
}

/** Reads web pages for the model; see `./urls.ts` for which addresses it may open. */
export function createWebTools(options: WebToolOptions): ToolSet {
  const cache = new Map<string, Promise<LoadedPage>>()
  let fetches = 0

  const read = async (
    url: string,
    part: number,
    toolCallId: string,
    signal: AbortSignal | undefined
  ): Promise<string> => {
    const address = parseWebUrl(url).href
    if (!options.allowed.has(address)) {
      throw new WebFetchError(
        'This address does not appear in the conversation or in a page read in this answer, so it cannot be opened. Ask the user for the link instead of guessing it.'
      )
    }
    if (++fetches > MAX_FETCHES) {
      throw new WebFetchError(
        `No more than ${MAX_FETCHES} pages can be read in one answer; answer with what you have.`
      )
    }
    const key = webUrlKey(address) ?? address
    let loading = cache.get(key)
    if (!loading) {
      loading = loadPage(address, options, signal)
      cache.set(key, loading)
      loading.catch(() => cache.delete(key))
    }
    const loaded = await loading
    const result =
      loaded.kind === 'text'
        ? readText(loaded, part)
        : await readDocument(loaded, part, options, toolCallId)
    // Links on a page read may be followed; addresses the model wrote may not.
    options.allowed.addText(loaded.url)
    options.allowed.addText(result)
    return result
  }

  const search = options.search
  let searches = 0
  const searchTools: ToolSet = {}
  if (search) {
    searchTools[WEB_SEARCH_TOOL] = tool({
      description: WEB_SEARCH_TOOL_DESCRIPTION,
      inputSchema: z.object({ query: z.string().describe(WEB_QUERY_HINT) }),
      execute: ({ query }, callOptions) =>
        report(async () => {
          const asked = query.trim()
          if (!asked) throw new WebFetchError('Write what to search for.')
          if (++searches > MAX_SEARCHES) {
            throw new WebFetchError(
              `No more than ${MAX_SEARCHES} searches in one answer; answer with what you have.`
            )
          }
          const results = await search(asked, callOptions.abortSignal).catch(searchFailed)
          // The results' addresses may be opened, as links on a page read may; the query's not.
          for (const { title, url, passages } of results) {
            options.allowed.addText([title, url, ...passages].join('\n'))
          }
          return formatSearchResults(asked, results)
        })
    })
  }

  return {
    ...searchTools,
    web_fetch: tool({
      description: WEB_FETCH_TOOL_DESCRIPTION,
      inputSchema: z.object({
        url: z.string().describe(WEB_URL_HINT),
        part: z.number().int().min(1).describe(WEB_PART_HINT)
      }),
      execute: ({ url, part }, options) =>
        report(() =>
          read(url, Math.max(Math.trunc(part) || 1, 1), options.toolCallId, options.abortSignal)
        )
    })
  }
}

/**
 * Adds the web tool to the assistant's tool set. The addresses it may open are those written in
 * `messages`, the request as sent, plus the links of pages it reads. Without an agent the model
 * holds no tools at all, so there is nothing to add to. Never throws.
 */
export function withWeb(
  agent: AgentTools | undefined,
  imageSupport: ImageSupport,
  messages: readonly ProviderMessage[],
  searchConfig: WebSearchConfig = { service: 'model' },
  searcher: (config: WebSearchConfig) => WebSearcher | undefined = serviceSearcher
): AgentTools | undefined {
  if (!agent) return agent
  try {
    const allowed = new AllowedWebUrls()
    for (const message of messages) allowed.addText(message.content)
    // Shared with the materials and canvas tools' pictures, when they are offered too.
    const toolImages = agent.toolImages ?? new Map<string, ImageInput[]>()
    const search = searchConfig.service === 'exa' ? searcher(searchConfig) : undefined
    const tools = createWebTools({ allowed, images: imageSupport !== 'no', toolImages, search })
    // A search service replaces the model's own search, so an answer has one way to search.
    const instructions = search
      ? WEB_PROMPT.replace(WEB_NO_SEARCH, webSearchPrompt(WEB_SEARCH_TOOL))
      : WEB_PROMPT
    return {
      ...agent,
      tools: { ...agent.tools, ...tools },
      instructions: `${agent.instructions}\n\n${instructions}`,
      maxSteps: Math.max(agent.maxSteps, WEB_MAX_STEPS),
      toolImages,
      ...(searchConfig.service === 'model'
        ? { webSearch: (results: string, query: string) => allowed.addText(results, query) }
        : {})
    }
  } catch (err) {
    console.warn('Web reading is unavailable for this request:', err)
    return agent
  }
}

/** The search service's searcher, or none while it has no key. */
export function serviceSearcher(config: WebSearchConfig): WebSearcher | undefined {
  const apiKey = config.apiKey?.trim()
  if (config.service !== 'exa' || !apiKey) return undefined
  return (query, signal) => searchExa(query, apiKey, signal)
}
