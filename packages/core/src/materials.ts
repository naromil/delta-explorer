/* ---- Learning materials of one conversation ----
 * Files and folders the user dropped on a canvas or a chat (T77). Each belongs to the
 * conversation it was dropped on and is stored on its record; a new conversation starts with
 * none. The record holds only what the renderer may know: an id the host issued for the drop,
 * the name to show, and whether it is a file or a folder. The path stays with the host, which
 * resolves ids, so a record can never name something the user did not drag in.
 *
 * A single plain text file short enough is copied instead (T147; the user, 2026-12-22: "single plain
 * text files can be copies too so models won't read it each time. it's mostly folders and pdfs that
 * models may need to read each time"): its text goes with every request, and nothing is read again.
 */
import { buildCopiedFilesMessage } from './prompts'
import type { ProviderMessage } from './messages'

export interface MaterialRef {
  /** The host's id for the dropped item; requests carry it, never a path. */
  id: string
  /** What the chip shows and the assistant sees as the top-level entry. */
  name: string
  kind: 'file' | 'folder'
  /** What a short plain text file held when it was dropped; without it the host reads the item. */
  text?: string
}

/** The longest file that is copied, about 6,000 tokens: what one read of a longer one returns. */
export const MAX_COPIED_CHARS = 24_000
/** What the copies of one conversation hold together; a file past it is read where it is. */
export const MAX_COPIED_TOTAL_CHARS = 48_000

/** How many dropped items one conversation keeps; a further drop pushes out the oldest. */
export const MAX_MATERIALS = 12

const MAX_ID_CHARS = 64
const MAX_NAME_CHARS = 255

function isMaterialRef(value: unknown): value is MaterialRef {
  if (typeof value !== 'object' || value === null) return false
  const raw = value as Record<string, unknown>
  return (
    typeof raw.id === 'string' &&
    raw.id !== '' &&
    raw.id.length <= MAX_ID_CHARS &&
    typeof raw.name === 'string' &&
    raw.name !== '' &&
    raw.name.length <= MAX_NAME_CHARS &&
    (raw.kind === 'file' || raw.kind === 'folder')
  )
}

/** A stored or received list, kept to well-formed entries, one per id, at most `MAX_MATERIALS`. */
export function soundMaterials(value: unknown): MaterialRef[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const sound: MaterialRef[] = []
  for (const item of value) {
    if (!isMaterialRef(item) || seen.has(item.id)) continue
    seen.add(item.id)
    const copied = item.kind === 'file' && isCopiedText(item.text)
    sound.push({
      id: item.id,
      name: item.name,
      kind: item.kind,
      ...(copied ? { text: item.text } : {})
    })
  }
  return withinCopyLimit(sound.slice(-MAX_MATERIALS))
}

function isCopiedText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_COPIED_CHARS
}

/** The copies that fit together, oldest first; a file past the limit keeps its id and is read. */
function withinCopyLimit(list: MaterialRef[]): MaterialRef[] {
  let room = MAX_COPIED_TOTAL_CHARS
  return list.map((item) => {
    if (item.text === undefined) return item
    if (item.text.length <= room) {
      room -= item.text.length
      return item
    }
    return { id: item.id, name: item.name, kind: item.kind }
  })
}

/**
 * `list` with `added` at its end. An item dropped again moves to the end rather than showing
 * twice, and the oldest go once there are more than `MAX_MATERIALS`.
 */
export function withMaterials(
  list: readonly MaterialRef[],
  added: readonly MaterialRef[]
): MaterialRef[] {
  const addedIds = new Set(added.map((item) => item.id))
  return soundMaterials([...list.filter((item) => !addedIds.has(item.id)), ...added])
}

/** `list` without the item `id`. */
export function withoutMaterial(list: readonly MaterialRef[], id: string): MaterialRef[] {
  return list.filter((item) => item.id !== id)
}

/** The ids of what the host reads for a request, in the list's order: all but the copies. */
export function materialIds(list: readonly MaterialRef[] | undefined): string[] {
  return (list ?? []).flatMap((item) => (item.text === undefined ? [item.id] : []))
}

/**
 * `messages` with the copied files after the system prompt, kept when a long conversation is
 * trimmed. They stand first so that the prefix a provider caches stays the same from one question
 * to the next. Never stored in a turn.
 */
export function withCopiedFiles(
  messages: ProviderMessage[],
  list: readonly MaterialRef[] | undefined
): ProviderMessage[] {
  const files = (list ?? []).flatMap(({ name, text }) =>
    text === undefined ? [] : [{ name, text }]
  )
  if (files.length === 0) return messages
  const start = messages.findIndex((message) => message.role !== 'system')
  const at = start < 0 ? messages.length : start
  return [
    ...messages.slice(0, at),
    { role: 'user', content: buildCopiedFilesMessage(files), pinned: true },
    ...messages.slice(at)
  ]
}

/**
 * The question a drop asks by itself, so reading starts with no further step (#146): the
 * assistant says what the dropped files or folders hold, and the user goes on from there.
 */
export function dropQuestion(added: readonly MaterialRef[]): string {
  const names = added.map((item) => item.name)
  const listed =
    names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `What is in ${listed}?`
}
