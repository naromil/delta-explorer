import type { CanvasCard, CanvasLinkContext } from '@delta/core/canvas'
import type { ConversationMeta, ConversationTarget } from '@delta/core/conversation'
import { CONVERSATION_SOURCE_LABELS } from '@delta/core/conversation'
import type { ContextMenuItem } from '../conversation/ContextMenu'
import { formatRelativeTime } from '../lib/format'

/** Other canvases in the history menu, newest first; search reaches the rest. */
const HISTORY_CANVAS_LIMIT = 8
/** Chats and look-ups in the history menu, after the canvases. */
const HISTORY_OTHERS_LIMIT = 4

/** Right-click menus, one list per thing on the plane. Each names the key that does the same. */

export function planeMenuItems(actions: {
  askHere: () => void
  noteHere: () => void
  selectEverything: () => void
  tidyUp: () => void
  showEverything: () => void
}): ContextMenuItem[] {
  return [
    { label: 'Ask here', shortcut: 'Double-click', onSelect: actions.askHere },
    { label: 'Note here', shortcut: 'T', onSelect: actions.noteHere },
    { label: 'Select everything', shortcut: 'Ctrl+A', onSelect: actions.selectEverything },
    { label: 'Tidy up the canvas', onSelect: actions.tidyUp },
    { label: 'Show everything', shortcut: '0', onSelect: actions.showEverything }
  ]
}

export function cardMenuItems(
  card: CanvasCard,
  actions: {
    ask: () => void
    duplicate: () => void
    copy: () => void
    collapse: () => void
    frame: () => void
    zoom: () => void
    remove: () => void
  }
): ContextMenuItem[] {
  return [
    { label: 'Ask about this', shortcut: 'A', onSelect: actions.ask },
    { label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: actions.duplicate },
    { label: 'Copy as markdown', shortcut: 'Ctrl+C', onSelect: actions.copy },
    ...(card.kind === 'note'
      ? []
      : [
          {
            label: card.collapsedFrom === undefined ? 'Collapse to title' : 'Expand',
            shortcut: '.',
            onSelect: actions.collapse
          }
        ]),
    { label: 'Put in a frame', shortcut: 'Ctrl+G', onSelect: actions.frame },
    { label: 'Zoom to this', shortcut: 'Z', onSelect: actions.zoom },
    { label: 'Delete', shortcut: 'Del', onSelect: actions.remove }
  ]
}

export function frameMenuItems(actions: {
  rename: () => void
  zoom: () => void
  selectInside: () => void
  duplicate: () => void
  remove: () => void
}): ContextMenuItem[] {
  return [
    { label: 'Rename', shortcut: 'F2', onSelect: actions.rename },
    { label: 'Zoom to this', shortcut: 'Z', onSelect: actions.zoom },
    { label: 'Select what is inside', onSelect: actions.selectInside },
    { label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: actions.duplicate },
    { label: 'Remove frame, keep cards', onSelect: actions.remove }
  ]
}

/** Only an answer's branch can receive context, and a note has no branch of its own to send. */
function linkContextItems(link: {
  context: CanvasLinkContext | undefined
  from: CanvasCard['kind'] | undefined
  to: CanvasCard['kind'] | undefined
  setContext: (context: CanvasLinkContext | undefined) => void
}): ContextMenuItem[] {
  if (link.to === undefined || link.to === 'note') return []
  const { context, setContext } = link
  const asNote = link.from === 'note'
  const items: ContextMenuItem[] = []
  if (context !== 'card') {
    items.push({
      label: asNote ? 'Send this note to the branch' : 'Send this card to the branch',
      onSelect: () => setContext('card')
    })
  }
  if (context !== 'branch' && !asNote) {
    items.push({ label: 'Send its whole branch', onSelect: () => setContext('branch') })
  }
  if (context) items.push({ label: 'Stop sending context', onSelect: () => setContext(undefined) })
  return items
}

export function linkMenuItems(actions: {
  label: () => void
  context: Parameters<typeof linkContextItems>[0]
  reverse: () => void
  goToStart: () => void
  goToEnd: () => void
  remove: () => void
}): ContextMenuItem[] {
  return [
    { label: 'Label', shortcut: 'Enter', onSelect: actions.label },
    ...linkContextItems(actions.context),
    { label: 'Reverse direction', onSelect: actions.reverse },
    { label: 'Go to the start', onSelect: actions.goToStart },
    { label: 'Go to the end', onSelect: actions.goToEnd },
    { label: 'Delete', shortcut: 'Del', onSelect: actions.remove }
  ]
}

/**
 * The title bar's history: a new canvas and the app's extras, search (always, on top), the newest
 * other canvases and the newest chats and look-ups (opened through the host), each capped so the
 * menu stays short, and deleting this canvas. Search reaches everything left out, canvases too;
 * where there is no search, every canvas is listed.
 */
export function historyMenuItems(
  sessions: ConversationMeta[],
  options: {
    canvasId: string
    extras: ContextMenuItem[]
    deletable: boolean
    newCanvas: () => void
    openCanvas: (id: string) => void
    openConversation: (target: ConversationTarget) => void
    openSearch?: () => void
    deleteCanvas: () => void
  }
): ContextMenuItem[] {
  const newest = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const canvases = newest.filter((item) => item.source === 'canvas' && item.id !== options.canvasId)
  const others = newest.filter((item) => item.source !== 'canvas')
  const { openSearch } = options
  return [
    { label: 'New canvas', onSelect: options.newCanvas },
    ...options.extras,
    ...(openSearch
      ? [{ label: 'Search conversations…', shortcut: 'Ctrl+K', onSelect: openSearch }]
      : []),
    // Without search nothing else reaches the other canvases, so they are all listed.
    ...(openSearch ? canvases.slice(0, HISTORY_CANVAS_LIMIT) : canvases).map((item) => ({
      label: item.title,
      detail: formatRelativeTime(item.updatedAt),
      onSelect: () => options.openCanvas(item.id)
    })),
    ...others.slice(0, HISTORY_OTHERS_LIMIT).map((item) => ({
      label: item.title,
      detail: `${CONVERSATION_SOURCE_LABELS[item.source]} · ${formatRelativeTime(item.updatedAt)}`,
      onSelect: () => options.openConversation({ id: item.id, source: item.source })
    })),
    ...(options.deletable ? [{ label: 'Delete this canvas', onSelect: options.deleteCanvas }] : [])
  ]
}
