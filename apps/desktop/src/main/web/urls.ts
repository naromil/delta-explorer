/* ---- Which addresses the model may open ----
 * Only addresses that already appear in what the request carries (the user's messages, screen
 * or page context, earlier answers) or in a page read during this answer. A model that read
 * hostile text could otherwise write an address of its own that carries the user's notes out in
 * its query string. Addresses are compared without their scheme and fragment, so the model may
 * write https:// for an address the user typed as `example.com/page`. A search query is written by
 * the model too, so results that repeat it open none of its addresses.
 */

const SCHEMED_URL = /\bhttps?:\/\/[^\s<>"'`“”‘’]+/gi
/** `example.com/path`, `www.example.org`: a host with a letter TLD, optionally a path. */
const BARE_URL =
  /(?<![\w@./:-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?(?:\/[^\s<>"'`“”‘’]*)?/gi
const TRAILING = /[.,;:!?'"*_)\]}>]+$/

/** A matching key: host, port, path and query, without scheme or fragment. */
export function webUrlKey(address: string): string | null {
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const port = url.port ? `:${url.port}` : ''
  return `${url.hostname.toLowerCase()}${port}${url.pathname}${url.search}`
}

/** Drops punctuation that ends a sentence or closes brackets, keeping balanced parentheses. */
function trimmed(candidate: string): string {
  let text = candidate
  for (;;) {
    const cut = text.replace(TRAILING, '')
    if (cut === text) return text
    // A closing parenthesis that the address opened belongs to it (Wikipedia's "(physics)").
    const opened = (text.match(/\(/g) ?? []).length
    const closed = (text.match(/\)/g) ?? []).length
    if (text.endsWith(')') && opened >= closed) return text
    text = text.slice(0, -1)
  }
}

/** Every address written in `text`, as matching keys. */
export function webUrlKeysIn(text: string): string[] {
  const keys: string[] = []
  for (const pattern of [SCHEMED_URL, BARE_URL]) {
    for (const match of text.matchAll(pattern)) {
      const key = webUrlKey(trimmed(match[0]))
      if (key) keys.push(key)
    }
  }
  return keys
}

/** The addresses a request may open; grows with the links of each page read. */
export class AllowedWebUrls {
  private readonly keys = new Set<string>()

  /** Opens the addresses in `text`, but for those in `query`, the search it answers. */
  addText(text: string, query = ''): void {
    const asked = new Set(webUrlKeysIn(query))
    for (const key of webUrlKeysIn(text)) {
      if (asked.has(key)) continue
      this.keys.add(key)
      // Matching ignores a trailing slash on the path either way.
      this.keys.add(key.endsWith('/') ? key.slice(0, -1) : `${key}/`)
    }
  }

  has(address: string): boolean {
    const key = webUrlKey(address)
    return key !== null && this.keys.has(key)
  }
}
