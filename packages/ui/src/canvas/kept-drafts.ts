import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AnswerLength } from '@delta/core/answer-length'
import type { ImageAttachment } from '@delta/core/attachments'
import type { Kept } from '../lib/kept'
import { useKept } from '../lib/kept'

/** What stands in the composer of the draft with `key`, not sent yet. */
export interface TypedQuestion {
  key: number
  question: string
  answerLength: AnswerLength | undefined
  /** The pictures that go with it (T147). */
  pictures?: ImageAttachment[]
}

export interface KeptComposer<D> {
  draft: D
  typed: TypedQuestion
}

/**
 * What to keep of a board's composer: nothing when none is open, when it is blank and holds no
 * picture, or when the text was typed in an earlier one.
 */
export function composerToKeep<D extends { key: number }>(
  draft: D | null,
  typed: TypedQuestion | undefined
): KeptComposer<D> | null {
  if (!draft || typed?.key !== draft.key) return null
  if (typed.question.trim() === '' && !typed.pictures?.length) return null
  return { draft, typed }
}

/**
 * Keeps a board's open composer with what is typed in it while the board is away (`useKept`).
 * A note needs none of this: clicking away saves it.
 */
export function useKeepComposer<D extends { key: number }>(
  draft: D | null,
  { restored, keep }: Kept<KeptComposer<D>>
): {
  /** What the composer reports its text to. */
  onTyped: (typed: TypedQuestion) => void
  /** Whether something is typed in it, or a picture waits in it. */
  hasText: () => boolean
} {
  const draftRef = useRef(draft)
  const typedRef = useRef(restored?.typed)

  const update = useCallback((): void => {
    keep(composerToKeep(draftRef.current, typedRef.current))
  }, [keep])

  useEffect(() => {
    draftRef.current = draft
    update()
  }, [draft, update])

  const onTyped = useCallback(
    (typed: TypedQuestion): void => {
      typedRef.current = typed
      update()
    },
    [update]
  )
  const hasText = useCallback(
    (): boolean => composerToKeep(draftRef.current, typedRef.current) !== null,
    []
  )
  return { onTyped, hasText }
}

/** Chat's composers: the one open, and those left half written on the cards they continue. */
export interface KeptComposers<D> {
  open: KeptComposer<D> | null
  waiting: readonly KeptComposer<D>[]
}

type Continuing = { key: number; parentId?: string }

/** One question waits at a card (or for a new session, which continues none): the latest. */
export function withWaiting<D extends Continuing>(
  waiting: readonly KeptComposer<D>[],
  item: KeptComposer<D> | null
): readonly KeptComposer<D>[] {
  if (!item) return waiting
  return [...waiting.filter(({ draft }) => draft.parentId !== item.draft.parentId), item]
}

export interface Composers<D> {
  /** The composer on the board. */
  draft: D | null
  /** The same, right after `leave` or `close` too. */
  draftRef: React.RefObject<D | null>
  setDraft: React.Dispatch<React.SetStateAction<D | null>>
  /** Sent or cancelled: what was typed in it is done with. */
  close: () => void
  /** The reader went elsewhere: a question begun in it waits at the card it continues. */
  leave: () => void
  /** Puts the question waiting at that card (none: for a new session) back on the board, if any. */
  resume: (parentId: string | undefined) => boolean
  /** A key no composer of this board has had. */
  nextKey: () => number
  /** Whether something is typed in the open composer. */
  hasText: () => boolean
  /** What the open composer starts with. */
  typed: TypedQuestion | undefined
  onTyped: (typed: TypedQuestion) => void
  /** The cards a question waits at. */
  waitingAt: ReadonlySet<string>
}

/**
 * Chat's composer, whose text is only ever dropped by sending or cancelling it. Going to another
 * card, or asking something else, leaves a question begun waiting at the card it continues, and
 * continuing that card again brings it back. All of them are kept while the board is away.
 */
export function useComposers<D extends Continuing>(conversationId: string): Composers<D> {
  const { restored, keep } = useKept<KeptComposers<D>>(`composers:${conversationId}`)
  const [draft, setDraft] = useState<D | null>(restored?.open?.draft ?? null)
  const [typed, setTyped] = useState(restored?.open?.typed)
  const [waiting, setWaiting] = useState<readonly KeptComposer<D>[]>(restored?.waiting ?? [])
  const draftRef = useRef(draft)
  const typedRef = useRef(typed)
  const waitingRef = useRef(waiting)
  const lastKeyRef = useRef(Math.max(0, draft?.key ?? 0, ...waiting.map((item) => item.draft.key)))

  const update = useCallback((): void => {
    const open = composerToKeep(draftRef.current, typedRef.current)
    keep(open || waitingRef.current.length > 0 ? { open, waiting: waitingRef.current } : null)
  }, [keep])

  useEffect(() => {
    draftRef.current = draft
    update()
  }, [draft, update])

  const put = useCallback(
    (nextDraft: D | null, nextWaiting: readonly KeptComposer<D>[]): void => {
      draftRef.current = nextDraft
      waitingRef.current = nextWaiting
      setDraft(nextDraft)
      setWaiting(nextWaiting)
      update()
    },
    [update]
  )

  const close = useCallback((): void => put(null, waitingRef.current), [put])
  const leave = useCallback(
    (): void =>
      put(
        null,
        withWaiting(waitingRef.current, composerToKeep(draftRef.current, typedRef.current))
      ),
    [put]
  )
  const resume = useCallback(
    (parentId: string | undefined): boolean => {
      const found = waitingRef.current.find((item) => item.draft.parentId === parentId)
      if (!found) return false
      typedRef.current = found.typed
      setTyped(found.typed)
      put(
        found.draft,
        waitingRef.current.filter((item) => item !== found)
      )
      return true
    },
    [put]
  )
  const nextKey = useCallback((): number => ++lastKeyRef.current, [])
  const hasText = useCallback(
    (): boolean => composerToKeep(draftRef.current, typedRef.current) !== null,
    []
  )
  const onTyped = useCallback(
    (next: TypedQuestion): void => {
      typedRef.current = next
      update()
    },
    [update]
  )
  const waitingAt = useMemo(
    () => new Set(waiting.flatMap((item) => item.draft.parentId ?? [])),
    [waiting]
  )

  return {
    draft,
    draftRef,
    setDraft,
    close,
    leave,
    resume,
    nextKey,
    hasText,
    typed: typed?.key === draft?.key ? typed : undefined,
    onTyped,
    waitingAt
  }
}
