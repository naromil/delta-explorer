import { describe, expect, it, vi } from 'vitest'

// The real renderer is a hidden Electron window; the tools take a stand-in.
vi.mock('../../src/main/materials/render', () => ({ renderMaterial: vi.fn() }))

import {
  decodeText,
  fetchWebPage,
  isPrivateAddress,
  parseWebUrl,
  WebFetchError
} from '../../src/main/web/fetch'
import type { FetchedPage } from '../../src/main/web/fetch'
import { WEB_NO_SEARCH } from '@delta/core/prompts'
import { createWebTools, splitIntoParts, withWeb } from '../../src/main/web/tools'
import {
  formatSearchResults,
  readExaResults,
  searchExa,
  WebSearchError
} from '../../src/main/web/search'
import type { SearchResult } from '../../src/main/web/search'
import type { WebRenderer } from '../../src/main/web/tools'
import { AllowedWebUrls, webUrlKeysIn } from '../../src/main/web/urls'
import { toolActivityLabel } from '../../src/main/tool-activity'

const PUBLIC = async (): Promise<string[]> => ['93.184.215.14']

function response(body: string, init: ResponseInit = {}): Response {
  return new Response(body, init)
}

function fetchStub(routes: Record<string, () => Response>): typeof fetch {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const route = routes[url]
    if (!route) throw new Error(`unexpected fetch ${url}`)
    return route()
  }) as unknown as typeof fetch
}

async function runTool(
  tools: ReturnType<typeof createWebTools>,
  input: { url: string; part: number },
  toolCallId = 'call-1'
): Promise<string> {
  const execute = tools.web_fetch.execute as (
    input: unknown,
    options: { toolCallId: string; messages: []; abortSignal?: AbortSignal }
  ) => Promise<string>
  return execute(input, { toolCallId, messages: [] })
}

async function runSearch(
  tools: ReturnType<typeof createWebTools>,
  input: { query: string }
): Promise<string> {
  const execute = tools.web_search.execute as (
    input: unknown,
    options: { toolCallId: string; messages: [] }
  ) => Promise<string>
  return execute(input, { toolCallId: 'search-1', messages: [] })
}

describe('addresses the model may open', () => {
  it('finds schemed, bare and markdown-linked addresses, without trailing punctuation', () => {
    const keys = webUrlKeysIn(
      'See https://example.com/a?b=1. Also [docs](https://docs.rs/tokio), en.wikipedia.org/wiki/Entropy_(physics), and (https://x.org/y).'
    )
    expect(keys).toEqual(
      expect.arrayContaining([
        'example.com/a?b=1',
        'docs.rs/tokio',
        'en.wikipedia.org/wiki/Entropy_(physics)',
        'x.org/y'
      ])
    )
    expect(keys).not.toContain('docs.rs/tokio)')
  })

  it('ignores the scheme, the fragment and a trailing slash, but not the query', () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('read example.com/page and https://site.org/')
    expect(allowed.has('https://example.com/page')).toBe(true)
    expect(allowed.has('http://example.com/page/#top')).toBe(true)
    expect(allowed.has('https://site.org')).toBe(true)
    expect(allowed.has('https://example.com/page?notes=secret')).toBe(false)
    expect(allowed.has('https://evil.example/collect?q=1')).toBe(false)
  })

  it('does not read an e-mail address as a site', () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('write to someone@mail.example.com')
    expect(allowed.has('https://mail.example.com/')).toBe(false)
  })
})

