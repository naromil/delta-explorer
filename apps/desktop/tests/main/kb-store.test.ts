import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteReply } from '@delta/core/note-replies'
import { emptyKbState } from '../../src/shared/kb'

const paths = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  app: { getPath: (): string => paths.userData }
}))

import {
  clearCorrections,
  forgetConversation,
  loadCorrections,
  loadKbState,
  loadNoteReplies,
  loadReviewedKeys,
  migrateLegacyKbPrompt,
  recordCorrection,
  saveKbState,
  saveNoteReplies,
  saveReviewedKeys
} from '../../src/main/kb/store'

describe('KB store', () => {
  beforeEach(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'delta-explorer-kb-'))
  })

  afterEach(() => {
    rmSync(paths.userData, { recursive: true, force: true })
  })

  it('forgets a deleted conversation: its notes, their replies and what was read of it', () => {
    const reply = (id: string, conversationId: string): NoteReply => ({
      id,
      conversationId,
      title: 'T',
      passage: 'P',
      note: 'N',
      reply: 'R',
      at: '2026-12-20T00:00:00.000Z'
    })
    saveNoteReplies([reply('n1', 'chat_a'), reply('n2', 'chat_b')])
    saveReviewedKeys({ chat_a: ['k1'], chat_b: ['k2'] })
    expect(forgetConversation('chat_a')).toBe(true)
    expect(loadNoteReplies().map((item) => item.id)).toEqual(['n2'])
    expect(loadReviewedKeys()).toEqual({ chat_b: ['k2'] })
    expect(forgetConversation('chat_a')).toBe(false)
  })

  it('keeps corrections until a pass has read them, and one made meanwhile for the next', () => {
    recordCorrection('a.md', 'old', 'new')
    recordCorrection('a.md', 'same', 'same')
    const read = loadCorrections()
    expect(read).toMatchObject([{ path: 'a.md', removed: 'old', added: 'new' }])
    recordCorrection('b.md', 'gone', null)
    clearCorrections(read)
    expect(loadCorrections()).toMatchObject([{ path: 'b.md', removed: 'gone', deleted: true }])
  })

  it('starts empty', () => {
    expect(loadKbState()).toEqual(emptyKbState())
  })

  it('round-trips the maintenance state', () => {
    saveKbState({
      lastRunAt: '2026-10-24T12:00:00.000Z',
      lastLearnedAt: '2026-10-24T11:00:00.000Z',
      lastAnalyzed: 4,
      lastError: null,
      failedAttempts: 0,
      lastChanges: [{ title: 'Recursion', summary: 'Noted that base cases are shaky.' }],
      lastDreamAt: '2026-10-24T12:00:00.000Z',
      questionsSorted: true
    })
    expect(loadKbState()).toEqual({
      lastRunAt: '2026-10-24T12:00:00.000Z',
      lastLearnedAt: '2026-10-24T11:00:00.000Z',
      lastAnalyzed: 4,
      lastError: null,
      failedAttempts: 0,
      lastChanges: [{ title: 'Recursion', summary: 'Noted that base cases are shaky.' }],
      lastDreamAt: '2026-10-24T12:00:00.000Z',
      questionsSorted: true
    })
  })

  it('round-trips what the dream has read, and survives a corrupt file', () => {
    expect(loadReviewedKeys()).toEqual({})
    saveReviewedKeys({ c1: ['k1', 'k2'] })
    expect(loadReviewedKeys()).toEqual({ c1: ['k1', 'k2'] })
    writeFileSync(join(paths.userData, 'kb', 'reviewed.json'), '{ not json')
    expect(loadReviewedKeys()).toEqual({})
  })

  it('survives a corrupt state file', () => {
    saveKbState(emptyKbState())
    writeFileSync(join(paths.userData, 'kb', 'state.json'), '{ not json')
    expect(loadKbState()).toEqual(emptyKbState())
  })

  describe('migrateLegacyKbPrompt', () => {
    function writeLegacy(content: string): void {
      mkdirSync(join(paths.userData, 'kb'), { recursive: true })
      writeFileSync(join(paths.userData, 'kb', 'prompt.txt'), content)
    }
    const preferences = (): string => join(paths.userData, 'memories', 'index-learning.md')

    it('moves the learned prompt into the document base', () => {
      writeLegacy('Prefers worked examples.\n')
      migrateLegacyKbPrompt()
      expect(readFileSync(preferences(), 'utf-8')).toBe('Prefers worked examples.\n')
      expect(existsSync(join(paths.userData, 'kb', 'prompt.txt'))).toBe(false)
      expect(existsSync(join(paths.userData, 'kb', 'prompt.migrated.txt'))).toBe(true)
    })

    it('does not bring preferences back after the user had them deleted', () => {
      writeLegacy('Prefers worked examples.')
      migrateLegacyKbPrompt()
      rmSync(preferences())
      migrateLegacyKbPrompt()
      expect(existsSync(preferences())).toBe(false)
    })

    it('never overwrites preferences the curator already wrote', () => {
      writeLegacy('old')
      mkdirSync(join(paths.userData, 'memories'), { recursive: true })
      writeFileSync(preferences(), 'newer')
      migrateLegacyKbPrompt()
      expect(readFileSync(preferences(), 'utf-8')).toBe('newer')
    })

    it('creates nothing for an empty prompt or a fresh install', () => {
      migrateLegacyKbPrompt()
      writeLegacy('  \n')
      migrateLegacyKbPrompt()
      expect(existsSync(preferences())).toBe(false)
    })
  })
})
