import { describe, expect, it } from 'vitest'
import { undoKeyAction } from '../../src/renderer/src/hooks/useUndoKeys'

const press = (
  key: string,
  mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}
): Parameters<typeof undoKeyAction>[0] => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...mods
})

describe('undoKeyAction', () => {
  it('reads the canvas keys', () => {
    expect(undoKeyAction(press('z', { ctrlKey: true }))).toBe('undo')
    expect(undoKeyAction(press('z', { metaKey: true }))).toBe('undo')
    expect(undoKeyAction(press('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(undoKeyAction(press('y', { ctrlKey: true }))).toBe('redo')
  })

  it('leaves other keys alone', () => {
    expect(undoKeyAction(press('z'))).toBeNull()
    expect(undoKeyAction(press('z', { ctrlKey: true, altKey: true }))).toBeNull()
    expect(undoKeyAction(press('y', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(undoKeyAction(press('k', { ctrlKey: true }))).toBeNull()
  })
})
