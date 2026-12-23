import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationRecord } from '@delta/core/conversation'

const { paths, settings, loadConversation, broadcastMemoryUpdated } = vi.hoisted(() => ({
  paths: { userData: '' },
  settings: { beliefNotes: true },
  loadConversation: vi.fn(),
  broadcastMemoryUpdated: vi.fn()
}))

vi.mock('electron', () => ({ app: { getPath: (): string => paths.userData } }))
vi.mock('../../src/main/config', () => ({ loadAppSettings: () => settings }))
vi.mock('../../src/main/conversations', () => ({ loadConversation }))
vi.mock('../../src/main/memory/tools', () => ({ broadcastMemoryUpdated }))

import {
  beliefsForGuidance,
  readBeliefNotes,
  recordBeliefFeedback,
  userTextsOf,
  verifiedBeliefs
} from '../../src/main/beliefs'

const NOTE = [
  '# Beliefs: Biochemistry',
  '',
  '## belief: enzymes-are-rigid',
  'Inferred: Expects an enzyme to keep one fixed shape.',
  'Bears on: enzymes, active site',
  'Evidence:',
  '- 2026-11-28 · said · "an enzyme is basically a rigid lock" · conversation c1',
  '- 2026-12-01 · said · "enzymes never change shape at all" · conversation c2',
  '',
  '## belief: heat-only-speeds-up',
  'Inferred: Expects heat always to speed a reaction up.',
  'Bears on: enzymes, temperature',
  'Evidence:',
  '- 2026-11-30 · predicted · "hotter is always faster" · conversation gone'
].join('\n')

function conversation(id: string, said: string, asked?: string): ConversationRecord {
  return {
    id,
    title: 'Enzymes',
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    source: 'chat',
    state: {
      turns: [
        { id: 1, role: 'user', content: said, expansions: [] },
        {
          id: 2,
          role: 'assistant',
          content: 'An enzyme is basically a rigid lock? Not quite.',
          expansions: asked
            ? [
                {
                  id: 3,
                  start: 0,
                  end: 9,
                  originalText: 'An enzyme',
                  prompt: asked,
                  answer: '',
                  status: 'done',
                  folded: false,
                  children: []
                }
              ]
            : []
        }
      ]
    },
    kbFed: true
  }
}

const memories = (): string => join(paths.userData, 'memories')

beforeEach(() => {
  paths.userData = mkdtempSync(join(tmpdir(), 'delta-beliefs-'))
  mkdirSync(join(memories(), 'beliefs'), { recursive: true })
  writeFileSync(join(memories(), 'beliefs', 'biology.md'), NOTE)
  writeFileSync(join(memories(), 'beliefs', 'index.md'), '## belief: not-a-note\nInferred: x')
  writeFileSync(join(memories(), 'enzymes.md'), NOTE)
  settings.beliefNotes = true
  loadConversation.mockReset()
  loadConversation.mockImplementation(async (id: string) => {
    if (id === 'c1')
      return conversation('c1', 'I always thought an enzyme is basically a rigid lock.')
    // The curator's quote is not what the user wrote here: a paraphrase.
    if (id === 'c2')
      return conversation('c2', 'enzymes do not change much', 'so they never change?')
    return null
  })
  broadcastMemoryUpdated.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(paths.userData, { recursive: true, force: true })
})

