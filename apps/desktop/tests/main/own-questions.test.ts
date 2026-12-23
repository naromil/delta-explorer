import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationRecord } from '@delta/core/conversation'

const h = vi.hoisted(() => ({
  userData: '',
  records: new Map<string, ConversationRecord>(),
  reopened: [] as string[]
}))

vi.mock('electron', () => ({ app: { getPath: () => h.userData } }))
vi.mock('../../src/main/conversations', () => ({
  listConversations: () => Promise.resolve([...h.records.values()]),
  loadConversation: (id: string) => Promise.resolve(h.records.get(id) ?? null),
  reopenForDream: (id: string) => {
    h.reopened.push(id)
    return Promise.resolve()
  }
}))

import { buildConversationMaterial } from '../../src/main/kb/analysis'
import { reopenModelQuestions } from '../../src/main/kb/own-questions'
import { loadKbState, loadReviewedKeys, saveReviewedKeys } from '../../src/main/kb/store'

/** A conversation the dream has read; `prompt` is what its one expansion asked. */
function conversation(id: string, prompt: string, kbFed = true): ConversationRecord {
  return {
    id,
    title: id,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    source: 'chat',
    state: {
      turns: [
        { id: 1, role: 'user', content: `enzymes in ${id}?`, expansions: [] },
        {
          id: 2,
          role: 'assistant',
          content: 'Heat unfolds them.',
          marks: [
            { start: 0, end: 4, kind: 'gray-area', question: 'How hot?', status: 'expanded' }
          ],
          expansions: [
            {
              id: 3,
              start: 0,
              end: 4,
              originalText: 'Heat',
              prompt,
              answer: 'Above 40 °C.',
              status: 'done',
              folded: false,
              children: []
            }
          ]
        }
      ]
    },
    kbFed
  }
}

beforeEach(() => {
  h.userData = mkdtempSync(join(tmpdir(), 'delta-own-'))
  h.records.clear()
  h.reopened.length = 0
})

afterEach(() => rmSync(h.userData, { recursive: true, force: true }))

describe('questions the assistant wrote, read as the user’s before', () => {
  it('go back for the next dream alone, once', async () => {
    const offered = conversation('offered', 'How hot?')
    h.records.set('offered', offered)
    h.records.set('typed', conversation('typed', 'why?'))
    h.records.set('waiting', conversation('waiting', 'How hot?', false))
    await reopenModelQuestions()
    expect(h.reopened).toEqual(['offered'])
    const reviewed = new Set(loadReviewedKeys().offered)
    const material = buildConversationMaterial(offered, { reviewed })
    expect(material.fresh).toBe(true)
    expect(material.text).toContain('Offered by the assistant, and followed: "How hot?"')
    expect(material.text).not.toContain('enzymes in offered?')
    expect(loadKbState().questionsSorted).toBe(true)

    await reopenModelQuestions()
    expect(h.reopened).toEqual(['offered'])
  })

  it('keep what a dream has already noted as read', async () => {
    h.records.set('offered', conversation('offered', 'How hot?'))
    saveReviewedKeys({ offered: ['k1'] })
    await reopenModelQuestions()
    expect(loadReviewedKeys()).toEqual({ offered: ['k1'] })
    expect(h.reopened).toEqual(['offered'])
  })
})
