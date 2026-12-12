/* A fetched web page as markdown for the model, in the hidden render window.
 *
 * The HTML is parsed with DOMParser, which builds an inert document: no script runs, nothing
 * loads and nothing is laid out. So unlike the extension's page reader (`page-canvas.js`, which
 * reads a live page), hidden content is told by its markup alone, and links are resolved against
 * the page's address rather than a `location`. The shape of the output follows that reader: the
 * main content with its links where they stand, then the page's other links as a list. */

/** Past this the model reads in parts anyway; a bigger page is mostly not the article. */
const PAGE_TEXT_LIMIT = 200_000
const LINKS_LIMIT = 6000
const LINKS_MAX = 120
/** Longer addresses are mostly tracking parameters: their text is kept, the link is not. */
const URL_MAX = 500
const TABLE_ROWS_MAX = 80

const SKIP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  'object',
  'embed',
  'video',
  'audio',
  'map',
  'form',
  'button',
  'select',
  'input',
  'textarea',
  'dialog',
  'img',
  'picture',
  'link',
  'meta'
])
/** Page chrome rather than content, unless the content root itself is one. */
const CHROME_TAGS = new Set(['nav', 'aside', 'footer'])
const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search'])
const CHROME_NAMES =
  /(^|[\s_-])(cookie|cookies|consent|gdpr|advert|advertisement|sponsored|newsletter|share-buttons|social-share|skip-link|dropdown|navbox|toc|breadcrumbs?|mw-portlet|mw-jump-link)([\s_-]|$)/i
const SCREEN_READER_ONLY =
  /(^|\s)(sr-only|visually-hidden|cdk-visually-hidden|screen-reader-only|screenreader-only|mw-editsection)(\s|$)/
const HIDDEN_STYLE = /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)/i
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'ul',
  'tr',
  'tbody',
  'thead',
  'tfoot',
  'caption'
])

export interface WebPageMarkdown {
  title: string
  markdown: string
}

interface Reader {
  root: Element
  base: string
  page: string
  budget: { left: number }
}

function isHidden(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true
  const className = el.getAttribute('class') ?? ''
  if (SCREEN_READER_ONLY.test(className)) return true
  return HIDDEN_STYLE.test(el.getAttribute('style') ?? '')
}

function isChrome(el: Element): boolean {
  if (CHROME_TAGS.has(el.localName)) return true
  if (CHROME_ROLES.has(el.getAttribute('role') ?? '')) return true
  return CHROME_NAMES.test(`${el.getAttribute('class') ?? ''} ${el.id}`)
}

function skipped(el: Element, reader: Reader): boolean {
  if (SKIP_TAGS.has(el.localName)) return true
  if (el !== reader.root && isChrome(el)) return true
  return isHidden(el)
}

