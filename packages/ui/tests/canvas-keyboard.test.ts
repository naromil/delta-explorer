import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CanvasKeyboardActions } from '../src/canvas/useCanvasKeyboard'
import { handleKeyDown } from '../src/canvas/useCanvasKeyboard'

/** Every action is a spy, so a test only names the keys it cares about. */
function actionsWith(selected: string[] = []): CanvasKeyboardActions {
  const refs = {
    selectedRef: { current: new Set(selected) },
    linksRef: { current: [] },
    framesRef: { current: [] },
    viewportRef: { current: { x: 0, y: 0, zoom: 1 } },
    clearGesture: null,
    closeHelp: null,
    cancelPlacing: null,
    cancelDraft: null,
    resetTool: null,
    leaveReading: null
  }
  return new Proxy(refs as unknown as CanvasKeyboardActions, {
    get: (target, name, receiver) => {
      if (!(name in target)) Reflect.set(target, name, vi.fn(), receiver)
      return Reflect.get(target, name, receiver)
    }
  })
}

function press(
  key: string,
  actions: CanvasKeyboardActions,
  modifiers: { altKey?: boolean; shiftKey?: boolean } = {}
): KeyboardEvent {
  const e = {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
    defaultPrevented: false,
    target: new (globalThis.Element as unknown as new () => Element)(),
    preventDefault: vi.fn()
  } as unknown as KeyboardEvent
  handleKeyDown(e, actions)
  return e
}

