import { afterEach, describe, expect, it, vi } from 'vitest'
import { isEditableTarget, selectingIn } from '../src/lib/editable'

function fakeField(tagName: string, attributes: Record<string, string> = {}): EventTarget {
  const field = {
    tagName,
    type: attributes.type ?? '',
    getAttribute: (name: string) => attributes[name] ?? null
  }
  return { closest: () => field } as unknown as EventTarget
}

describe('isEditableTarget', () => {
  it('accepts text inputs, textareas and editable content', () => {
    expect(isEditableTarget(fakeField('INPUT', { type: 'text' }))).toBe(true)
    expect(isEditableTarget(fakeField('INPUT', { type: 'search' }))).toBe(true)
    expect(isEditableTarget(fakeField('INPUT'))).toBe(true)
    expect(isEditableTarget(fakeField('TEXTAREA'))).toBe(true)
    expect(isEditableTarget(fakeField('DIV', { contenteditable: 'true' }))).toBe(true)
  })

  it('refuses inputs without text and switched-off editable content', () => {
    expect(isEditableTarget(fakeField('INPUT', { type: 'checkbox' }))).toBe(false)
    expect(isEditableTarget(fakeField('INPUT', { type: 'range' }))).toBe(false)
    expect(isEditableTarget(fakeField('DIV', { contenteditable: 'false' }))).toBe(false)
  })

  it('refuses anything outside a field', () => {
    expect(isEditableTarget({ closest: () => null } as unknown as EventTarget)).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget({} as EventTarget)).toBe(false)
  })
})

describe('selectingIn', () => {
  const term = {} as Element
  const elsewhere = {} as Element

  function withSelection(selection: Partial<Selection> | null): void {
    vi.stubGlobal('window', { getSelection: () => selection })
  }

  function selectionOver(nodes: Element[]): Partial<Selection> {
    const range = { intersectsNode: (node: Node) => nodes.includes(node as Element) }
    return { isCollapsed: false, rangeCount: 1, getRangeAt: () => range as unknown as Range }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('is true when selected text reaches into the term, so the click ending the drag is not an open', () => {
    withSelection(selectionOver([term]))
    expect(selectingIn(term)).toBe(true)
  })

  it('is false for a plain click and for text selected elsewhere', () => {
    withSelection({ isCollapsed: true, rangeCount: 1 })
    expect(selectingIn(term)).toBe(false)
    withSelection(selectionOver([elsewhere]))
    expect(selectingIn(term)).toBe(false)
    withSelection(null)
    expect(selectingIn(term)).toBe(false)
  })
})