/** A link's address as a markdown destination, or null for one not worth keeping. */
function linkUrl(anchor: Element, reader: Reader): string | null {
  const href = anchor.getAttribute('href')
  if (!href) return null
  let url: URL
  try {
    url = new URL(href, reader.base)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const text = url.href
  if (text.length > URL_MAX) return null
  // A jump within this page is no address to hand back.
  if (url.hash && text.split('#')[0] === reader.page.split('#')[0]) return null
  return text.replace(
    /[\s()<>]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
  )
}

/** Wikipedia's own MathML (2026) keeps the TeX in the element's `data-mw` JSON. */
function wikiTex(el: Element): string {
  const data = el.getAttribute('data-mw')
  if (!data) return ''
  try {
    const source = (JSON.parse(data) as { body?: { extsrc?: unknown } }).body?.extsrc
    return typeof source === 'string' ? source.trim() : ''
  } catch {
    return ''
  }
}

/**
 * A formula as its TeX source, or null for anything else: KaTeX, MathML with a TeX annotation,
 * Wikipedia's math (MathML with its TeX in `data-mw`, or hidden behind a picture) and MathJax 2's script tags. Asked
 * before the hidden check, since each keeps its source in something not displayed.
 */
function mathTex(el: Element): string | null {
  const name = el.localName
  if (name === 'script') {
    const type = el.getAttribute('type') ?? ''
    if (!type.startsWith('math/tex')) return null
    const tex = (el.textContent ?? '').trim()
    return !tex ? '' : type.includes('mode=display') ? ` $$${tex}$$ ` : `$${tex}$`
  }
  const isKatex = el.classList.contains('katex') || el.classList.contains('katex-display')
  const isWiki = el.classList.contains('mwe-math-element')
  if (name !== 'math' && !isKatex && !isWiki) return null
  const annotation = el.querySelector('annotation[encoding="application/x-tex"]')
  let tex = (annotation?.textContent ?? '').trim()
  if (!tex) tex = wikiTex(el)
  if (!tex && name === 'math') tex = (el.getAttribute('alttext') ?? '').trim()
  // MathML with no source at all still reads as its symbols.
  if (!tex && name === 'math') return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (!tex) return ''
  // Wikipedia wraps every formula in \displaystyle, which says nothing to a reader.
  tex = tex.replace(/^\{\\displaystyle\s*([\s\S]*)\}$/, '$1').trim()
  const display =
    el.getAttribute('display') === 'block' ||
    el.classList.contains('katex-display') ||
    el.classList.contains('mwe-math-element-block') ||
    el.closest('.katex-display') !== null
  return display ? ` $$${tex}$$ ` : `$${tex}$`
}

/** The inline markdown of a node: emphasis, code, formulas and links kept. */
function inline(node: Node, reader: Reader): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.nodeValue ?? '').replace(/\s+/g, ' ')
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const el = node as Element
  const tex = mathTex(el)
  if (tex !== null) return tex
  if (skipped(el, reader)) return ''
  if (el.localName === 'br') return ' '
  let inner = ''
  for (let child = el.firstChild; child; child = child.nextSibling) {
    const part = inline(child, reader)
    // Blocks inside inline content (a card-like link, say) must not run their words together.
    const block =
      child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((child as Element).localName)
    inner += block ? ` ${part} ` : part
  }
  const trimmed = inner.trim()
  if (!trimmed) return inner
  const lead = /^\s/.test(inner) ? ' ' : ''
  const tail = /\s$/.test(inner) ? ' ' : ''
  switch (el.localName) {
    case 'strong':
    case 'b':
      return `${lead}**${trimmed}**${tail}`
    case 'em':
    case 'i':
      return `${lead}*${trimmed}*${tail}`
    case 'code':
    case 'kbd':
    case 'samp': {
      const code = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!code) return ''
      const fence = code.includes('`') ? '``' : '`'
      return `${lead}${fence}${code}${fence}${tail}`
    }
    case 'a': {
      const url = linkUrl(el, reader)
      // Nested links are invalid markdown, so an inner one keeps its text only.
      if (!url || /\]\(https?:/.test(trimmed)) return inner
      return `${lead}[${trimmed.replace(/\s+/g, ' ')}](${url})${tail}`
    }
    default:
      return inner
  }
}

