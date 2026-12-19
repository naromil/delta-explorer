/* ---- Web search through a search service (#186) ----
 * A search set apart from the model provider: any model gets `web_search`, and the service
 * (Exa for now) answers it with titles, addresses and the passages that match. The results'
 * addresses may then be opened with web_fetch.
 */

export const EXA_SEARCH_URL = 'https://api.exa.ai/search'
/** Results per search: enough to choose from without filling the context. */
const RESULTS = 6
/** Characters of matching passages per result. */
const HIGHLIGHT_CHARS = 700
const TIMEOUT_MS = 20_000

export class WebSearchError extends Error {}

export interface SearchResult {
  title: string
  url: string
  published?: string
  passages: string[]
}

export type SearchFetch = (input: string, init: RequestInit) => Promise<Response>

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Exa's results, read defensively: the reply is outside input. */
export function readExaResults(body: unknown): SearchResult[] {
  const results = (body as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) throw new WebSearchError('the search service sent no results')
  return results.flatMap((entry): SearchResult[] => {
    const record = (entry ?? {}) as Record<string, unknown>
    const url = text(record.url)
    if (!/^https?:\/\//i.test(url)) return []
    const highlights = Array.isArray(record.highlights) ? record.highlights.map(text) : []
    const passages = highlights.filter(Boolean)
    if (passages.length === 0 && text(record.text)) passages.push(text(record.text))
    const published = text(record.publishedDate).slice(0, 10)
    return [{ title: text(record.title), url, ...(published ? { published } : {}), passages }]
  })
}

function failure(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return 'the search service refused the API key; the user can check it in Settings'
    case 402:
      return 'the search service account is out of credit'
    case 429:
      return 'too many searches for now; try again later'
    default:
      return `the search service answered ${status}`
  }
}

/** Searches with Exa; throws `WebSearchError` with a reason the model can pass on. */
export async function searchExa(
  query: string,
  apiKey: string,
  signal?: AbortSignal,
  fetchImpl: SearchFetch = fetch
): Promise<SearchResult[]> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const response = await fetchImpl(EXA_SEARCH_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({
      query,
      numResults: RESULTS,
      type: 'auto',
      contents: { highlights: { maxCharacters: HIGHLIGHT_CHARS } }
    }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
  if (!response.ok) throw new WebSearchError(failure(response.status))
  return readExaResults(await response.json())
}

/** What the model reads: one block per result, its address on a line of its own. */
export function formatSearchResults(query: string, results: SearchResult[]): string {
  if (results.length === 0) return `No results for “${query}”.`
  const blocks = results.map((result, index) =>
    [
      `${index + 1}. ${result.title || '(untitled)'}`,
      `Address: ${result.url}`,
      result.published ? `Published: ${result.published}` : '',
      ...result.passages.map((passage) => passage.replace(/\s+/g, ' '))
    ]
      .filter(Boolean)
      .join('\n')
  )
  return [
    `Results for “${query}”. Open a result with web_fetch to read more than these passages.`,
    ...blocks
  ].join('\n\n')
}
