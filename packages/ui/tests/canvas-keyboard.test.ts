import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CanvasKeyboardActions } from '../src/canvas/useCanvasKeyboard'
import { handleKeyDown } from '../src/canvas/useCanvasKeyboard'

/** Every action is a spy, so a test only names the keys it cares about. */
function actionsWith(selected: string[] = []): CanvasKeyboardActions {
  const refs = {
    selectedRef: { current: new Set(selected) },
    linksRef: { current: [] },
    closeHelp: null,
    cancelDrag: null,
    closeTree: null,
    cancelPicking: null,
    cancelDraft: null,
    startTyping: null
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
  modifiers: { altKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean } = {}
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
    ['t', [], 'addNote'],
    ['Enter', [], 'compose']
  ] as const)('%s opens its text field without typing into it', (key, selected, action) => {
    const actions = actionsWith([...selected])
    const e = press(key, actions)
    expect(actions[action]).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalled()
  })

  // Esc used to reach a question half written under the tree view, and drop it unseen.
  it('Escape closes what lies over a question being written before the question', () => {
    const actions = actionsWith()
    const closeTree = vi.fn()
    const cancelDraft = vi.fn()
    Object.assign(actions, { closeTree, cancelDraft })
    press('Escape', actions)
    expect(closeTree).toHaveBeenCalledOnce()
    expect(cancelDraft).not.toHaveBeenCalled()
    Object.assign(actions, { closeTree: null })
    press('Escape', actions)
    expect(cancelDraft).toHaveBeenCalledOnce()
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

  it("steps the selected answer's width with Alt+Shift+arrows, and keeps Alt+arrows for history", () => {
    const actions = actionsWith(['card'])
    const e = press('ArrowRight', actions, { altKey: true, shiftKey: true })
    expect(actions.stepWidth).toHaveBeenCalledWith(1)
    expect(e.preventDefault).toHaveBeenCalled()
    press('ArrowLeft', actions, { altKey: true, shiftKey: true })
    expect(actions.stepWidth).toHaveBeenLastCalledWith(-1)
    press('ArrowLeft', actions, { altKey: true })
    expect(actions.travelHistory).toHaveBeenCalledWith('back')
    expect(actions.stepWidth).toHaveBeenCalledTimes(2)
  })

  it('has no width to step with no selection', () => {
    const actions = actionsWith()
    press('ArrowRight', actions, { altKey: true, shiftKey: true })
    expect(actions.stepWidth).not.toHaveBeenCalled()
  })

  // T89: ←/→ switch branches, PgUp/PgDn page, − is the tree view; T113: ↑/↓ scroll a line.
  it.each([
    ['ArrowUp', 'page', [-1, 'line']],
    ['ArrowDown', 'page', [1, 'line']],
    ['Home', 'stepThread', [-1, true]],
    ['End', 'stepThread', [1, true]],
    ['ArrowLeft', 'switchBranch', [-1]],
    ['ArrowRight', 'switchBranch', [1]],
    ['PageDown', 'page', [1, 'screen']],
    ['3', 'openExpansion', [3]],
    ['-', 'openTree', []]
  ] as const)('%s reads the canvas (%s)', (key, action, args) => {
    const actions = actionsWith()
    press(key, actions)
    expect(actions[action]).toHaveBeenCalledWith(...args)
  })

  it('steps along the thread with Ctrl+↑/↓ (T113)', () => {
    const actions = actionsWith()
    press('ArrowUp', actions, { ctrlKey: true })
    press('ArrowDown', actions, { ctrlKey: true })
    expect(actions.stepThread).toHaveBeenNthCalledWith(1, -1, false)
    expect(actions.stepThread).toHaveBeenNthCalledWith(2, 1, false)
    expect(actions.page).not.toHaveBeenCalled()
  })

  it('moves what stands beside the thread with Shift+←/→, and switches nothing', () => {
    const actions = actionsWith()
    press('ArrowLeft', actions, { shiftKey: true })
    expect(actions.moveBeside).toHaveBeenCalledWith(-1)
    expect(actions.switchBranch).not.toHaveBeenCalled()
  })

  it.each(['w', 'W', '3', '0', '+', '"', 'é', '你'])(
    'opens the question field on an empty board for %s, and leaves the character to it',
    (key) => {
      const startTyping = vi.fn()
      const actions = Object.assign(actionsWith(), { startTyping })
      const e = press(key, actions)
      expect(startTyping).toHaveBeenCalledOnce()
      expect(e.preventDefault).not.toHaveBeenCalled()
      expect(actions.openExpansion).not.toHaveBeenCalled()
      expect(actions.recentre).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['?', 'toggleHelp'],
    ['o', 'toggleOutline'],
    ['N', 'newSession'],
    ['t', 'addNote'],
    ['-', 'openTree'],
    ['Enter', 'compose']
  ] as const)('keeps %s a shortcut on an empty board', (key, action) => {
    const startTyping = vi.fn()
    const actions = Object.assign(actionsWith(), { startTyping })
    press(key, actions)
    expect(startTyping).not.toHaveBeenCalled()
    expect(actions[action]).toHaveBeenCalledOnce()
  })

  it.each([
    [' ', {}],
    ['Tab', {}],
    ['F5', {}],
    ['ArrowDown', {}],
    ['c', { ctrlKey: true }],
    ['x', { altKey: true }]
  ])('does not take %j for the start of a question', (key, modifiers) => {
    const startTyping = vi.fn()
    press(key, Object.assign(actionsWith(), { startTyping }), modifiers)
    expect(startTyping).not.toHaveBeenCalled()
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

  it('clears the selection when the focused card is not answering', () => {
    const actions = actionsWith(['card'])
    vi.mocked(actions.stopAnswer!).mockReturnValue(false)
    escapeOnCard('card', actions)
    expect(actions.clearSelection).toHaveBeenCalledOnce()
  })

  // The shortcut list, the tree view or a pick opened over a streaming card is let go first;
  // the answer keeps going.
  it.each(['cancelDrag', 'closeHelp', 'closeTree', 'cancelPicking', 'cancelDraft'] as const)(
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
    expect(actions.newSession).not.toHaveBeenCalled()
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