function table(el: Element, reader: Reader): string {
  const rows: string[][] = []
  for (const row of Array.from((el as HTMLTableElement).rows ?? [])) {
    if (rows.length >= TABLE_ROWS_MAX) break
    const cells = Array.from(row.cells).map((cell) =>
      inline(cell, reader).trim().replace(/\n/g, ' ').replace(/\|/g, '\\|')
    )
    if (cells.some(Boolean)) rows.push(cells)
  }
  if (rows.length === 0) return ''
  const width = Math.max(...rows.map((row) => row.length))
  const line = (row: string[]): string =>
    `| ${[...row, ...Array<string>(width - row.length).fill('')].join(' | ')} |`
  return [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n')
}

function push(out: string[], reader: Reader, text: string): void {
  if (reader.budget.left <= 0) return
  const value = text.replace(/[ \t]+$/gm, '')
  if (!value.trim()) return
  reader.budget.left -= value.length + 2
  out.push(value)
}

/** Parts gathered to be pushed again as one block are counted once. */
function refund(reader: Reader, parts: string[]): void {
  for (const part of parts) reader.budget.left += part.length + 2
}

/** An element's block children stand alone, and the inline runs between them are paragraphs. */
function children(el: Element, reader: Reader, out: string[], indent: string): void {
  let run = ''
  const flush = (): void => {
    const text = run.trim()
    run = ''
    if (text) push(out, reader, indent + text)
  }
  for (let child = el.firstChild; child && reader.budget.left > 0; child = child.nextSibling) {
    const element = child.nodeType === Node.ELEMENT_NODE ? (child as Element) : null
    if (element && BLOCK_TAGS.has(element.localName)) {
      flush()
      if (!skipped(element, reader)) blocks(element, reader, out, indent)
    } else {
      run += inline(child, reader)
    }
  }
  flush()
}

/** Block markdown for `el` and what it holds. */
function blocks(el: Element, reader: Reader, out: string[], indent: string): void {
  const tag = el.localName
  if (/^h[1-6]$/.test(tag)) {
    const heading = inline(el, reader).trim()
    if (heading) push(out, reader, `${indent}${'#'.repeat(Number(tag[1]))} ${heading}`)
    return
  }
  if (tag === 'pre') {
    const codeEl = el.querySelector('code') ?? el
    const language = /language-([\w+#.-]+)/.exec(codeEl.getAttribute('class') ?? '')?.[1] ?? ''
    const code = (codeEl.textContent ?? '').replace(/\s+$/, '')
    if (code.trim()) {
      const body = code.replace(/```/g, '``​`')
      push(out, reader, `${indent}\`\`\`${language}\n${body}\n${indent}\`\`\``)
    }
    return
  }
  if (tag === 'hr') {
    push(out, reader, `${indent}---`)
    return
  }
  if (tag === 'table') {
    push(out, reader, table(el, reader))
    return
  }
  if (tag === 'ul' || tag === 'ol') {
    // One block, items on consecutive lines, as a list is written.
    const items: string[] = []
    let n = 1
    for (let item = el.firstElementChild; item && reader.budget.left > 0;) {
      const next = item.nextElementSibling
      if (item.localName === 'li' && !skipped(item, reader)) {
        const marker = tag === 'ol' ? `${n++}. ` : '- '
        const parts: string[] = []
        children(item, reader, parts, '')
        if (parts.length > 0) {
          const pad = ' '.repeat(marker.length)
          items.push(indent + marker + parts.join('\n').split('\n').join(`\n${indent}${pad}`))
        }
      }
      item = next
    }
    refund(reader, items)
    push(out, reader, items.join('\n'))
    return
  }
  if (tag === 'blockquote') {
    const quoted: string[] = []
    children(el, reader, quoted, '')
    refund(reader, quoted)
    if (quoted.length > 0) {
      const lines = quoted.join('\n\n').split('\n')
      push(out, reader, lines.map((line) => `${indent}> ${line}`).join('\n'))
    }
    return
  }
  children(el, reader, out, indent)
}

function textLength(el: Element | null): number {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim().length
}

/** The page's main content: its one article, else its main element, else the body. */
function contentRoot(doc: Document): Element | null {
  const articles = Array.from(doc.querySelectorAll('article')).filter(
    (article) => textLength(article) > 200 && !article.parentElement?.closest('article')
  )
  if (articles.length === 1) return articles[0]
  for (const selector of ['main', '[role="main"]', '#content', '#main-content']) {
    const found = doc.querySelector(selector)
    if (found && textLength(found) > 200) return found
  }
  return doc.body
}

/** The page's links that the main content left out, as one compact list. */
function otherLinks(doc: Document, reader: Reader, kept: string): string {
  const lines: string[] = []
  const seen = new Set<string>()
  let left = LINKS_LIMIT
  for (const anchor of Array.from(doc.querySelectorAll('a[href]'))) {
    if (lines.length >= LINKS_MAX || left <= 0) break
    const url = linkUrl(anchor, reader)
    if (!url || seen.has(url) || kept.includes(`](${url})`)) continue
    if (anchor.closest('[hidden], [aria-hidden="true"], template, noscript')) continue
    // The same page in other languages: a long list that is never what the reader wants.
    if (anchor.hasAttribute('hreflang')) continue
    const text = (anchor.textContent || anchor.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text || text.length > 120) continue
    seen.add(url)
    const line = `- [${text.replace(/[[\]]/g, '\\$&')}](${url})`
    left -= line.length + 1
    if (left > 0) lines.push(line)
  }
  return lines.length > 0 ? `## Other links on this page\n\n${lines.join('\n')}` : ''
}

/** Cut between blocks, never inside a link. */
function capped(markdown: string): string {
  if (markdown.length <= PAGE_TEXT_LIMIT) return markdown
  const cut = markdown.lastIndexOf('\n\n', PAGE_TEXT_LIMIT)
  return `${markdown.slice(0, cut > 0 ? cut : PAGE_TEXT_LIMIT)}\n\n…`
}

/** The page at `url` as markdown. `parse` is the window's DOMParser, passed in for tests. */
export function htmlToMarkdown(
  html: string,
  url: string,
  parse: (html: string) => Document = (text) => new DOMParser().parseFromString(text, 'text/html')
): WebPageMarkdown {
  const doc = parse(html)
  const title = (doc.title || doc.querySelector('h1')?.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
  let base = url
  try {
    const declared = doc.querySelector('base[href]')?.getAttribute('href')
    if (declared) base = new URL(declared, url).href
  } catch {
    base = url
  }
  const root = contentRoot(doc)
  if (!root) return { title, markdown: '' }
  const reader: Reader = { root, base, page: url, budget: { left: PAGE_TEXT_LIMIT } }
  const out: string[] = []
  blocks(root, reader, out, '')
  let markdown = out.join('\n\n').trim()
  if (markdown.length < 200 && root !== doc.body && doc.body) {
    // The chosen root held little after all: read the whole body.
    const whole: string[] = []
    const bodyReader: Reader = { ...reader, root: doc.body, budget: { left: PAGE_TEXT_LIMIT } }
    blocks(doc.body, bodyReader, whole, '')
    markdown = whole.join('\n\n').trim()
  }
  markdown = capped(markdown)
  const others = otherLinks(doc, reader, markdown)
  return { title, markdown: others ? `${markdown}\n\n${others}` : markdown }
}
