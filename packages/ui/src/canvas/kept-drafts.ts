import { useCallback, useEffect, useRef } from 'react'
import type { AnswerLength } from '@delta/core/answer-length'
import type { Kept } from '../lib/kept'

/** What stands in the composer of the draft with `key`, not sent yet. */
export interface TypedQuestion {
  key: number
  question: string
  answerLength: AnswerLength | undefined
}

export interface KeptComposer<D> {
  draft: D
  typed: TypedQuestion
}

/**
 * What to keep of a board's composer: nothing when none is open, when it is blank, or when the text
 * was typed in an earlier one.
 */
export function composerToKeep<D extends { key: number }>(
  draft: D | null,
  typed: TypedQuestion | undefined
): KeptComposer<D> | null {
  if (!draft || typed?.key !== draft.key || typed.question.trim() === '') return null
  return { draft, typed }
}

/**
 * Keeps a board's open composer with what is typed in it while the board is away (`useKept`), and
 * returns what the composer reports its text to. A note needs none of this: clicking away saves it.
 */
export function useKeepComposer<D extends { key: number }>(
  draft: D | null,
  { restored, keep }: Kept<KeptComposer<D>>
): (typed: TypedQuestion) => void {
  const draftRef = useRef(draft)
  const typedRef = useRef(restored?.typed)

  const update = useCallback((): void => {
    keep(composerToKeep(draftRef.current, typedRef.current))
  }, [keep])

  useEffect(() => {
    draftRef.current = draft
    update()
  }, [draft, update])

  return useCallback(
    (typed: TypedQuestion): void => {
      typedRef.current = typed
      update()
    },
    [update]
  )
}
