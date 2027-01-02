/**
 * Host-aware browser fingerprint templates shared across main process and renderer UI.
 *
 * Keeps User-Agent, Client Hints (`userAgentMetadata`), screen geometry, and Chromium version
 * aligned with the host OS/architecture and embedded Electron Chromium engine to avoid
 * OS-vs-WebGL/GPU mismatches (for example reporting Windows x86 while running on Apple Silicon).
 */

import type { FingerprintProfile, UserAgentMetadata } from './types'

export type FingerprintHostOs = 'macOS' | 'Windows' | 'Linux'

export interface HostEnvironment {
  platform?: string
  arch?: string
  chromeVersion?: string
}

export const FALLBACK_CHROME_VERSION = '134.0.6998.166'

const CHROME_VERSION_RE = /^\d+\.\d+\.\d+\.\d+$/
const NOT_A_BRAND_FULL_VERSION = ['24', '0', '0', '0'].join('.')

const MACOS_PLATFORM_VERSIONS = ['14.6.1', '14.7.2', '15.1.1', '15.2.0', '15.3.1'] as const
const WINDOWS_PLATFORM_VERSIONS = ['10.0.0', '14.0.0', '15.0.0', '19.0.0'] as const
const LINUX_PLATFORM_VERSIONS = ['6.1.0', '6.6.0', '6.8.0', '6.12.0'] as const

const MACOS_SCREEN_PROFILES: ReadonlyArray<FingerprintProfile['screen']> = [
  { width: 1440, height: 900, colorDepth: 24, devicePixelRatio: 2 },
  { width: 1512, height: 982, colorDepth: 24, devicePixelRatio: 2 },
  { width: 1680, height: 1050, colorDepth: 24, devicePixelRatio: 2 },
  { width: 1728, height: 1117, colorDepth: 24, devicePixelRatio: 2 },
  { width: 2560, height: 1440, colorDepth: 24, devicePixelRatio: 2 }
]

const WINDOWS_SCREEN_PROFILES: ReadonlyArray<FingerprintProfile['screen']> = [
  { width: 1920, height: 1080, colorDepth: 24, devicePixelRatio: 1 },
  { width: 1920, height: 1080, colorDepth: 24, devicePixelRatio: 1.25 },
  { width: 2560, height: 1440, colorDepth: 24, devicePixelRatio: 1.25 },
  { width: 2560, height: 1440, colorDepth: 24, devicePixelRatio: 1.5 }
]

const LINUX_SCREEN_PROFILES: ReadonlyArray<FingerprintProfile['screen']> = [
  { width: 1920, height: 1080, colorDepth: 24, devicePixelRatio: 1 },
  { width: 1920, height: 1080, colorDepth: 24, devicePixelRatio: 1.25 },
  { width: 2560, height: 1440, colorDepth: 24, devicePixelRatio: 1 },
  { width: 2560, height: 1440, colorDepth: 24, devicePixelRatio: 1.5 }
]

const DEFAULT_CONCURRENCY_BUCKETS = [4, 8, 12, 16] as const
const APPLE_SILICON_CONCURRENCY_BUCKETS = [8, 12, 16] as const
const MEMORY_BUCKETS = [8, 16] as const

export function resolveEmbeddedChromeVersion(chromeVersion?: string): string {
  const candidate = chromeVersion?.trim()
  if (candidate && CHROME_VERSION_RE.test(candidate)) {
    return candidate
  }
  return FALLBACK_CHROME_VERSION
}

export function normalizeHostOs(platform?: string): FingerprintHostOs {
  const lower = (platform ?? '').toLowerCase()
  if (lower.includes('darwin') || lower.includes('mac')) return 'macOS'
  if (lower.includes('linux')) return 'Linux'
  if (lower.includes('win')) return 'Windows'
  return 'Windows'
}

export function resolveClientHintArch(arch?: string): 'arm' | 'x86' {
  const lower = (arch ?? '').toLowerCase()
  if (lower === 'arm64' || lower === 'arm' || lower.startsWith('aarch')) {
    return 'arm'
  }
  return 'x86'
}

export function buildUserAgentForHost(os: FingerprintHostOs, chromeVersion: string): string {
  const version = resolveEmbeddedChromeVersion(chromeVersion)
  if (os === 'macOS') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
  }
  if (os === 'Linux') {
    return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
}

export function doesFingerprintMatchHostPlatform(
  fingerprint: Pick<FingerprintProfile, 'userAgentMetadata'>,
  hostPlatform?: string
): boolean {
  if (!hostPlatform) return true
  return normalizeHostOs(fingerprint.userAgentMetadata.platform) === normalizeHostOs(hostPlatform)
}

export interface HostFingerprintTemplate {
  userAgent: string
  userAgentMetadata: UserAgentMetadata
  hardwareConcurrency: FingerprintProfile['hardwareConcurrency']
  deviceMemory: FingerprintProfile['deviceMemory']
  screen: FingerprintProfile['screen']
}

export function buildHostFingerprintTemplate(
  digest: Uint8Array,
  env?: HostEnvironment
): HostFingerprintTemplate {
  const os = normalizeHostOs(env?.platform)
  const architecture = resolveClientHintArch(env?.arch)
  const version = resolveEmbeddedChromeVersion(env?.chromeVersion)
  const major = version.split('.')[0]!

  const platformVersions =
    os === 'macOS'
      ? MACOS_PLATFORM_VERSIONS
      : os === 'Linux'
        ? LINUX_PLATFORM_VERSIONS
        : WINDOWS_PLATFORM_VERSIONS
  const platformVersion = platformVersions[digest[0]! % platformVersions.length]!

  const concurrencyBuckets =
    os === 'macOS' && architecture === 'arm'
      ? APPLE_SILICON_CONCURRENCY_BUCKETS
      : DEFAULT_CONCURRENCY_BUCKETS
  const hardwareConcurrency = concurrencyBuckets[digest[1]! % concurrencyBuckets.length]!
  const deviceMemory = MEMORY_BUCKETS[digest[2]! % MEMORY_BUCKETS.length]!

  const screenProfiles =
    os === 'macOS'
      ? MACOS_SCREEN_PROFILES
      : os === 'Linux'
        ? LINUX_SCREEN_PROFILES
        : WINDOWS_SCREEN_PROFILES
  const screen = { ...screenProfiles[digest[3]! % screenProfiles.length]! }

  const userAgent = buildUserAgentForHost(os, version)
  const userAgentMetadata: UserAgentMetadata = {
    brands: [
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major },
      { brand: 'Not:A-Brand', version: '24' }
    ],
    fullVersionList: [
      { brand: 'Chromium', version },
      { brand: 'Google Chrome', version },
      { brand: 'Not:A-Brand', version: NOT_A_BRAND_FULL_VERSION }
    ],
    fullVersion: version,
    platform: os,
    platformVersion,
    architecture,
    model: '',
    mobile: false,
    bitness: '64',
    wow64: false
  }

  return {
    userAgent,
    userAgentMetadata,
    hardwareConcurrency,
    deviceMemory,
    screen
  }
}
