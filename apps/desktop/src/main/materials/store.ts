import { readdirSync, realpathSync } from 'fs'
import { open, readFile } from 'fs/promises'
import { MAX_COPIED_CHARS } from '@delta/core/materials'
import type { Stats } from 'fs'
import { basename, join } from 'path'
import { confinePath, lstatOrNull, type ConfinedPath } from '../services/confined-path'

/* ---- Learning materials ----
 * The files and folders the user dropped on a conversation (notes, course files, books as
 * text), which the assistant may explore but never change. They are the top-level entries of a
 * root that holds nothing else. Paths come from a model, whose input can include untrusted
 * text, so each one is confined to its item; there is no write operation and no shell.
 * Hidden entries and symbolic links are invisible, and a file is text only if it reads as text.
 */

const MAX_LISTED_ENTRIES = 300
const DEFAULT_LIST_DEPTH = 2
const MAX_LIST_DEPTH = 8
/** What one read returns; a longer file is read in pages by line number. */
export const MAX_READ_CHARS = 24_000
const MAX_READABLE_BYTES = 16 * 1024 * 1024
const MAX_GREP_MATCHES = 100
const MAX_GREP_LINE_CHARS = 240
const MAX_GREP_FILES = 3_000
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024
const MAX_GREP_TOTAL_BYTES = 64 * 1024 * 1024
/** Large files a folder search names rather than reads. */
const MAX_SKIPPED_NAMED = 5
const BINARY_SNIFF_BYTES = 8_192
const MAX_FOUND_ENTRIES = 200
const MAX_FIND_PATTERN_CHARS = 200
/** A PDF or image is handed whole to the render window, so it has a ceiling. */
const MAX_VIEWABLE_BYTES = 64 * 1024 * 1024
const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}
const SKIPPED_DIRECTORIES = new Set(['node_modules', '__pycache__'])

/** A refusal worded for the model; anything else is an unexpected filesystem failure. */
export class MaterialsError extends Error {}

/** One file or folder the user dropped, as the tools see it: a top-level entry named `name`. */
export interface MaterialsItem {
  name: string
  absolute: string
  isDirectory: boolean
}

/**
 * What the tools may read: the files and folders dropped on one conversation, each a top-level
 * entry of a root that holds nothing else. Nothing beside them in their own folders is visible.
 */
export type MaterialsRoot = readonly MaterialsItem[]