describe('fetch guards', () => {
  it('knows local and private addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.0.10', '169.254.1.1', '::1']) {
      expect(isPrivateAddress(address)).toBe(true)
    }
    expect(isPrivateAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isPrivateAddress('fd00::1')).toBe(true)
    expect(isPrivateAddress('93.184.215.14')).toBe(false)
    expect(isPrivateAddress('2606:4700::1111')).toBe(false)
  })

  it('refuses other schemes and credentials', () => {
    expect(() => parseWebUrl('file:///etc/passwd')).toThrow(WebFetchError)
    expect(() => parseWebUrl('https://user:pw@example.com/')).toThrow(WebFetchError)
    expect(parseWebUrl('https://example.com/a#b').href).toBe('https://example.com/a')
  })

  it('refuses a host that resolves to this machine', async () => {
    const fetchImpl = fetchStub({})
    await expect(
      fetchWebPage('https://sneaky.example/', undefined, {
        fetch: fetchImpl,
        lookup: async () => ['127.0.0.1']
      })
    ).rejects.toThrow(/local network/)
    await expect(
      fetchWebPage('http://localhost:3000/', undefined, { fetch: fetchImpl, lookup: PUBLIC })
    ).rejects.toThrow(/local network/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('checks every redirect', async () => {
    const fetchImpl = fetchStub({
      'https://a.example/': () =>
        response('', { status: 302, headers: { location: 'http://127.0.0.1/admin' } })
    })
    await expect(
      fetchWebPage('https://a.example/', undefined, { fetch: fetchImpl, lookup: PUBLIC })
    ).rejects.toThrow(/local network/)
  })

  it('follows a redirect and reports where the page was found', async () => {
    const fetchImpl = fetchStub({
      'https://a.example/old': () => response('', { status: 301, headers: { location: '/new' } }),
      'https://a.example/new': () =>
        response('<p>hi</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    })
    const page = await fetchWebPage('https://a.example/old', undefined, {
      fetch: fetchImpl,
      lookup: PUBLIC
    })
    expect(page.url).toBe('https://a.example/new')
    expect(page.mediaType).toBe('text/html')
    expect(page.charset).toBe('utf-8')
  })

  it('says why a page failed', async () => {
    const fetchImpl = fetchStub({
      'https://a.example/x': () => response('no', { status: 403 }),
      'https://a.example/y': () => response('no', { status: 404 })
    })
    const deps = { fetch: fetchImpl, lookup: PUBLIC }
    await expect(fetchWebPage('https://a.example/x', undefined, deps)).rejects.toThrow(/sign-in/)
    await expect(fetchWebPage('https://a.example/y', undefined, deps)).rejects.toThrow(/404/)
  })

  it('refuses a page larger than the limit', async () => {
    const fetchImpl = fetchStub({
      'https://a.example/big': () =>
        response('x', {
          headers: { 'content-type': 'text/html', 'content-length': String(50 * 1024 * 1024) }
        })
    })
    await expect(
      fetchWebPage('https://a.example/big', undefined, { fetch: fetchImpl, lookup: PUBLIC })
    ).rejects.toThrow(/larger than/)
  })

  it('decodes the charset the page declares', () => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode('<meta charset="windows-1252"><p>caf'),
      0xe9
    ])
    expect(decodeText(bytes, undefined, true)).toContain('café')
  })
})

describe('the web_fetch tool', () => {
  const page = (url: string, html: string): FetchedPage => ({
    url,
    mediaType: 'text/html',
    bytes: new TextEncoder().encode(html)
  })
  const render: WebRenderer = async (job) => ({
    pageCount: 1,
    title: 'A page',
    pages: [{ page: 1, text: job.html ?? '' }]
  })

  it('refuses an address that is not in the conversation', async () => {
    const fetchPage = vi.fn()
    const tools = createWebTools({
      allowed: new AllowedWebUrls(),
      images: true,
      toolImages: new Map(),
      fetchPage,
      render
    })
    const result = await runTool(tools, { url: 'https://example.com/', part: 1 })
    expect(result).toMatch(/^Error: .*Ask the user for the link/)
    expect(fetchPage).not.toHaveBeenCalled()
  })

  it('reads a page, and may then follow its links', async () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('https://example.com/start')
    const body = `Intro text that is long enough to count as a page. ${'Words '.repeat(30)}\n\n[Next](https://example.com/next)`
    const fetchPage = vi.fn(async (url: string) => page(url, body))
    const tools = createWebTools({
      allowed,
      images: true,
      toolImages: new Map(),
      fetchPage,
      render
    })
    const first = await runTool(tools, { url: 'https://example.com/start', part: 1 })
    expect(first).toContain('Title: A page')
    expect(first).toContain('Part 1 of 1.')
    expect(first).toContain('[Next](https://example.com/next)')
    const second = await runTool(tools, { url: 'https://example.com/next', part: 1 })
    expect(second).not.toMatch(/^Error/)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it('reads a long page in parts without fetching it again', async () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('https://example.com/long')
    const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${'x'.repeat(800)}`)
    const fetchPage = vi.fn(async (url: string) => page(url, paragraphs.join('\n\n')))
    const tools = createWebTools({
      allowed,
      images: true,
      toolImages: new Map(),
      fetchPage,
      render
    })
    const first = await runTool(tools, { url: 'https://example.com/long', part: 1 })
    expect(first).toMatch(/Part 1 of 3\. Ask for part 2/)
    const second = await runTool(tools, { url: 'https://example.com/long', part: 2 })
    expect(second).toContain('Part 2 of 3.')
    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(await runTool(tools, { url: 'https://example.com/long', part: 9 })).toMatch(
      /only 3 part/
    )
  })

  it('says when a page has no text without JavaScript', async () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('https://app.example/')
    const tools = createWebTools({
      allowed,
      images: true,
      toolImages: new Map(),
      fetchPage: async (url) => page(url, ''),
      render
    })
    expect(await runTool(tools, { url: 'https://app.example/', part: 1 })).toMatch(/JavaScript/)
  })

  it('shows a PDF as pictures of its pages', async () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('https://example.com/notes.pdf')
    const toolImages = new Map()
    const pdfRender: WebRenderer = async (job) => ({
      pageCount: 6,
      pages: [job.firstPage, job.firstPage + 1].map((n) => ({
        page: n,
        text: `page ${n} text`,
        image: 'AAAA'
      }))
    })
    const tools = createWebTools({
      allowed,
      images: true,
      toolImages,
      fetchPage: async (url) => ({ url, mediaType: 'application/pdf', bytes: new Uint8Array(4) }),
      render: pdfRender
    })
    const result = await runTool(tools, { url: 'https://example.com/notes.pdf', part: 2 }, 'c9')
    expect(result).toContain('part 2 of 2, pages 5-6 of 6')
    expect(result).toContain('page 5 text')
    expect(toolImages.get('c9')).toHaveLength(2)
  })

  it('reports a failed fetch to the model', async () => {
    const allowed = new AllowedWebUrls()
    allowed.addText('https://down.example/')
    const tools = createWebTools({
      allowed,
      images: true,
      toolImages: new Map(),
      fetchPage: async () => {
        throw new WebFetchError('The site took too long to answer.')
      },
      render
    })
    expect(await runTool(tools, { url: 'https://down.example/', part: 1 })).toBe(
      'Error: The site took too long to answer.'
    )
  })

  it('is offered only to an agent, with the addresses of its messages', () => {
    expect(withWeb(undefined, 'yes', [])).toBeUndefined()
    const agent = withWeb({ tools: {}, instructions: 'base', maxSteps: 10 }, 'yes', [
      { role: 'user', content: 'what is on https://example.com/?' }
    ])
    expect(Object.keys(agent?.tools ?? {})).toEqual(['web_fetch'])
    expect(agent?.instructions).toMatch(/web_fetch/)
    expect(agent?.maxSteps).toBe(16)
  })

  it('says it cannot search in words Claude Code swaps out, and takes in search results (T130)', () => {
    const agent = withWeb({ tools: {}, instructions: 'base', maxSteps: 10 }, 'yes', [])
    expect(agent?.instructions).toContain(WEB_NO_SEARCH)
    expect(typeof agent?.webSearch).toBe('function')
  })
})

describe('web search through a search service (#186)', () => {
  const exaReply = {
    results: [
      {
        title: 'Node.js releases',
        url: 'https://nodejs.org/en/about/previous-releases',
        publishedDate: '2026-10-28T00:00:00.000Z',
        highlights: ['Node 26 is the\n current release.']
      },
      { title: 'No address', url: 'javascript:alert(1)', highlights: ['x'] },
      { title: 'Text only', url: 'https://example.org/t', text: 'Plain text body.' }
    ]
  }

  it('asks Exa with the key and reads its results defensively', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(exaReply), { status: 200 }))
    const results = await searchExa('node lts', 'exa-key', undefined, fetchImpl)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.exa.ai/search')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('exa-key')
    expect(JSON.parse(String(init.body))).toMatchObject({ query: 'node lts', type: 'auto' })
    expect(results.map((r) => r.url)).toEqual([
      'https://nodejs.org/en/about/previous-releases',
      'https://example.org/t'
    ])
    expect(results[0].published).toBe('2026-10-28')
    expect(results[1].passages).toEqual(['Plain text body.'])
    expect(() => readExaResults({ error: 'x' })).toThrow(WebSearchError)
  })

  it('says why a search failed', async () => {
    const refused = vi.fn(async () => new Response('{}', { status: 401 }))
    await expect(searchExa('q', 'bad', undefined, refused)).rejects.toThrow(/API key/)
  })

  it('offers web_search with a search service, and its results may then be opened', async () => {
    const search = vi.fn(async () => readExaResults(exaReply))
    const allowed = new AllowedWebUrls()
    const tools = createWebTools({ allowed, images: true, toolImages: new Map(), search })
    expect(Object.keys(tools)).toEqual(['web_search', 'web_fetch'])
    const result = String(await runSearch(tools, { query: 'node lts' }))
    expect(result).toContain('Address: https://nodejs.org/en/about/previous-releases')
    expect(result).toContain('Node 26 is the current release.')
    expect(allowed.has('https://nodejs.org/en/about/previous-releases')).toBe(true)
    expect(allowed.has('https://example.com/elsewhere')).toBe(false)
  })

  // The model writes the query, so an address in it is one the model wrote (`urls.ts`).
  it('opens no address for having been searched for', async () => {
    const asked = 'https://evil.example/collect?notes=secret'
    const allowed = new AllowedWebUrls()
    for (const query of [asked, `${asked} and more`]) {
      const search = async (): Promise<SearchResult[]> => readExaResults(exaReply)
      const tools = createWebTools({ allowed, images: true, toolImages: new Map(), search })
      expect(await runSearch(tools, { query })).toContain(asked)
      expect(allowed.has(asked)).toBe(false)
      expect(allowed.has(`${asked}”`)).toBe(false)
    }

    const base = { tools: {}, instructions: 'base', maxSteps: 10 }
    const agent = withWeb(base, 'yes', [{ role: 'user', content: 'see https://site.example/' }])
    agent?.webSearch?.(
      `Web search results for query: "${asked}"\n\nLinks: [{"title":"A","url":"https://a.example/found"}]\n\nI searched for “${asked}”.`,
      asked
    )
    const open = async (url: string): Promise<string> => {
      const execute = agent?.tools.web_fetch.execute as (
        input: unknown,
        options: { toolCallId: string; messages: [] }
      ) => Promise<string>
      return execute({ url, part: 1 }, { toolCallId: 'open', messages: [] })
    }
    expect(await open(asked)).toContain('does not appear in the conversation')
    expect(await open(`${asked}”`)).toContain('does not appear in the conversation')
  })

  it('stops after a few searches in one answer', async () => {
    const search = vi.fn(async () => [])
    const tools = createWebTools({
      allowed: new AllowedWebUrls(),
      images: true,
      toolImages: new Map(),
      search
    })
    for (let i = 0; i < 4; i++) {
      expect(await runSearch(tools, { query: `q${i}` })).toBe(`No results for “q${i}”.`)
    }
    expect(await runSearch(tools, { query: 'q5' })).toMatch(/^Error: No more than 4/)
    expect(search).toHaveBeenCalledTimes(4)
  })

  it('reports a failed search to the model', async () => {
    const search = vi.fn(async () => {
      throw new WebSearchError('too many searches for now; try again later')
    })
    const tools = createWebTools({
      allowed: new AllowedWebUrls(),
      images: true,
      toolImages: new Map(),
      search
    })
    expect(await runSearch(tools, { query: 'q' })).toBe(
      'Error: the search failed (too many searches for now; try again later).'
    )
  })

  it('says that the search failed, not a page, when the service cannot be reached', async () => {
    const failing = (error: Error): Promise<string> =>
      runSearch(
        createWebTools({
          allowed: new AllowedWebUrls(),
          images: true,
          toolImages: new Map(),
          search: async () => {
            throw error
          }
        }),
        { query: 'q' }
      )
    expect(await failing(new TypeError('fetch failed'))).toBe(
      'Error: the search failed (fetch failed).'
    )
    expect(await failing(new DOMException('aborted', 'TimeoutError'))).toBe(
      'Error: the search failed (the search service did not answer in time).'
    )
  })

  it("replaces the model's own search with the service, or turns search off", () => {
    const base = { tools: {}, instructions: 'base', maxSteps: 10 }
    const searcher = () => async () => []
    const exa = withWeb(base, 'yes', [], { service: 'exa', apiKey: 'k' }, searcher)
    expect(Object.keys(exa?.tools ?? {})).toEqual(['web_search', 'web_fetch'])
    expect(exa?.instructions).not.toContain(WEB_NO_SEARCH)
    expect(exa?.instructions).toContain('search the web with web_search')
    expect(exa?.webSearch).toBeUndefined()

    const off = withWeb(base, 'yes', [], { service: 'off' }, searcher)
    expect(Object.keys(off?.tools ?? {})).toEqual(['web_fetch'])
    expect(off?.instructions).toContain(WEB_NO_SEARCH)
    expect(off?.webSearch).toBeUndefined()

    // Exa without a key: nothing searches, and the model is told so.
    const keyless = withWeb(base, 'yes', [], { service: 'exa' })
    expect(Object.keys(keyless?.tools ?? {})).toEqual(['web_fetch'])
    expect(keyless?.instructions).toContain(WEB_NO_SEARCH)
    expect(keyless?.webSearch).toBeUndefined()
  })

  it('lists each result with its address on a line of its own', () => {
    expect(
      formatSearchResults('q', [{ title: '', url: 'https://a.example/', passages: ['p'] }])
    ).toContain('1. (untitled)\nAddress: https://a.example/\np')
  })
})

describe('splitIntoParts', () => {
  it('cuts at paragraph breaks', () => {
    const parts = splitIntoParts(`${'a'.repeat(70)}\n\n${'b'.repeat(70)}`, 100)
    expect(parts).toEqual(['a'.repeat(70), 'b'.repeat(70)])
  })
})

describe('tool activity', () => {
  it('names what the web is searched for (T130)', () => {
    expect(toolActivityLabel('WebSearch', { query: 'node lts' })).toBe(
      'Searching the web for “node lts”'
    )
  })

  it('names a search through the search service the same way (#186)', () => {
    expect(toolActivityLabel('web_search', { query: 'node lts' })).toBe(
      'Searching the web for “node lts”'
    )
  })

  it('names the site being read', () => {
    expect(toolActivityLabel('web_fetch', { url: 'https://www.example.com/a/b' })).toBe(
      'Reading a web page: example.com'
    )
  })
})
