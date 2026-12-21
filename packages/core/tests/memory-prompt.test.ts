import { describe, expect, it } from 'vitest'
import { buildMemoryPrompt, DIAGRAM_RECIPES_DIR } from '../src/prompts'

const layout = `${DIAGRAM_RECIPES_DIR}/circuit.md\nindex.md`
const prompt = (writer: 'assistant' | 'notes' | 'curator'): string =>
  buildMemoryPrompt(layout, [], writer)

describe('diagram recipes in memory', () => {
  it('has the answer read a recipe before drawing that kind, and never save one', () => {
    expect(prompt('assistant')).toContain('read it first and write yours the same way')
    expect(prompt('assistant')).not.toContain(`${DIAGRAM_RECIPES_DIR}/<kind>.md`)
  })

  it('has the notes pass save one only when the user asks', () => {
    expect(prompt('notes')).toContain(`${DIAGRAM_RECIPES_DIR}/<kind>.md`)
    expect(prompt('notes')).toContain('Save one only when they ask.')
  })

  it('keeps the daily review from rewording a block', () => {
    expect(prompt('curator')).toContain('Never shorten, merge, reword or tidy a block in them.')
  })
})