describe('reading belief notes', () => {
  it('reads the beliefs folder only, leaving its index out', () => {
    const notes = readBeliefNotes(memories())
    expect(notes.map((note) => note.ref)).toEqual([
      'beliefs/biology.md#enzymes-are-rigid',
      'beliefs/biology.md#heat-only-speeds-up'
    ])
  })

  it("counts the user's messages and the questions they typed on terms as their words", () => {
    expect(userTextsOf(conversation('c', 'mine', 'asked too'))).toEqual(['mine', 'asked too'])
  })

  it('leaves out questions the assistant wrote on a mark or a card it added', () => {
    const record = conversation('c', 'mine', 'offered')
    const [question, answer] = record.state.turns
    const marks = [
      {
        start: 0,
        end: 1,
        kind: 'gray-area' as const,
        question: 'offered',
        status: 'expanded' as const
      }
    ]
    const host = question.expansions.length > 0 ? question : answer
    host.marks = marks
    expect(userTextsOf(record)).toEqual(['mine'])
  })

  it('keeps only quotes found in what the user wrote in the conversation each cites', async () => {
    const verified = await verifiedBeliefs(readBeliefNotes(memories()))
    expect(verified).toHaveLength(1)
    expect(verified[0].evidence.map((item) => item.quote)).toEqual([
      'an enzyme is basically a rigid lock'
    ])
    expect(loadConversation).toHaveBeenCalledTimes(3)
  })

  it('offers the verified beliefs on the answer’s subjects to the guidance pass', async () => {
    const messages = [
      { role: 'user' as const, content: 'How do enzymes work?' },
      { role: 'assistant' as const, content: 'They change shape as they bind.' }
    ]
    const { text, offered } = await beliefsForGuidance(messages)
    expect(offered.map((note) => note.id)).toEqual(['enzymes-are-rigid'])
    expect(text).toContain('"an enzyme is basically a rigid lock"')
    expect(text).not.toContain('never change shape')
    await expect(
      beliefsForGuidance([{ role: 'assistant', content: 'Volcanoes erupt.' }])
    ).resolves.toEqual({ text: '', offered: [] })
  })
})

describe('feedback from Expand and Silence', () => {
  const file = (): string => join(memories(), 'beliefs', 'biology.md')
  const now = new Date(2026, 11, 7, 10)

  it('appends a dated line under the belief and announces the change', () => {
    expect(
      recordBeliefFeedback(
        {
          ref: 'beliefs/biology.md#enzymes-are-rigid',
          outcome: 'expanded',
          passage: 'induced fit'
        },
        now
      )
    ).toBe(true)
    const content = readFileSync(file(), 'utf-8')
    expect(content).toContain(
      'conversation c2\nFeedback:\n- 2026-12-07 · expanded · Delta mark on "induced fit": the push landed\n\n## belief: heat-only-speeds-up'
    )
    expect(broadcastMemoryUpdated).toHaveBeenCalledTimes(1)
    recordBeliefFeedback(
      { ref: 'beliefs/biology.md#enzymes-are-rigid', outcome: 'silenced', passage: 'x' },
      now
    )
    expect(readFileSync(file(), 'utf-8')).toMatch(
      /the push landed\n- 2026-12-07 · silenced · Delta mark on "x": not relevant, or the belief is misattributed\n/
    )
  })

  it('writes nothing while the switch is off, or for a payload that is not sound', () => {
    settings.beliefNotes = false
    const ref = 'beliefs/biology.md#enzymes-are-rigid'
    expect(recordBeliefFeedback({ ref, outcome: 'expanded', passage: 'p' }, now)).toBe(false)
    settings.beliefNotes = true
    expect(recordBeliefFeedback({ ref, outcome: 'open', passage: 'p' }, now)).toBe(false)
    expect(
      recordBeliefFeedback(
        { ref: 'enzymes.md#enzymes-are-rigid', outcome: 'expanded', passage: 'p' },
        now
      )
    ).toBe(false)
    expect(
      recordBeliefFeedback(
        { ref: 'beliefs/../enzymes.md#a', outcome: 'expanded', passage: 'p' },
        now
      )
    ).toBe(false)
    expect(
      recordBeliefFeedback(
        { ref: 'beliefs/biology.md#gone', outcome: 'expanded', passage: 'p' },
        now
      )
    ).toBe(false)
    expect(
      recordBeliefFeedback({ ref: 'beliefs/none.md#a', outcome: 'expanded', passage: 'p' }, now)
    ).toBe(false)
    expect(recordBeliefFeedback('junk', now)).toBe(false)
    expect(readFileSync(file(), 'utf-8')).toBe(NOTE)
    expect(broadcastMemoryUpdated).not.toHaveBeenCalled()
  })
})
