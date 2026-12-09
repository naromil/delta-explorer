/* ---- Learning materials of one conversation ----
 * Files and folders the user dropped on a canvas or a chat (T77). Each belongs to the
 * conversation it was dropped on and is stored on its record; a new conversation starts with
 * none. The record holds only what the renderer may know: an id the host issued for the drop,
 * the name to show, and whether it is a file or a folder. The path stays with the host, which
 * resolves ids, so a record can never name something the user did not drag in.
 */

export interface MaterialRef {
  /** The host's id for the dropped item; requests carry it, never a path. */
  id: string
  /** What the chip shows and the assistant sees as the top-level entry. */
  name: string
  kind: 'file' | 'folder'
}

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
    sound.push({ id: item.id, name: item.name, kind: item.kind })
  }
  return sound.slice(-MAX_MATERIALS)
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

/** The ids a request carries, in the list's order. */
export function materialIds(list: readonly MaterialRef[] | undefined): string[] {
  return (list ?? []).map((item) => item.id)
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
