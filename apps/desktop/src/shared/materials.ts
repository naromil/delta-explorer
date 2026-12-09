/** What a file or folder dropped on the canvas or the chat box did; `kind` says what it names. */
export type MaterialsDropResult =
  { ok: true; path: string; kind: 'file' | 'folder' } | { ok: false; error: string }
