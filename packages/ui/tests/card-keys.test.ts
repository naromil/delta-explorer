import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CanvasMessageCard } from '@delta/core/canvas'
import type { CardKeyState } from '../src/canvas/card-keys'
import { cardKeyAction } from '../src/canvas/card-keys'
import type { CanvasCardActions } from '../src/canvas/CanvasCardView'
import CanvasCardView from '../src/canvas/CanvasCardView'
import type { CanvasKeyboardActions } from '../src/canvas/useCanvasKeyboard'
import { handleKeyDown } from '../src/canvas/useCanvasKeyboard'

const DONE: CardKeyState = { answered: true, status: 'done', collapsed: false, editing: false }

function key(k: string, modifiers: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key: k,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    repeat: false,
    ...modifiers
  } as KeyboardEvent
}

describe('a focused card’s own keys', () => {
  it('regenerates a finished answer on Shift+R', () => {
    expect(cardKeyAction(key('R', { shiftKey: true }), DONE)).toBe('regenerate')
  })

  // Shift with Caps Lock on reads as a lower-case r.
  it('reads Shift+R the same with Caps Lock on', () => {
    expect(cardKeyAction(key('r', { shiftKey: true }), DONE)).toBe('regenerate')
  })

  it('leaves plain R to the board, where it picks the Answer tool', () => {
    expect(cardKeyAction(key('r'), DONE)).toBeNull()
  })

  // Only where the Regenerate button shows; otherwise Shift+R is taken and does nothing,
  // so it never switches the tool from under a card.
  it.each([
    ['while it answers', { status: 'streaming' }],
    ['when it failed (Retry is its button)', { status: 'failed' }],
    ['on a page card', { answered: false }],
    ['when it is collapsed', { collapsed: true }],
    ['while its question is being edited', { editing: true }]
  ] as const)('does not regenerate %s', (_, change) => {
    expect(cardKeyAction(key('R', { shiftKey: true }), { ...DONE, ...change })).toBe('swallow')
  })

  // A held key repeats: the first press regenerates (or asks), the rest must not.
  it('regenerates once when the key is held', () => {
    expect(cardKeyAction(key('R', { shiftKey: true, repeat: true }), DONE)).toBe('swallow')
  })

  it.each(['ctrlKey', 'metaKey', 'altKey'] as const)('leaves Shift+R with %s alone', (mod) => {
    expect(cardKeyAction(key('R', { shiftKey: true, [mod]: true }), DONE)).toBeNull()
  })

  it('still edits on E, and not while the answer is written', () => {
    expect(cardKeyAction(key('e'), DONE)).toBe('edit')
    expect(cardKeyAction(key('E'), { ...DONE, status: 'streaming' })).toBeNull()
  })

  // The card cancels the key it took, so the board's R (Answer tool) must not act on it too.
  it('keeps the board from choosing a tool on a key the card took', () => {
    const chooseTool = vi.fn()
    const actions = {
      selectedRef: { current: new Set() },
      chooseTool
    } as unknown as CanvasKeyboardActions
    handleKeyDown(
      { ...key('R', { shiftKey: true }), defaultPrevented: true } as KeyboardEvent,
      actions
    )
    expect(chooseTool).not.toHaveBeenCalled()
  })
})

describe('the Regenerate button', () => {
  const noop = (): void => undefined
  // Spelled out: a Proxy spreads to no props at all.
  const actions = Object.fromEntries(
    [
      'onStop',
      'onRegenerate',
      'onEdit',
      'onDelete',
      'onContinue',
      'onContextMenu',
      'onOpenExpansion',
      'onRefit',
      'onCardKeyDown',
      'onCardClick',
      'onCardMenu',
      'onGuidance'
    ].map((name) => [name, noop])
  ) as unknown as CanvasCardActions
  const card: CanvasMessageCard = {
    kind: 'message',
    id: 'c1',
    rect: { x: 0, y: 0, w: 600, h: 400 },
    userTurnId: 1,
    turnId: 2
  }

  function render(status: 'done' | 'streaming'): string {
    return renderToStaticMarkup(
      createElement(CanvasCardView, {
        ...actions,
        card,
        rect: card.rect,
        caption: 'What is entropy?',
        answer: 'An answer.',
        expansions: [],
        status,
        face: 'full',
        role: 'main',
        hidden: 0,
        over: false,
        behind: 0,
        movable: false,
        dragging: false,
        continuable: true,
        stackLevel: 1,
        pulsing: false,
        dimmed: false,
        selected: false,
        onPath: false,
        continued: false,
        pulseTermId: null
      })
    )
  }

  it('names its key, as the other card buttons do', () => {
    expect(render('done')).toContain('title="Regenerate (Shift+R)"')
  })

  it('is not offered while the answer is written', () => {
    expect(render('streaming')).not.toContain('Regenerate')
  })

  // T98: the body opens with the question before there is a title, so nothing is pushed down later.
  it.each(['done', 'streaming'] as const)('shows the question in the body (%s)', (status) => {
    expect(render(status)).toMatch(/canvas-card-question[^>]*><span>What is entropy\?/)
  })
})
