/** Inputs that hold no text, so a right click on them has nothing to edit. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
])

/**
 * Whether a right click landed in a text field. Such a click is left to the main process's
 * native edit menu (Cut/Copy/Paste, spelling), so the app's own menus must not claim it.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  const field = (target as Element).closest('input, textarea, [contenteditable]')
  if (!field) return false
  if (field.tagName === 'INPUT') {
    return !NON_TEXT_INPUTS.has(((field as HTMLInputElement).type || 'text').toLowerCase())
  }
  if (field.tagName === 'TEXTAREA') return true
  return field.getAttribute('contenteditable') !== 'false'
}

/**
 * True while text is selected that reaches into `element`: the click ending a drag that
 * selects an expanded term (to copy it) must not open the term.
 */
export function selectingIn(element: Element): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false
  return selection.getRangeAt(0).intersectsNode(element)
}

/** Whether a press on a board term is its own, not one of a term drawn inside it (T120). */
export function ownPress(e: { target: EventTarget | null; currentTarget: EventTarget }): boolean {
  return (e.target as Element | null)?.closest?.('.canvas-term') === e.currentTarget
}
