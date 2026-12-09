import { randomUUID } from 'crypto'
import { existsSync, readFileSync, realpathSync } from 'fs'
import { basename, isAbsolute, join } from 'path'
import { app } from 'electron'
import type { MaterialRef } from '@delta/core/materials'
import { lstatOrNull } from '../services/confined-path'
import { writeFileAtomicSync } from '../services/atomic-file'

/* ---- Dropped files and folders ----
 * Every file or folder the user drags onto a canvas or a chat is kept here under an id (T77).
 * Conversations store only the id, and a request names the ids of its conversation, so the
 * renderer never hands main a path to read: only something a real drop granted can be read.
 * The same path dropped again keeps its id, so the list stays as long as what was dropped.
 */

interface Grant {
  path: string
  kind: MaterialRef['kind']
  /**
   * The name it was dropped under, which the chip shows and the tools list it by, so the two
   * agree when what was dropped is a link to a file or folder of another name.
   */
  name?: string
}

/** The name a grant is shown and listed under. */
function grantName(grant: Grant): string {
  return grant.name || basename(grant.path) || grant.path
}

/** A request names at most this many items; more is not a request the app makes. */
export const MAX_REQUEST_MATERIALS = 32

export interface MaterialsGrants {
  /** Grants `path` (a drop's), or `null` when it is no readable file or folder. */
  grant: (path: string) => MaterialRef | null
  /** The paths of `ids`, in order, by their names; unknown ids are left out. */
  resolve: (ids: readonly string[]) => { name: string; path: string }[]
}

function readGrants(file: string): Map<string, Grant> {
  const grants = new Map<string, Grant>()
  if (!existsSync(file)) return grants
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as { items?: Record<string, unknown> }
    for (const [id, value] of Object.entries(raw.items ?? {})) {
      const grant = value as Partial<Grant> | null
      if (
        typeof grant?.path === 'string' &&
        isAbsolute(grant.path) &&
        (grant.kind === 'file' || grant.kind === 'folder')
      ) {
        grants.set(id, {
          path: grant.path,
          kind: grant.kind,
          ...(typeof grant.name === 'string' && grant.name !== '' ? { name: grant.name } : {})
        })
      }
    }
  } catch (err) {
    console.warn('Failed to read the dropped materials list:', err)
  }
  return grants
}

/** The grants kept in `file`; read once, written on each new grant. */
export function createMaterialsGrants(file: string): MaterialsGrants {
  let grants: Map<string, Grant> | null = null
  const all = (): Map<string, Grant> => (grants ??= readGrants(file))

  return {
    grant(path) {
      let real: string
      try {
        real = realpathSync(path)
      } catch {
        return null
      }
      const stats = lstatOrNull(real)
      const kind = stats?.isDirectory() ? 'folder' : stats?.isFile() ? 'file' : null
      if (!kind) return null
      const name = basename(path) || basename(real) || real
      const known = [...all()].find(([, grant]) => grant.path === real && grant.kind === kind)
      // Dropped again, under whatever name: it keeps the name it was granted under.
      if (known) return { id: known[0], name: grantName(known[1]), kind }
      const id = randomUUID()
      all().set(id, { path: real, kind, name })
      writeFileAtomicSync(file, JSON.stringify({ items: Object.fromEntries(all()) }, null, 2))
      return { id, name, kind }
    },
    resolve(ids) {
      const resolved: { name: string; path: string }[] = []
      for (const id of ids.slice(0, MAX_REQUEST_MATERIALS)) {
        const grant = all().get(id)
        if (grant) resolved.push({ name: grantName(grant), path: grant.path })
      }
      return resolved
    }
  }
}

let appGrants: MaterialsGrants | null = null

/** The app's grants, in the config folder beside the settings. */
export function materialsGrants(): MaterialsGrants {
  return (appGrants ??= createMaterialsGrants(
    join(app.getPath('userData'), 'config', 'materials.json')
  ))
}

/** The ids a stream request named, or none when it named something else. */
export function parseMaterialIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((id): id is string => typeof id === 'string' && id !== '' && id.length <= 64)
    .slice(0, MAX_REQUEST_MATERIALS)
}
