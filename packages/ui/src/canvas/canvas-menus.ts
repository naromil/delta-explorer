import type { CanvasBoardKind, CanvasCard, CanvasLinkContext } from '@delta/core/canvas'
import { CARD_WIDTHS } from '@delta/core/canvas'
import type { ConversationMeta, ConversationTarget } from '@delta/core/conversation'
import { CONVERSATION_SOURCE_LABELS, conversationLabel } from '@delta/core/conversation'
import type { ContextMenuItem } from '../conversation/ContextMenu'
import { formatRelativeTime } from '../lib/format'
import type { CanvasNoun } from './canvas-state'

/** Others of the same kind in the history menu, newest first; search reaches the rest. */
const HISTORY_SAME_LIMIT = 8
/** Conversations of every other kind in the history menu, after those. */
const HISTORY_OTHERS_LIMIT = 4

/** Right-click menus, one list per thing on the plane. Each names the key that does the same. */

export function planeMenuItems(actions: {
  newSession: () => void
  addNote: (() => void) | null
  treeView: () => void
}): ContextMenuItem[] {
  return [
    { label: 'New session', shortcut: 'N', onSelect: actions.newSession },
    ...(actions.addNote ? [{ label: 'Add a note', shortcut: 'T', onSelect: actions.addNote }] : []),
    { label: 'Tree view', shortcut: '−', onSelect: actions.treeView }
  ]
}

export function cardMenuItems(
  card: CanvasCard,
  actions: {
    read: (() => void) | null
    ask: () => void
    note: () => void
    copy: () => void
    /** What Space and Ctrl+click do to this card, in words. */
    fold: { label: string; toggle: () => void } | null
    side: { side: 'left' | 'right'; toggle: () => void } | null
    /** Opens the list of widths; none for a card that has no presets. */
    width: (() => void) | null
    remove: () => void
  }
): ContextMenuItem[] {
  return [
    ...(actions.read ? [{ label: 'Read this', shortcut: 'Click', onSelect: actions.read }] : []),
    {
      label: card.kind === 'note' ? 'Ask about this' : 'Continue',
      shortcut: 'Enter',
      onSelect: actions.ask
    },
    { label: 'Add a note after this', shortcut: 'T', onSelect: actions.note },
    { label: 'Copy as markdown', shortcut: 'Ctrl+C', onSelect: actions.copy },
    ...(actions.fold
      ? [
          {
            label: actions.fold.label,
            shortcut: 'Space',
            onSelect: actions.fold.toggle
          }
        ]
      : []),
    ...(actions.side
      ? [
          {
            label: actions.side.side === 'right' ? 'Stand on the left' : 'Stand on the right',
            shortcut: actions.side.side === 'right' ? 'Shift+←' : 'Shift+→',
            onSelect: actions.side.toggle
          }
        ]
      : []),
    ...(actions.width
      ? [{ label: 'Width…', shortcut: 'Alt+Shift+←/→', onSelect: actions.width }]
      : []),
    { label: 'Delete', shortcut: 'Del', onSelect: actions.remove }
  ]
}

const WIDTH_NAMES: Readonly<Record<(typeof CARD_WIDTHS)[number], string>> = {
  720: 'Full',
  560: 'Wide',
  480: 'Medium',
  400: 'Narrow'
}

/** The widths a finished answer may take, narrowest first; it is not asked again. */
export function widthMenuItems(current: number, set: (w: number) => void): ContextMenuItem[] {
  return [...CARD_WIDTHS].reverse().map((w) => ({
    label: WIDTH_NAMES[w],
    ...(w === current ? { detail: 'as it is' } : {}),
    onSelect: () => set(w)
  }))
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
 * The title bar's history: a new one and the app's extras, search (always, on top), the newest
 * others of the same kind and the newest conversations of every other kind (opened through the
 * host), each capped so the menu stays short, then moving this one to the other board and
 * deleting it. Search reaches everything left out; where there is no search, all of the same
 * kind are listed. The app with both boards
 * has names of its own for them (`conversationLabel`, T100).
 */
export function historyMenuItems(
  sessions: ConversationMeta[],
  options: {
    canvasId: string
    noun: CanvasNoun
    board?: CanvasBoardKind
    extras: ContextMenuItem[]
    deletable: boolean
    newCanvas: () => void
    openCanvas: (id: string) => void
    openConversation: (target: ConversationTarget) => void
    openSearch?: () => void
    /** Only where the app has both boards. */
    moveToOtherBoard?: () => void
    deleteCanvas: () => void
  }
): ContextMenuItem[] {
  const { noun, board, openSearch, moveToOtherBoard } = options
  const newest = sessions
    .filter((item) => item.id !== options.canvasId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const ownKind = (item: ConversationMeta): boolean =>
    item.source === 'canvas' && item.board === board
  const same = newest.filter(ownKind)
  const others = newest.filter((item) => !ownKind(item))
  const labelOf = (item: ConversationMeta): string =>
    moveToOtherBoard ? conversationLabel(item) : CONVERSATION_SOURCE_LABELS[item.source]
  return [
    { label: `New ${noun}`, onSelect: options.newCanvas },
    ...options.extras,
    ...(openSearch
      ? [{ label: 'Search conversations…', shortcut: 'Ctrl+K', onSelect: openSearch }]
      : []),
    // Without search nothing else reaches the others of this kind, so they are all listed.
    ...(openSearch ? same.slice(0, HISTORY_SAME_LIMIT) : same).map((item) => ({
      label: item.title,
      detail: formatRelativeTime(item.updatedAt),
      onSelect: () => options.openCanvas(item.id)
    })),
    ...others.slice(0, HISTORY_OTHERS_LIMIT).map((item) => ({
      label: item.title,
      detail: `${labelOf(item)} · ${formatRelativeTime(item.updatedAt)}`,
      onSelect: () => options.openConversation({ id: item.id, source: item.source })
    })),
    ...(moveToOtherBoard && options.deletable
      ? [
          {
            label: board === 'free' ? 'Open as a chat' : 'Open as a canvas',
            onSelect: moveToOtherBoard
          }
        ]
      : []),
    ...(options.deletable ? [{ label: `Delete this ${noun}`, onSelect: options.deleteCanvas }] : [])
  ]
}
