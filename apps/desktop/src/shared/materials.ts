import type { MaterialRef } from '@delta/core/materials'

/** What a file or folder dropped on a canvas or a chat became: the id main granted it (T77). */
export type MaterialsDropResult = { ok: true; item: MaterialRef } | { ok: false; error: string }
