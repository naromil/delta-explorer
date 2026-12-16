import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))

import { createMaterialsGrants, parseMaterialIds } from '../../src/main/materials/grants'

let base: string
let file: string

beforeEach(() => {
  // Grants keep real paths, and macOS's temp folder is itself behind a link.
  base = realpathSync(mkdtempSync(join(tmpdir(), 'delta-grants-')))
  file = join(base, 'config', 'materials.json')
  mkdirSync(join(base, 'notes'))
  writeFileSync(join(base, 'ch3.pdf'), '%PDF')
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('dropped materials grants (T77)', () => {
  it('gives each dropped path an id, the same one when it is dropped again', () => {
    const grants = createMaterialsGrants(file)
    const pdf = grants.grant(join(base, 'ch3.pdf'))
    const notes = grants.grant(join(base, 'notes'))
    expect(pdf).toMatchObject({ name: 'ch3.pdf', kind: 'file' })
    expect(notes).toMatchObject({ name: 'notes', kind: 'folder' })
    expect(grants.grant(join(base, 'ch3.pdf'))?.id).toBe(pdf?.id)
    // Kept on disk, so a reopened conversation still reads them.
    const reopened = createMaterialsGrants(file)
    expect(reopened.resolve([notes?.id ?? '', pdf?.id ?? ''])).toEqual([
      { name: 'notes', path: join(base, 'notes') },
      { name: 'ch3.pdf', path: join(base, 'ch3.pdf') }
    ])
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf-8')).items)).toHaveLength(2)
  })

  it('grants nothing that is not there, and resolves only ids it issued', () => {
    const grants = createMaterialsGrants(file)
    expect(grants.grant(join(base, 'missing'))).toBeNull()
    symlinkSync(join(base, 'ch3.pdf'), join(base, 'link.pdf'))
    // A dropped link is the file it points to, dropped on purpose.
    expect(grants.grant(join(base, 'link.pdf'))).toMatchObject({ name: 'link.pdf', kind: 'file' })
    expect(grants.resolve(['made-up', '../etc'])).toEqual([])
  })

  it('lists a dropped link under the name its chip shows', () => {
    const grants = createMaterialsGrants(file)
    symlinkSync(join(base, 'notes'), join(base, 'school'))
    const school = grants.grant(join(base, 'school'))
    expect(school).toMatchObject({ name: 'school', kind: 'folder' })
    // The tools see the same name as the chip, though the folder on disk is `notes`.
    expect(grants.resolve([school?.id ?? ''])).toEqual([
      { name: 'school', path: join(base, 'notes') }
    ])
    // The same folder dropped again under its own name keeps the id and the first name.
    expect(grants.grant(join(base, 'notes'))).toEqual(school)
    expect(createMaterialsGrants(file).resolve([school?.id ?? ''])[0]?.name).toBe('school')
  })

  it('reads only ids from a request', () => {
    expect(parseMaterialIds(undefined)).toEqual([])
    expect(parseMaterialIds(['a', 7, '', 'x'.repeat(65), 'b'])).toEqual(['a', 'b'])
    expect(parseMaterialIds(Array.from({ length: 40 }, (_, i) => `id${i}`))).toHaveLength(32)
  })
})