/** A name not yet taken in `taken`: a second `notes` becomes `notes (2)`. */
function freeName(name: string, taken: Set<string>): string {
  let candidate = name
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`
  taken.add(candidate.toLowerCase())
  return candidate
}

/**
 * The items as the tools may use them, or `null` when none is still there. Each is resolved once,
 * so a dropped file or folder that is itself a link works while links inside it stay unfollowed.
 */
export function resolveMaterialsRoot(
  items: readonly { name: string; path: string }[]
): MaterialsRoot | null {
  const taken = new Set<string>()
  const root: MaterialsItem[] = []
  for (const item of items) {
    try {
      const absolute = realpathSync(item.path)
      const stats = lstatOrNull(absolute)
      if (!stats?.isDirectory() && !stats?.isFile()) continue
      // A name that could not be a path segment is shown by the file's own name instead.
      // eslint-disable-next-line no-control-regex
      const segment = /^[^/\\\x00-\x1f]+$/.test(item.name) && !/^\.\.?$/.test(item.name)
      const wanted = segment ? item.name : basename(absolute)
      root.push({ name: freeName(wanted, taken), absolute, isDirectory: stats.isDirectory() })
    } catch {
      // Gone or unreadable since the drop: the others still count.
    }
  }
  return root.length > 0 ? root : null
}

/* ---- Paths ---- */

/** A located path; `root` marks the top, which is no folder on disk but the list of items. */
type Located = ConfinedPath & { root?: true }

function refuse(message: string): MaterialsError {
  return new MaterialsError(message)
}

function locate(root: MaterialsRoot, input: string): Located {
  const normalized = input.trim().replaceAll('\\', '/')
  // eslint-disable-next-line no-control-regex
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) || /[\x00-\x1f]/.test(input)) {
    throw refuse(`Invalid path "${input}": use a path relative to the materials.`)
  }
  const segments = normalized.split('/').filter((part) => part !== '' && part !== '.')
  if (segments.includes('..')) throw refuse(`Invalid path "${input}": ".." is not allowed.`)
  if (segments.length === 0) return { absolute: '', relative: '', root: true }

  const [first, ...rest] = segments
  const item =
    root.find((entry) => entry.name === first) ??
    root.find((entry) => entry.name.toLowerCase() === first.toLowerCase())
  if (!item) throw refuse(`No such file or directory: ${segments.join('/')}`)
  if (rest.length === 0) return { absolute: item.absolute, relative: item.name }
  if (!item.isDirectory) throw refuse(`No such file or directory: ${segments.join('/')}`)
  const located = confinePath(item.absolute, rest.join('/'), 'the materials', refuse)
  if (located.relative.split('/').some(isHiddenName)) {
    throw refuse(`No such file or directory: ${item.name}/${located.relative}`)
  }
  return { absolute: located.absolute, relative: `${item.name}/${located.relative}` }
}

function isHiddenName(name: string): boolean {
  return name.startsWith('.') || SKIPPED_DIRECTORIES.has(name)
}

function statOrThrow(path: Located): Stats {
  const stats = lstatOrNull(path.absolute)
  if (!stats) throw new MaterialsError(`No such file or directory: ${path.relative || '.'}`)
  return stats
}

/** Whether `path` is a folder: the top always is. */
function isFolder(path: Located): boolean {
  return path.root === true || statOrThrow(path).isDirectory()
}

/* ---- Traversal ---- */

interface MaterialEntry {
  relative: string
  absolute: string
  isDirectory: boolean
  /** A directory at the depth limit: it has contents that were not listed. */
  unexplored?: boolean
}

/** Depth-first, sorted, lazy: a caller that stops early reads no further directories. */
function* walk(directory: ConfinedPath, depth: number): Generator<MaterialEntry> {
  let entries
  try {
    entries = readdirSync(directory.absolute, { withFileTypes: true })
  } catch {
    // An unreadable directory is skipped rather than failing the whole listing.
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (isHiddenName(entry.name)) continue
    const relative = directory.relative ? `${directory.relative}/${entry.name}` : entry.name
    const absolute = join(directory.absolute, entry.name)
    if (entry.isDirectory()) {
      yield { relative, absolute, isDirectory: true, unexplored: depth <= 1 }
      if (depth > 1) yield* walk({ absolute, relative }, depth - 1)
    } else if (entry.isFile()) {
      yield { relative, absolute, isDirectory: false }
    }
  }
}

/** `walk`, except that the top lists the dropped items (even one with a hidden name). */
function* walkFrom(
  root: MaterialsRoot,
  directory: Located,
  depth: number
): Generator<MaterialEntry> {
  if (!directory.root) {
    yield* walk(directory, depth)
    return
  }
  for (const item of root) {
    const relative = item.name
    if (item.isDirectory) {
      yield { relative, absolute: item.absolute, isDirectory: true, unexplored: depth <= 1 }
      if (depth > 1) yield* walk({ absolute: item.absolute, relative }, depth - 1)
    } else if (lstatOrNull(item.absolute)?.isFile()) {
      yield { relative, absolute: item.absolute, isDirectory: false }
    }
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/* ---- Operations ---- */

/** `ls -R` to a depth: directories end in `/`, files show their size. */
export function listMaterials(
  root: MaterialsRoot,
  path = '.',
  depth = DEFAULT_LIST_DEPTH,
  maxEntries = MAX_LISTED_ENTRIES
): string {
  const target = locate(root, path)
  if (!isFolder(target)) return target.relative
  const levels = Math.min(Math.max(Math.trunc(depth) || DEFAULT_LIST_DEPTH, 1), MAX_LIST_DEPTH)

  const lines: string[] = []
  for (const entry of walkFrom(root, target, levels)) {
    if (lines.length === maxEntries) {
      lines.push(`… listing truncated at ${maxEntries} entries; list a subdirectory for the rest`)
      break
    }
    if (entry.isDirectory) {
      lines.push(entry.unexplored ? `${entry.relative}/ …` : `${entry.relative}/`)
    } else {
      lines.push(`${entry.relative} (${formatSize(lstatOrNull(entry.absolute)?.size ?? 0)})`)
    }
  }
  return lines.length > 0 ? lines.join('\n') : '(empty)'
}

function looksBinary(sample: Buffer): boolean {
  return sample.includes(0)
}

async function sniffBinary(absolute: string): Promise<boolean> {
  const handle = await open(absolute, 'r')
  try {
    const sample = Buffer.alloc(BINARY_SNIFF_BYTES)
    const { bytesRead } = await handle.read(sample, 0, BINARY_SNIFF_BYTES, 0)
    return looksBinary(sample.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

/** What `materials_view` can show, by extension; everything else is text or unreadable. */
function viewableKind(
  relative: string
): { kind: 'pdf' } | { kind: 'image'; mediaType: string } | null {
  const extension = relative.slice(relative.lastIndexOf('.') + 1).toLowerCase()
  if (extension === 'pdf') return { kind: 'pdf' }
  const mediaType = IMAGE_MEDIA_TYPES[extension]
  return mediaType ? { kind: 'image', mediaType } : null
}

/** No encoding takes more than four bytes a character. */
const MAX_COPIED_BYTES = MAX_COPIED_CHARS * 4

/**
 * The text of a dropped file that goes with the conversation as a copy (T147): plain text, short
 * enough to send with every question. Null for anything else, which is read where it is.
 */
export async function copyableText(path: string): Promise<string | null> {
  if (viewableKind(basename(path))) return null
  try {
    const absolute = realpathSync(path)
    const stats = lstatOrNull(absolute)
    if (!stats?.isFile() || stats.size > MAX_COPIED_BYTES) return null
    const data = await readFile(absolute)
    if (data.length > MAX_COPIED_BYTES || looksBinary(data)) return null
    // Not UTF-8: sent as it is, it would be full of replacement marks.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    return text.trim() === '' || text.length > MAX_COPIED_CHARS ? null : text
  } catch {
    return null
  }
}

async function readTextLines(
  root: MaterialsRoot,
  path: string
): Promise<{ relative: string; lines: string[] }> {
  const target = locate(root, path)
  if (target.root) throw new MaterialsError('Not a file: .')
  const stats = statOrThrow(target)
  if (!stats.isFile()) throw new MaterialsError(`Not a file: ${target.relative || '.'}`)
  if (viewableKind(target.relative)) {
    throw new MaterialsError(
      `${target.relative} is not a text file; look at it with materials_view.`
    )
  }
  if (stats.size > MAX_READABLE_BYTES) {
    throw new MaterialsError(
      `${target.relative} is ${formatSize(stats.size)}, too large to read; search it with materials_grep on its path instead.`
    )
  }
  if (await sniffBinary(target.absolute)) {
    throw new MaterialsError(`${target.relative} is not a text file and cannot be read.`)
  }
  return {
    relative: target.relative,
    lines: (await readFile(target.absolute, 'utf-8')).split('\n')
  }
}

/**
 * Reads a text file from `startLine` (1-based): at most `lineCount` lines and `MAX_READ_CHARS`.
 */
export async function readMaterial(
  root: MaterialsRoot,
  path: string,
  startLine = 1,
  lineCount = Number.POSITIVE_INFINITY
): Promise<string> {
  const { relative, lines } = await readTextLines(root, path)
  const wanted = Math.max(Math.trunc(lineCount) || 1, 1)
  const first = Math.max(Math.trunc(startLine) || 1, 1)
  if (first > lines.length) {
    throw new MaterialsError(`${relative} has only ${lines.length} lines.`)
  }
  const page: string[] = []
  let used = 0
  for (let index = first - 1; index < lines.length; index++) {
    const line = lines[index]
    if (page.length === wanted || (page.length > 0 && used + line.length > MAX_READ_CHARS)) break
    // A single line longer than a page (minified text) is cut rather than refused.
    page.push(line.length > MAX_READ_CHARS ? `${line.slice(0, MAX_READ_CHARS)}…` : line)
    used += line.length + 1
  }
  const last = first + page.length - 1
  if (first === 1 && last === lines.length) return page.join('\n')
  const more = last < lines.length ? `; continue with start_line ${last + 1}` : ''
  return `${page.join('\n')}\n… lines ${first}-${last} of ${lines.length}${more}`
}

/** `wc`: how much a text file holds, so the model can decide how to read it. */
export async function countMaterial(root: MaterialsRoot, path: string): Promise<string> {
  const { relative, lines } = await readTextLines(root, path)
  const text = lines.join('\n')
  const words = text.split(/\s+/).filter((word) => word !== '').length
  return `${relative}: ${lines.length} lines, ${words} words, ${text.length} characters`
}

/** A glob as a regular expression: `*` and `?` stay inside a name, `**` crosses directories. */
function globToRegExp(pattern: string): RegExp {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*{2,}/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replaceAll('\u0000', '.*')
  return new RegExp(`^${source}$`, 'i')
}

/** `find -iname`: entries below `path` whose name, or whose path when the glob has a `/`, matches. */
export function findMaterials(root: MaterialsRoot, pattern: string, path = '.'): string {
  const glob = pattern.trim().replaceAll('\\', '/')
  if (glob === '') throw new MaterialsError('The pattern must not be empty.')
  if (glob.length > MAX_FIND_PATTERN_CHARS) throw new MaterialsError('The pattern is too long.')
  const target = locate(root, path)
  if (!isFolder(target)) throw new MaterialsError(`Not a directory: ${path}`)
  const matcher = globToRegExp(glob)
  const byPath = glob.includes('/')

  const lines: string[] = []
  for (const entry of walkFrom(root, target, Number.POSITIVE_INFINITY)) {
    const name = entry.relative.slice(entry.relative.lastIndexOf('/') + 1)
    if (!matcher.test(byPath ? entry.relative : name)) continue
    if (lines.length === MAX_FOUND_ENTRIES) {
      lines.push(
        `… results truncated at ${MAX_FOUND_ENTRIES} entries; narrow the pattern or the path`
      )
      break
    }
    lines.push(
      entry.isDirectory
        ? `${entry.relative}/`
        : `${entry.relative} (${formatSize(lstatOrNull(entry.absolute)?.size ?? 0)})`
    )
  }
  return lines.length > 0 ? lines.join('\n') : '(no matches)'
}

export type ViewableMaterial = { relative: string; data: Buffer } & (
  { kind: 'pdf' } | { kind: 'image'; mediaType: string }
)

/** The bytes of a PDF or image, for the render window; nothing else is handed out raw. */
export async function readViewableMaterial(
  root: MaterialsRoot,
  path: string
): Promise<ViewableMaterial> {
  const target = locate(root, path)
  if (target.root) throw new MaterialsError('Not a file: .')
  const stats = statOrThrow(target)
  if (!stats.isFile()) throw new MaterialsError(`Not a file: ${target.relative || '.'}`)
  const kind = viewableKind(target.relative)
  if (!kind) {
    throw new MaterialsError(
      `${target.relative} is not a PDF or a PNG, JPEG, WebP or GIF image; read text files with materials_cat.`
    )
  }
  if (stats.size > MAX_VIEWABLE_BYTES) {
    throw new MaterialsError(`${target.relative} is ${formatSize(stats.size)}, too large to open.`)
  }
  return { relative: target.relative, data: await readFile(target.absolute), ...kind }
}

function clipLine(line: string): string {
  const trimmed = line.trim()
  return trimmed.length > MAX_GREP_LINE_CHARS
    ? `${trimmed.slice(0, MAX_GREP_LINE_CHARS)}…`
    : trimmed
}

/**
 * Case-insensitive literal search: a model-written regex could hang the main process. Files are
 * read one at a time between awaits, and the scan has a budget, so a huge folder cannot stall it.
 */
export async function grepMaterials(
  root: MaterialsRoot,
  text: string,
  path = '.'
): Promise<string> {
  const needle = text.toLowerCase()
  if (needle.trim() === '') throw new MaterialsError('The search text must not be empty.')
  const target = locate(root, path)
  const folder = isFolder(target)
  const files: Iterable<MaterialEntry> = folder
    ? walkFrom(root, target, Number.POSITIVE_INFINITY)
    : [{ relative: target.relative, absolute: target.absolute, isDirectory: false }]

  // A file named by its path may be as large as the whole scan; a folder search skips large
  // files but names them, so a miss in a big book never reads as "not in the materials".
  const fileLimit = folder ? MAX_GREP_FILE_BYTES : MAX_GREP_TOTAL_BYTES
  const size = folder ? 0 : statOrThrow(target).size
  if (!folder && size > fileLimit) {
    throw new MaterialsError(`${target.relative} is ${formatSize(size)}, too large to search.`)
  }
  const matches: string[] = []
  const skipped: string[] = []
  let scanned = 0
  let bytes = 0
  for (const file of files) {
    if (file.isDirectory) continue
    const size = lstatOrNull(file.absolute)?.size ?? 0
    if (size > fileLimit) {
      skipped.push(`${file.relative} (${formatSize(size)})`)
      continue
    }
    if (scanned === MAX_GREP_FILES || bytes + size > MAX_GREP_TOTAL_BYTES) {
      matches.push(`… search stopped after ${scanned} files; search a subdirectory for the rest`)
      break
    }
    scanned++
    bytes += size
    let content: Buffer
    try {
      content = await readFile(file.absolute)
    } catch {
      continue
    }
    if (looksBinary(content.subarray(0, BINARY_SNIFF_BYTES))) continue
    for (const [index, line] of content.toString('utf-8').split('\n').entries()) {
      if (!line.toLowerCase().includes(needle)) continue
      if (matches.length === MAX_GREP_MATCHES) {
        matches.push(`… results truncated at ${MAX_GREP_MATCHES} matches; narrow the search`)
        return matches.join('\n')
      }
      matches.push(`${file.relative}:${index + 1}: ${clipLine(line)}`)
    }
  }
  if (matches.length === 0) matches.push('(no matches)')
  if (skipped.length > 0) {
    const named = skipped.slice(0, MAX_SKIPPED_NAMED).join(', ')
    const more =
      skipped.length > MAX_SKIPPED_NAMED ? ` and ${skipped.length - MAX_SKIPPED_NAMED} more` : ''
    matches.push(`… skipped ${named}${more}: too large for a folder search; search it by its path`)
  }
  return matches.join('\n')
}
