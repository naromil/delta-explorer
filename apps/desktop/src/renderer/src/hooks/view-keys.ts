type DigitKey = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

/**
 * Ctrl/Cmd+1 to 9 open the sidebar's entries from the top, as browsers do their tabs. Returns the
 * entry's place in the sidebar, or null. Read by the key's position, so a layout whose digits need
 * Shift (AZERTY) works too.
 */
export function viewKeyIndex(e: DigitKey, count: number): number | null {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return null
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
  const index = digit ? Number(digit[1]) - 1 : -1
  return index >= 0 && index < count ? index : null
}
