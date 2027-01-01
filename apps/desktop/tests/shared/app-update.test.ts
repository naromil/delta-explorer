import { describe, expect, it } from 'vitest'
import { isNewerVersion, offeredVersion, releaseVersion } from '../../src/shared/app-update'

const release = (tag: unknown, ...names: string[]): unknown => ({
  tag_name: tag,
  assets: names.map((name) => ({ name }))
})

describe('releaseVersion', () => {
  it('reads a tag with or without its v', () => {
    expect(releaseVersion('v1.0.3')).toBe('1.0.3')
    expect(releaseVersion('1.10.0')).toBe('1.10.0')
  })

  it('reads nothing from a pre-release or any other text', () => {
    for (const tag of ['v1.1.0-beta.1', 'nightly', '1.0', 'v1.0.3 <b>', '', null, 3]) {
      expect(releaseVersion(tag)).toBeNull()
    }
  })
})

describe('isNewerVersion', () => {
  it('compares by number, not by letter', () => {
    expect(isNewerVersion('1.0.10', '1.0.9')).toBe(true)
    expect(isNewerVersion('1.10.0', '1.9.9')).toBe(true)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
  })

  it('is false for the same version, an older one and what it cannot read', () => {
    expect(isNewerVersion('1.0.2', '1.0.2')).toBe(false)
    expect(isNewerVersion('1.0.2', '1.1.0')).toBe(false)
    expect(isNewerVersion('latest', '1.0.2')).toBe(false)
    expect(isNewerVersion('1.0.3', 'dev')).toBe(false)
  })
})

describe('offeredVersion', () => {
  it('offers a release that has an installer for this system', () => {
    const all = release(
      'v1.0.3',
      'delta-explorer-1.0.3-setup.exe',
      'delta-explorer-1.0.3-x64.pkg.tar.zst',
      'delta-explorer-1.0.3.dmg'
    )
    expect(offeredVersion(all, 'linux')).toBe('1.0.3')
    expect(offeredVersion(all, 'darwin')).toBe('1.0.3')
    expect(offeredVersion(all, 'win32')).toBe('1.0.3')
  })

  it('offers nothing while the installer for this system is still being built', () => {
    const early = release('v1.0.3', 'delta-explorer_1.0.3_amd64.deb')
    expect(offeredVersion(early, 'linux')).toBe('1.0.3')
    expect(offeredVersion(early, 'darwin')).toBeNull()
    expect(offeredVersion(release('v1.0.3'), 'linux')).toBeNull()
    expect(offeredVersion(release('v1.0.3', 'source.tar.gz'), 'linux')).toBeNull()
  })

  it('survives an answer of another shape', () => {
    for (const body of [null, 'busy', [], {}, { tag_name: 'v1.0.3', assets: [null, {}] }]) {
      expect(offeredVersion(body, 'linux')).toBeNull()
    }
  })
})