describe('canvas keys', () => {
  beforeAll(() => {
    class FakeElement {
      closest(): null {
        return null
      }
    }
    vi.stubGlobal('Element', FakeElement)
    vi.stubGlobal('HTMLElement', FakeElement)
  })

  // Focus moves into a text field before the key has finished, so unless its default is
  // cancelled the letter is typed into that field.
  it.each([
    ['o', [], 'toggleOutline'],
    ['n', [], 'newSession'],
    ['a', ['card'], 'askAboutSelection'],
    ['Enter', [], 'compose']
  ] as const)('%s opens its text field without typing into it', (key, selected, action) => {
    const actions = actionsWith([...selected])
    const e = press(key, actions)
    expect(actions[action]).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalled()
  })

  it('L turns reading mode on and off, with or without a selection, never Ctrl+L', () => {
    const actions = actionsWith()
    const e = press('l', actions)
    expect(actions.toggleReading).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalled()
    const selected = actionsWith(['card'])
    press('L', selected)
    expect(selected.toggleReading).toHaveBeenCalledOnce()
    const ctrl = actionsWith()
    handleKeyDown(
      { ...press('Shift', ctrl), key: 'l', ctrlKey: true } as unknown as KeyboardEvent,
      ctrl
    )
    expect(ctrl.toggleReading).not.toHaveBeenCalled()
  })

  it('leaves a key alone when it is being typed into a field', () => {
    const actions = actionsWith()
    const field = new (globalThis.HTMLElement as unknown as new () => HTMLElement)()
    Object.assign(field, { isContentEditable: false, tagName: 'INPUT' })
    const e = {
      key: 'o',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      target: field,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    handleKeyDown(e, actions)
    expect(actions.toggleOutline).not.toHaveBeenCalled()
    expect(e.preventDefault).not.toHaveBeenCalled()
  })

  it('resizes the selection with Alt+Shift+arrows, and keeps Alt+arrows for the view history', () => {
    const actions = actionsWith(['card'])
    const e = press('ArrowRight', actions, { altKey: true, shiftKey: true })
    expect(actions.resizeSelection).toHaveBeenCalledWith('right')
    expect(e.preventDefault).toHaveBeenCalled()
    press('ArrowUp', actions, { altKey: true, shiftKey: true })
    expect(actions.resizeSelection).toHaveBeenLastCalledWith('top')
    press('ArrowLeft', actions, { altKey: true })
    expect(actions.travelViewHistory).toHaveBeenCalledWith('back')
    expect(actions.resizeSelection).toHaveBeenCalledTimes(2)
  })

  it('has nothing to resize with no selection', () => {
    const actions = actionsWith()
    const e = press('ArrowDown', actions, { altKey: true, shiftKey: true })
    expect(actions.resizeSelection).not.toHaveBeenCalled()
    expect(e.preventDefault).not.toHaveBeenCalled()
  })

  it('leaves Escape to the IME while text is being composed', () => {
    const actions = actionsWith(['card'])
    const e = {
      key: 'Escape',
      isComposing: true,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      target: new (globalThis.Element as unknown as new () => Element)(),
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    handleKeyDown(e, actions)
    expect(actions.clearSelection).not.toHaveBeenCalled()
    press('Escape', actions)
    expect(actions.clearSelection).toHaveBeenCalledOnce()
  })

  // An Escape something else already took (a menu, a field) is not the board's.
  it('leaves an Escape something else already took', () => {
    const actions = actionsWith(['card'])
    const e = {
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: true,
      target: new (globalThis.Element as unknown as new () => Element)(),
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    handleKeyDown(e, actions)
    expect(actions.clearSelection).not.toHaveBeenCalled()
    expect(actions.escapeIdle).not.toHaveBeenCalled()
  })

  /** Escape on a focused card (the card itself, not a field in it). */
  function escapeOnCard(id: string, actions: CanvasKeyboardActions): KeyboardEvent {
    const card = new (globalThis.Element as unknown as new () => Element)()
    Object.assign(card, {
      getAttribute: (name: string) => (name === 'data-canvas-card' ? id : null)
    })
    const e = {
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target: card,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    handleKeyDown(e, actions)
    return e
  }

  // As in chat, Escape stops the focused answer while it is written, before it clears the selection.
  it('stops the focused card while it answers', () => {
    const actions = actionsWith(['card'])
    vi.mocked(actions.stopAnswer!).mockReturnValue(true)
    const e = escapeOnCard('card', actions)
    expect(actions.stopAnswer).toHaveBeenCalledWith('card')
    expect(e.preventDefault).toHaveBeenCalled()
    expect(actions.clearSelection).not.toHaveBeenCalled()
  })

  // Reading mode (T81): Esc brings the aside cards back first, the selection stays.
  it('leaves reading mode before it clears the selection, after stopping an answer', () => {
    const actions = actionsWith(['card'])
    const leave = vi.fn()
    Object.assign(actions, { leaveReading: leave })
    vi.mocked(actions.stopAnswer!).mockReturnValue(false)
    escapeOnCard('card', actions)
    expect(leave).toHaveBeenCalledOnce()
    expect(actions.clearSelection).not.toHaveBeenCalled()
    vi.mocked(actions.stopAnswer!).mockReturnValue(true)
    escapeOnCard('card', actions)
    expect(leave).toHaveBeenCalledOnce()
  })

  it('clears the selection when the focused card is not answering', () => {
    const actions = actionsWith(['card'])
    vi.mocked(actions.stopAnswer!).mockReturnValue(false)
    escapeOnCard('card', actions)
    expect(actions.clearSelection).toHaveBeenCalledOnce()
  })

  // The shortcut list, a drag or a placement opened over a streaming card is let go first;
  // the answer keeps going.
  it.each(['clearGesture', 'closeHelp', 'cancelPlacing', 'cancelDraft'] as const)(
    'lets %s go before it stops an answer',
    (name) => {
      const actions = actionsWith(['card'])
      const cancel = vi.fn()
      Object.assign(actions, { [name]: cancel })
      vi.mocked(actions.stopAnswer!).mockReturnValue(true)
      escapeOnCard('card', actions)
      expect(cancel).toHaveBeenCalledOnce()
      expect(actions.stopAnswer).not.toHaveBeenCalled()
    }
  )

  // The browser would also send a contextmenu event for the key; cancelling the key stops it.
  it.each([
    ['ContextMenu', false],
    ['F10', true]
  ] as const)('%s (Shift: %s) opens the right-click menu from the keyboard', (key, shiftKey) => {
    const actions = actionsWith(['card'])
    const e = press(key, actions, { shiftKey })
    expect(actions.openMenu).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalled()
    expect(actions.chooseTool).not.toHaveBeenCalled()
  })

  it('opens no menu for F10 alone, or for the Menu key in a text field', () => {
    const actions = actionsWith()
    press('F10', actions)
    const field = new (globalThis.HTMLElement as unknown as new () => HTMLElement)()
    Object.assign(field, { isContentEditable: false, tagName: 'INPUT' })
    const e = {
      key: 'ContextMenu',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target: field,
      preventDefault: vi.fn()
    } as unknown as KeyboardEvent
    handleKeyDown(e, actions)
    expect(actions.openMenu).not.toHaveBeenCalled()
    expect(e.preventDefault).not.toHaveBeenCalled()
  })
})
