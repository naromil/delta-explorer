import { describe, expect, it } from 'vitest'
import { carriesFiles, materialsDropNotice } from '../src/lib/materials-drop'

describe('materials drop (T73)', () => {
  it('takes only drags that carry files', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/plain', 'text/html'])).toBe(false)
    expect(carriesFiles([])).toBe(false)
  })

  it('says what the assistant can read now, or why not', () => {
    expect(materialsDropNotice('notes', { ok: true, kind: 'folder' })).toBe(
      'The assistant can read the folder notes now.'
    )
    expect(materialsDropNotice('ch3.pdf', { ok: true, kind: 'file' })).toBe(
      'The assistant can read ch3.pdf now. Ask about it.'
    )
    expect(
      materialsDropNotice('x', { ok: false, error: 'That file or folder cannot be read.' })
    ).toBe('That file or folder cannot be read.')
  })
})
