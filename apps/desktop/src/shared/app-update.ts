/** The app's page for downloads; GitHub sends it on to the newest release. */
export const DOWNLOAD_URL = 'https://github.com/naromil/delta-explorer/releases/latest'

/** `1.2.3` of a tag such as `v1.2.3`; `null` for anything else, a pre-release included. */
export function releaseVersion(tag: unknown): string | null {
  const match = typeof tag === 'string' ? /^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag.trim()) : null
  return match ? match[1] : null
}

/** Whether `version` comes after `current`; `false` when either cannot be read. */
export function isNewerVersion(version: string, current: string): boolean {
  const next = releaseVersion(version)?.split('.').map(Number)
  const own = releaseVersion(current)?.split('.').map(Number)
  if (!next || !own) return false
  for (let i = 0; i < 3; i++) {
    if (next[i] !== own[i]) return next[i] > own[i]
  }
  return false
}

const INSTALLERS: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  linux: ['.deb', '.rpm', '.pkg.tar.zst', '.AppImage'],
  darwin: ['.dmg'],
  win32: ['.exe']
}

/**
 * The version GitHub's `releases/latest` answer offers for `platform`, or `null`. The installers
 * are built after a release is published, so one without any for this system is not out here yet.
 */
export function offeredVersion(release: unknown, platform: NodeJS.Platform): string | null {
  if (typeof release !== 'object' || release === null) return null
  const { tag_name: tag, assets } = release as { tag_name?: unknown; assets?: unknown }
  const endings = INSTALLERS[platform]
  if (!endings || !Array.isArray(assets)) return null
  const installable = assets.some((asset: { name?: unknown } | null) => {
    const name = asset?.name
    return typeof name === 'string' && endings.some((ending) => name.endsWith(ending))
  })
  return installable ? releaseVersion(tag) : null
}
