import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CanvasMessageCard } from '@delta/core/canvas'
import type { CardKeyState } from '../src/canvas/card-keys'
import { cardKeyAction } from '../src/canvas/card-keys'
import type { CanvasCardActions } from '../src/canvas/CanvasCardView'
import CanvasCardView from '../src/canvas/CanvasCardView'

const DONE: CardKeyState = { answered: true, status: 'done', collapsed: false }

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
  it('still edits on E, and not while the answer is written', () => {
    expect(cardKeyAction(key('e'), DONE)).toBe('edit')
    expect(cardKeyAction(key('E'), { ...DONE, status: 'streaming' })).toBeNull()
  })

  // Regenerate went (T105): asking again goes through the question.
  it('has no key that replaces an answer outright', () => {
    expect(cardKeyAction(key('R', { shiftKey: true }), DONE)).toBeNull()
  })
})

describe('a card’s title bar and question', () => {
  const noop = (): void => undefined
  // Spelled out: a Proxy spreads to no props at all.
  const actions = Object.fromEntries(
    [
      'onStop',
      'onRetry',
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

  function render(status: 'done' | 'streaming', title?: string): string {
    return renderToStaticMarkup(
      createElement(CanvasCardView, {
        ...actions,
        card,
        rect: card.rect,
        caption: 'What is entropy?',
        answer: 'An answer.',
        title,
        expansions: [],
        status,
        face: 'full',
        drawAhead: false,
        role: 'main',
        hidden: 0,
        over: false,
        behind: 0,
        movable: false,
        dragging: false,
        continuable: true,
        questionWaiting: false,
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

  it('offers Edit and resend, and no Regenerate', () => {
    expect(render('done')).toContain('title="Edit and resend (E)"')
    expect(render('done')).not.toContain('Regenerate')
  })

  it('names the answer on hover once it has a title, not the question', () => {
    expect(render('done', 'Entropy counts arrangements')).toContain(
      '<span title="Entropy counts arrangements">'
    )
  })

  // T98: the body opens with the question before there is a title, so nothing is pushed down later.
  it.each(['done', 'streaming'] as const)('shows the question in the body (%s)', (status) => {
    expect(render(status)).toMatch(/canvas-card-question[^>]*><span>What is entropy\?/)
  })
})
