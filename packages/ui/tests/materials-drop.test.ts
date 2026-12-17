import { describe, expect, it } from 'vitest'
import { carriesFiles, dropEffectFor, dropFailureNotice } from '../src/lib/materials-drop'

describe('materials drop (T73, T77)', () => {
  it('takes only drags that carry files', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/plain', 'text/html'])).toBe(false)
    expect(carriesFiles([])).toBe(false)
  })

  it('says nothing when all was kept, and why not otherwise', () => {
    expect(dropFailureNotice([], 2)).toBeNull()
    expect(dropFailureNotice(['That file or folder cannot be read.'], 0)).toBe(
      'That file or folder cannot be read.'
    )
    expect(dropFailureNotice(['That file or folder cannot be read.'], 2)).toBe(
      '1 of 3 could not be read: That file or folder cannot be read.'
    )
  })
})

describe('the answer to a drag of files (#179)', () => {
  it('links where the source offers it, and copies where it offers only copy', () => {
    expect(dropEffectFor('all')).toBe('link')
    expect(dropEffectFor('copyLink')).toBe('link')
    expect(dropEffectFor('copyMove')).toBe('copy')
    expect(dropEffectFor('copy')).toBe('copy')
  })

  it('never asks a move, which would tell the source to delete the file', () => {
    expect(dropEffectFor('move')).toBeNull()
    expect(dropEffectFor('none')).toBeNull()
  })
})
