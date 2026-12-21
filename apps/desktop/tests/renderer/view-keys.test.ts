import { describe, expect, it } from 'vitest'
import { viewKeyIndex } from '../../src/renderer/src/hooks/view-keys'

const press = (
  code: string,
  mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}
): Parameters<typeof viewKeyIndex>[0] => ({
  code,
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods
})

describe('viewKeyIndex', () => {
  it('counts the sidebar from the top', () => {
    expect(viewKeyIndex(press('Digit1'), 5)).toBe(0)
    expect(viewKeyIndex(press('Digit5'), 5)).toBe(4)
    expect(viewKeyIndex(press('Numpad2'), 5)).toBe(1)
    expect(viewKeyIndex(press('Digit2', { ctrlKey: false, metaKey: true }), 5)).toBe(1)
  })

  it('has no key for a place the sidebar does not have', () => {
    expect(viewKeyIndex(press('Digit6'), 5)).toBeNull()
    expect(viewKeyIndex(press('Digit0'), 5)).toBeNull()
  })

  it('leaves the plain digits to the board and Alt+digits to the answer length', () => {
    expect(viewKeyIndex(press('Digit1', { ctrlKey: false }), 5)).toBeNull()
    expect(viewKeyIndex(press('Digit1', { ctrlKey: false, altKey: true }), 5)).toBeNull()
    expect(viewKeyIndex(press('Digit1', { altKey: true }), 5)).toBeNull()
    expect(viewKeyIndex(press('Digit1', { shiftKey: true }), 5)).toBeNull()
    expect(viewKeyIndex(press('KeyK'), 5)).toBeNull()
  })
})
