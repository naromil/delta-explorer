import { useEffect, useMemo, useRef, useState } from 'react'
import { conversationLabel } from '@delta/core/conversation'
import type { ExpandedTerm, MappedConversation, TermPlace } from '@delta/core/expansion-map'
import { buildExpansionMap, filterExpansionMap } from '@delta/core/expansion-map'
import { formatRelativeTime } from '@delta/ui/lib/format'
import type { ConversationMeta, ConversationTarget } from '@delta/core/conversation'
import type { NoteReply, NoteVerdict } from '@delta/core/note-replies'
import { loadExploredConversations } from './load-explored'
import type { LoadProgress } from './load-explored'

/** Connections shown per direction; the rest are counted. */
const LINK_LIMIT = 8

interface ExploredViewProps {
  /** Opens the conversation, at the term when it is a chat or a look-up. */
  onOpenTerm: (place: TermPlace, label: string) => void
  /** Opens the conversation a note is in, at its passage where the find bar can show it. */
  onOpenNote: (target: ConversationTarget, passage: string) => void
}

const VERDICT_LABEL: Record<NoteVerdict, string> = {
  holds: 'Holds',
  partly: 'Partly',
  misses: 'Misses'
}

/** The words of a passage the find bar looks for: its start, short enough to stay on one line. */
function findWords(passage: string): string {
  const words = passage.split(/\s+/).slice(0, 8).join(' ')
  return words.length > 60 ? words.slice(0, 60) : words
}

/**
 * The daily dream's replies to the user's notes on highlights (T122, #188: "we show the new
 * replies in the Explored page"), unread ones first.
 */
