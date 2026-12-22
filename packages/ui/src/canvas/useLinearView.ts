/**
 * What the linear canvas shows (T89): the main card, the branch switched on at each fork, the
 * cards the user opened in place or folded, and where each expanded term lies in its card, which the
 * layout needs to stand an expansion's title beside its term. `linearLayout` turns these into
 * rectangles; the cards the board draws carry those instead of their stored ones.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { CanvasCard } from '@delta/core/canvas'
import type { LinearItem, LinearLayout } from '@delta/core/linear-canvas'
import { LINEAR_DRAFT_ID, linearLayout } from '@delta/core/linear-canvas'
import {
  canvasChildren,
  choicesThrough,
  forkOf,
  isSideCard,
  mainThread,
  upstreamOf
} from '@delta/core/main-thread'
import { termPoint } from './board-helpers'

/** Where an expanded term lies in its card, from the card's top left corner. */
export interface TermAnchor {
  top: number
  bottom: number
  /** Where the line to its expansion starts: the middle of its longest line. */
  x: number
  y: number
  /** How far the card's text was scrolled when this was measured. */
  scrolled: number
}

export interface LinearView {
  layout: LinearLayout
  anchors: ReadonlyMap<string, TermAnchor>
  /** The card being read: the one the thread runs through. */
  mainId: string | null
  /** The cards on the plane, each at its place in the layout; cards not laid out are left out. */
  viewCards: CanvasCard[]
  itemOf: (id: string) => LinearItem | undefined
  /** Makes a card the main card, switching on every fork above it. */
  setMain: (id: string) => void
  /**
   * Ctrl+click: opens a title beside the thread in place, or closes it again; on a card of the
   * thread, shows or folds the titles beside it. A card on a layer behind is left alone.
   */
  toggleFold: (id: string) => void
  /** The card before or after the main card on the thread, if any. */
  threadStep: (direction: -1 | 1) => string | undefined
  /** ←/→: the older or newer branch at the main card's fork, or the first fork below it. */
  switchBranch: (direction: -1 | 1) => string | null
  /** Whether switching to this branch makes it the main card, rather than one further down. */
  leadsToMain: (id: string) => boolean
}

const SAME_PX = 1
const ANCHOR_PLACES = ['top', 'bottom', 'x', 'y', 'scrolled'] as const

/** The newest card a session could be read from, when nothing was chosen yet. */
function newestMain(cards: readonly CanvasCard[]): string | null {
  const card =
    cards.findLast((item) => item.kind === 'message' && !item.visual) ??
    cards.findLast((item) => item.kind !== 'expansion')
  return card?.id ?? null
}

/** The cards a card continues or expands from, nearest first. */
function cardsAbove(cards: readonly CanvasCard[], id: string): string[] {
  const chain: string[] = []
  let card = cards.find((item) => item.id === id)
  while (card) {
    const source = upstreamOf(card)
    if (source === undefined || source === id || chain.includes(source)) break
    chain.push(source)
    card = cards.find((item) => item.id === source)
  }
  return chain
}

