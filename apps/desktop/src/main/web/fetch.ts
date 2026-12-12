import { lookup as dnsLookup } from 'dns/promises'
import { BlockList, isIP } from 'net'

/* ---- Fetching a web page for the model ----
 * The address is model-written and the model may have read untrusted text, so every hop of a
 * fetch is checked: http(s) only, no credentials in the address, and no host that resolves to
 * this machine or the local network (the memory MCP server listens on loopback, and a router's
 * admin page is no business of a page the model was told to open). Redirects are followed by
 * hand so each one is checked the same way. The check and the fetch resolve the name separately,
 * so a host that changes its answer in between (DNS rebinding) is not caught; the address must
 * also have appeared in the conversation (`./urls.ts`), which limits what such a host can do.
 */

const MAX_REDIRECTS = 5
const FETCH_TIMEOUT_MS = 20_000
/** A page's HTML; a PDF may be larger, as a whole textbook chapter often is. */
const MAX_HTML_BYTES = 5 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024
/** A generic browser identity: some sites refuse unknown clients, and none needs to know who asks. */
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
const ACCEPT =
  'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,image/*;q=0.7,*/*;q=0.5'

export class WebFetchError extends Error {}

export interface FetchedPage {
  /** Where the page was finally found, after redirects. */
  url: string
  /** The media type without parameters, lower case; '' when the server named none. */
  mediaType: string
  charset?: string
  bytes: Uint8Array
}

export type HostLookup = (host: string) => Promise<string[]>

export interface FetchDeps {
  fetch?: typeof fetch
  lookup?: HostLookup
}

const PRIVATE = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3]
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv4')
}
for (const [net, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv6')
}

/** True for an address on this machine or the local network, IPv4-mapped IPv6 included. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return PRIVATE.check(mapped[1], 'ipv4')
  const family = isIP(address)
  if (family === 4) return PRIVATE.check(address, 'ipv4')
  if (family === 6) return PRIVATE.check(address, 'ipv6')
  return true
}

const defaultLookup: HostLookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address)

/** The address as a URL fit to fetch, or a WebFetchError saying why not. */
export function parseWebUrl(text: string): URL {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    throw new WebFetchError(`"${text}" is not a web address.`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebFetchError('Only http and https addresses can be opened.')
  }
  if (url.username || url.password) {
    throw new WebFetchError('Addresses with a user name or password cannot be opened.')
  }
  url.hash = ''
  return url
}

async function checkHost(url: URL, lookup: HostLookup): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new WebFetchError('Pages on this computer or the local network cannot be opened.')
  }
  let addresses: string[]
  try {
    addresses = isIP(host) ? [host] : await lookup(host)
  } catch {
    throw new WebFetchError(`${url.hostname} could not be found.`)
  }
  if (addresses.length === 0) throw new WebFetchError(`${url.hostname} could not be found.`)
  if (addresses.some(isPrivateAddress)) {
    throw new WebFetchError('Pages on this computer or the local network cannot be opened.')
  }
}

function contentType(response: Response): { mediaType: string; charset?: string } {
  const header = response.headers.get('content-type') ?? ''
  const [type, ...params] = header.split(';')
  const charset = params
    .map((param) => /^\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(param)?.[1])
    .find(Boolean)
  return { mediaType: type.trim().toLowerCase(), ...(charset ? { charset } : {}) }
}

function tooLarge(limit: number): WebFetchError {
  return new WebFetchError(`The page is larger than ${Math.round(limit / 1024 / 1024)} MB.`)
}

/** The body, refused once it passes `limit` rather than read whole into memory. */
async function readBody(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) throw tooLarge(limit)
  if (!response.body) return new Uint8Array(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      void reader.cancel()
      throw tooLarge(limit)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function statusError(response: Response): WebFetchError {
  if (response.status === 401 || response.status === 403) {
    return new WebFetchError(
      `The site refused access (HTTP ${response.status}); the page may need a sign-in.`
    )
  }
  if (response.status === 404)
    return new WebFetchError('No page exists at this address (HTTP 404).')
  return new WebFetchError(`The site answered with HTTP ${response.status}.`)
}

function networkReason(err: unknown): string {
  const cause = (err as { cause?: { code?: string } })?.cause?.code
  if (cause) return cause
  return err instanceof Error ? err.message : 'network error'
}

/** Fetches `address`, following and checking redirects. Rejects with a WebFetchError. */
export async function fetchWebPage(
  address: string,
  signal?: AbortSignal,
  deps: FetchDeps = {}
): Promise<FetchedPage> {
  const fetchImpl = deps.fetch ?? fetch
  const lookup = deps.lookup ?? defaultLookup
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let url = parseWebUrl(address)
  try {
    for (let hop = 0; ; hop++) {
      await checkHost(url, lookup)
      const response = await fetchImpl(url.href, {
        redirect: 'manual',
        signal: combined,
        headers: { 'user-agent': USER_AGENT, accept: ACCEPT }
      })
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location) {
        void response.body?.cancel()
        if (hop >= MAX_REDIRECTS) throw new WebFetchError('The page redirects too many times.')
        try {
          url = parseWebUrl(new URL(location, url).href)
        } catch (err) {
          if (err instanceof WebFetchError) throw err
          throw new WebFetchError('The page redirects to an address that is not valid.')
        }
        continue
      }
      if (!response.ok) {
        void response.body?.cancel()
        throw statusError(response)
      }
      const type = contentType(response)
      const limit = type.mediaType.includes('html') ? MAX_HTML_BYTES : MAX_DOCUMENT_BYTES
      return { url: url.href, ...type, bytes: await readBody(response, limit) }
    }
  } catch (err) {
    if (err instanceof WebFetchError) throw err
    if (timeout.aborted) throw new WebFetchError('The site took too long to answer.')
    if (signal?.aborted) throw new WebFetchError('The request was stopped.')
    throw new WebFetchError(`The page could not be fetched (${networkReason(err)}).`)
  }
}

/** Text in the charset the server or the page declares; UTF-8 when neither does. */
export function decodeText(bytes: Uint8Array, charset?: string, html = false): string {
  let label = charset
  if (!label && html) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
    label = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]
  }
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}