function NoteReplies({
  replies,
  metas,
  onOpen
}: {
  replies: NoteReply[]
  metas: ReadonlyMap<string, ConversationMeta>
  onOpen: (reply: NoteReply, target: ConversationTarget) => void
}): React.JSX.Element | null {
  if (replies.length === 0) return null
  const unread = replies.filter((reply) => !reply.seenAt).length
  return (
    <section className="explored-notes" aria-label="Replies to your notes">
      <h2 className="explored-section-title">
        Replies to your notes
        {unread > 0 ? <span className="explored-notes-new">{unread} new</span> : null}
      </h2>
      <ul className="explored-list">
        {replies.map((reply) => {
          const meta = metas.get(reply.conversationId)
          return (
            <li key={reply.id} className={`explored-note${reply.seenAt ? '' : ' is-new'}`}>
              <p className="explored-note-passage">
                <span>{reply.passage}</span>
              </p>
              <p className="explored-note-own">{reply.note}</p>
              <div className="explored-note-reply">
                {reply.verdict ? (
                  <span className={`explored-note-verdict is-${reply.verdict}`}>
                    <span className="explored-note-verdict-mark" aria-hidden="true" />
                    {VERDICT_LABEL[reply.verdict]}
                  </span>
                ) : null}
                <p>{reply.reply}</p>
              </div>
              {meta ? (
                <button
                  type="button"
                  className="explored-place"
                  title="Open the conversation at this passage"
                  onClick={() =>
                    onOpen(reply, {
                      id: meta.id,
                      source: meta.source,
                      ...(meta.board ? { board: meta.board } : {})
                    })
                  }
                >
                  <span className="explored-place-title">{meta.title || reply.title}</span>
                  <span className="explored-place-meta">
                    {conversationLabel(meta)} · replied {formatRelativeTime(reply.at)}
                  </span>
                </button>
              ) : (
                <span className="explored-place-meta">
                  {reply.title} (deleted) · replied {formatRelativeTime(reply.at)}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function TermLinks({
  label,
  keys,
  terms,
  onFocus
}: {
  label: string
  keys: string[]
  terms: Map<string, ExpandedTerm>
  onFocus: (key: string) => void
}): React.JSX.Element | null {
  if (keys.length === 0) return null
  const shown = keys.slice(0, LINK_LIMIT)
  return (
    <div className="explored-links">
      <span className="explored-links-label">{label}</span>
      {shown.map((key) => (
        <button
          key={key}
          type="button"
          className="explored-chip"
          title="Show this term"
          onClick={() => onFocus(key)}
        >
          {terms.get(key)?.label ?? key}
        </button>
      ))}
      {keys.length > shown.length && (
        <span className="explored-links-more">+{keys.length - shown.length} more</span>
      )}
    </div>
  )
}

function expandedTimes(term: ExpandedTerm): string {
  const times = term.count === 1 ? 'Expanded once' : `Expanded ${term.count} times`
  return term.places.length > 1 ? `${times} in ${term.places.length} conversations` : times
}

/**
 * Every term the user expanded, across conversations: repeats first, where each was asked,
 * and which terms led to which. Read from the stored conversations whenever it opens.
 */
function ExploredView({ onOpenTerm, onOpenNote }: ExploredViewProps): React.JSX.Element {
  const [replies, setReplies] = useState<NoteReply[]>([])
  const [metas, setMetas] = useState<ReadonlyMap<string, ConversationMeta>>(new Map())

  useEffect(() => {
    let live = true
    const load = (): void => {
      void Promise.all([window.api.listNoteReplies(), window.api.listConversations()])
        .then(([list, all]) => {
          if (!live) return
          setReplies(list)
          setMetas(new Map(all.map((meta) => [meta.id, meta])))
        })
        .catch(() => {})
    }
    load()
    const stop = window.api.onNoteReplies(load)
    return () => {
      live = false
      stop()
    }
  }, [])

  const openNote = (reply: NoteReply, target: ConversationTarget): void => {
    if (!reply.seenAt) void window.api.markNoteRepliesSeen([reply.id]).catch(() => {})
    onOpenNote(target, findWords(reply.passage))
  }

  const [conversations, setConversations] = useState<MappedConversation[] | null>(null)
  const [progress, setProgress] = useState<LoadProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const itemRefs = useRef(new Map<string, HTMLLIElement>())
  const filterRef = useRef<HTMLInputElement>(null)

  /* Ctrl/Cmd+F goes to the filter, as it opens the find bar or the card search elsewhere. */
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return
      if (e.key.toLowerCase() !== 'f' || !filterRef.current) return
      // A dialog over the page (the conversation search) keeps its keys.
      if (document.activeElement?.closest('[aria-modal="true"]')) return
      e.preventDefault()
      filterRef.current.focus()
      filterRef.current.select()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    let cancelled = false
    loadExploredConversations(
      window.api,
      (next) => {
        if (!cancelled) setProgress(next)
      },
      () => cancelled
    )
      .then((loaded) => {
        if (!cancelled) setConversations(loaded)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not read your conversations.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const terms = useMemo(() => buildExpansionMap(conversations ?? []), [conversations])
  const byKey = useMemo(() => new Map(terms.map((term) => [term.key, term])), [terms])
  const shown = useMemo(() => filterExpansionMap(terms, query), [terms, query])
  const repeated = terms.filter((term) => term.count > 1).length

  useEffect(() => {
    if (focusedKey) itemRefs.current.get(focusedKey)?.scrollIntoView({ block: 'center' })
  }, [focusedKey])

  const focusTerm = (key: string): void => {
    if (!filterExpansionMap(terms, query).some((term) => term.key === key)) setQuery('')
    setFocusedKey(key)
  }

  const status = error
    ? null
    : conversations === null
      ? progress && progress.total > 0
        ? `Reading conversations… ${progress.read} of ${progress.total}`
        : 'Reading conversations…'
      : terms.length === 0
        ? null
        : `${terms.length} ${terms.length === 1 ? 'term' : 'terms'} · ${repeated} expanded more than once`

  return (
    <div className="view-shell">
      <div className="view-shell-header">
        <h1>Explored</h1>
        <p className="view-shell-subtitle">
          What the daily review wrote back to your notes, then every term you expanded across your
          conversations.
        </p>
      </div>
      <div className="view-shell-content">
        <NoteReplies replies={replies} metas={metas} onOpen={openNote} />
        {replies.length > 0 && terms.length > 0 ? (
          <h2 className="explored-section-title">Expanded terms</h2>
        ) : null}
        {terms.length > 0 && (
          <input
            ref={filterRef}
            type="text"
            className="field explored-filter"
            title="Filter terms (Ctrl+F)"
            placeholder="Filter terms"
            aria-label="Filter terms"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        )}
        {error && <p className="explored-error">{error}</p>}
        {status && (
          <p className="explored-status" aria-live="polite">
            {status}
          </p>
        )}
        {conversations !== null && terms.length === 0 && replies.length === 0 && !error && (
          <p className="view-empty-state">
            Nothing here yet. Select a word in an answer and press{' '}
            <kbd className="kbd">Ctrl/Cmd+E</kbd> to expand it, or{' '}
            <kbd className="kbd">Ctrl/Cmd+H</kbd> to highlight it with a note; the daily review
            replies to notes here.
          </p>
        )}
        {terms.length > 0 && shown.length === 0 && (
          <p className="view-empty-state">No term matches “{query.trim()}”.</p>
        )}
        <ul className="explored-list">
          {shown.map((term) => (
            <li
              key={term.key}
              ref={(el) => {
                if (el) itemRefs.current.set(term.key, el)
                else itemRefs.current.delete(term.key)
              }}
              className={`explored-term${term.key === focusedKey ? ' is-focused' : ''}`}
            >
              <div className="explored-term-head">
                <span className="explored-term-label">{term.label}</span>
                <span className={`explored-term-count${term.count > 1 ? ' is-repeat' : ''}`}>
                  {expandedTimes(term)}
                </span>
              </div>
              <div className="explored-places">
                {term.places.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="explored-place"
                    title={
                      place.source === 'canvas'
                        ? 'Open it at the term’s card'
                        : 'Open this conversation at the term'
                    }
                    onClick={() => onOpenTerm(place, term.label)}
                  >
                    <span className="explored-place-title">{place.title}</span>
                    <span className="explored-place-meta">
                      {conversationLabel(place)} · {formatRelativeTime(place.updatedAt)}
                      {place.count > 1 ? ` · ×${place.count}` : ''}
                    </span>
                  </button>
                ))}
              </div>
              <TermLinks label="Led to" keys={term.ledTo} terms={byKey} onFocus={focusTerm} />
              <TermLinks label="Came from" keys={term.cameFrom} terms={byKey} onFocus={focusTerm} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export default ExploredView