export function useLinearView(
  cards: CanvasCard[],
  draft: { parentId?: string; w: number; h: number } | null,
  surfaceRef: RefObject<HTMLDivElement | null>,
  visuals: ReadonlySet<string>,
  room?: number
): LinearView {
  const [chosenMain, setChosenMain] = useState<string | null>(null)
  const [storedChoices, setChoices] = useState<Readonly<Record<string, string>>>({})
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [anchors, setAnchors] = useState<ReadonlyMap<string, TermAnchor>>(new Map())
  /*
   * Where reading goes on when the card read is taken away (deleted, or its asking undone): the
   * nearest card above it that is left, as that is what stands around the reader.
   */
  const [above, setAbove] = useState<readonly string[]>([])
  const has = (id: string): boolean => cards.some((card) => card.id === id)
  const chosenHere = chosenMain !== null && has(chosenMain)
  const mainId = chosenHere ? chosenMain : (above.find(has) ?? newestMain(cards))
  const aboveMain = useMemo(
    () => (mainId === null ? [] : cardsAbove(cards, mainId)),
    [cards, mainId]
  )
  if (chosenHere && aboveMain.join() !== above.join()) setAbove(aboveMain)

  // A card made the main card as it was asked is in the list a render later; every fork above it
  // is switched to it from then on, so stepping back up the thread comes down through it again.
  const choices = useMemo(
    () =>
      chosenMain !== null && cards.some((card) => card.id === chosenMain)
        ? choicesThrough(cards, chosenMain, storedChoices)
        : storedChoices,
    [cards, chosenMain, storedChoices]
  )

  const layout = useMemo(
    () => linearLayout({ cards, mainId, choices, opened, closed, visuals, anchors, draft, room }),
    [anchors, cards, choices, closed, draft, mainId, opened, room, visuals]
  )

  const viewCards = useMemo(
    () =>
      cards.flatMap((card) => {
        const item = layout.items.get(card.id)
        return item ? [{ ...card, rect: item.rect }] : []
      }),
    [cards, layout]
  )

  const cardsRef = useRef(cards)
  const layoutRef = useRef(layout)
  const mainRef = useRef(mainId)
  const choicesRef = useRef(choices)
  useLayoutEffect(() => {
    cardsRef.current = cards
    layoutRef.current = layout
    mainRef.current = mainId
    choicesRef.current = choices
  }, [cards, choices, layout, mainId])

  /*
   * Where each expansion's term lies in its card, measured once the cards are drawn: the layout
   * stands the expansion's title at that height, and an expansion that is the main card under it;
   * `CanvasLinks` starts the line there. A card easing to its width has its text at that width from
   * the first frame (`--card-width`), so this is right before the card has finished growing. A
   * card is measured again whenever its size changes, or its answer's: a visual's shorter step
   * moves the terms under it in a card that stays as tall.
   */
  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const hosts = new Map<string, HTMLElement>()
    for (const card of cards) {
      if (card.kind !== 'expansion' || layout.items.get(card.hostId)?.face !== 'full') continue
      const hostEl = surface.querySelector<HTMLElement>(
        `[data-canvas-card="${CSS.escape(card.hostId)}"] .canvas-card-surface`
      )
      if (hostEl) hosts.set(card.hostId, hostEl)
    }
    const measure = (): void => {
      const next = new Map<string, TermAnchor>()
      for (const card of cards) {
        if (card.kind !== 'expansion') continue
        const hostEl = hosts.get(card.hostId)
        const term = hostEl?.querySelector<HTMLElement>(
          `[data-canvas-terms~="${card.expansionId}"]`
        )
        // A term that is not laid out, in a card whose question is being edited, has no place.
        if (!hostEl || !term || term.getClientRects().length === 0) continue
        const box = hostEl.getBoundingClientRect()
        // A card landing is scaled for a moment.
        const scale = box.width > 0 ? box.width / hostEl.offsetWidth : 1
        const line = term.getBoundingClientRect()
        const point = termPoint(term)
        next.set(card.id, {
          top: (line.top - box.top) / scale,
          bottom: (line.bottom - box.top) / scale,
          x: (point.x - box.left) / scale,
          y: (point.y - box.top) / scale,
          scrolled: term.closest('.canvas-card-body')?.scrollTop ?? 0
        })
      }
      setAnchors((prev) => {
        const kept = new Map(prev)
        let changed = false
        for (const [id, anchor] of next) {
          const old = prev.get(id)
          if (old && ANCHOR_PLACES.every((at) => Math.abs(old[at] - anchor[at]) < SAME_PX)) continue
          kept.set(id, anchor)
          changed = true
        }
        return changed ? kept : prev
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const hostEl of hosts.values()) {
      observer.observe(hostEl)
      const content = hostEl.querySelector('.message-content')
      if (content) observer.observe(content)
    }
    return () => observer.disconnect()
  }, [cards, layout, surfaceRef])

  // The forks the thread passed through stay switched as they were read (the choices worked out
  // for the card read until now are kept), and every fork above the new main card is switched to it.
  const setMain = useCallback((id: string): void => {
    setChosenMain(id)
    setChoices(() => choicesThrough(cardsRef.current, id, choicesRef.current))
  }, [])

  const toggleFold = useCallback((id: string): void => {
    const item = layoutRef.current.items.get(id)
    if (!item || item.behind) return
    const having =
      (has: boolean) =>
      (set: ReadonlySet<string>): Set<string> => {
        const next = new Set(set)
        if (has) next.add(id)
        else next.delete(id)
        return next
      }
    if (item.role === 'main' || item.role === 'thread') {
      // With nothing beside it there is nothing to fold, and what comes later should show.
      if (!cardsRef.current.some((card) => isSideCard(card) && upstreamOf(card) === id)) return
      setClosed((set) => having(!set.has(id))(set))
      return
    }
    const open = item.face === 'title'
    setOpened(having(open))
    // A visual stands whole beside the card being read unless it was folded by hand.
    if (item.role === 'visual') setClosed(having(!open))
  }, [])

  const threadStep = useCallback((direction: -1 | 1): string | undefined => {
    const thread = layoutRef.current.thread.filter((id) => id !== LINEAR_DRAFT_ID)
    const main = mainRef.current
    const at = main === null ? -1 : thread.indexOf(main)
    if (at < 0) return thread.at(direction > 0 ? 0 : -1)
    return thread[at + direction]
  }, [])

  const switchBranch = useCallback(
    (direction: -1 | 1): string | null => {
      const all = cardsRef.current
      const main = mainRef.current
      if (main === null) return null
      const children = canvasChildren(all)
      const own = forkOf(children, all, main)
      if (own.length > 1) {
        const next = own[own.indexOf(main) + direction]
        if (next === undefined) return null
        setMain(next)
        return next
      }
      // No fork at the main card: the first one below it on the thread switches instead.
      const thread = mainThread(all, main, choicesRef.current, children)
      for (const id of thread.slice(thread.indexOf(main) + 1)) {
        const card = all.find((item) => item.id === id)
        const fork = forkOf(children, all, id)
        if (!card || isSideCard(card) || fork.length < 2) continue
        const next = fork[fork.indexOf(id) + direction]
        if (next === undefined) return null
        setChoices((prev) => choicesThrough(all, next, prev))
        return next
      }
      // The thread ends where only the model's explorations follow: → switches the first on.
      const last = thread.at(-1)
      const waiting = last === undefined ? [] : (children.successors.get(last) ?? [])
      if (last === undefined || waiting.length === 0) return null
      const next = direction > 0 ? waiting[0] : waiting[waiting.length - 1]
      setChoices((prev) => ({ ...prev, [last]: next }))
      return next
    },
    [setMain]
  )

  const leadsToMain = useCallback((id: string): boolean => {
    const main = mainRef.current
    if (main === null) return false
    return forkOf(canvasChildren(cardsRef.current), cardsRef.current, main).includes(id)
  }, [])

  const itemOf = useCallback((id: string) => layout.items.get(id), [layout])

  return {
    layout,
    anchors,
    mainId,
    viewCards,
    itemOf,
    setMain,
    toggleFold,
    threadStep,
    switchBranch,
    leadsToMain
  }
}
