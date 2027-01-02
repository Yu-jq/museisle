import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FALLBACK_CHROME_VERSION,
  doesFingerprintMatchHostPlatform,
  resolveEmbeddedChromeVersion
} from '@shared/fingerprintTemplates'
import {
  applyFingerprintViaCdp,
  type CdpDebuggerLike
} from '../../src/main/isolation/fingerprintProfile'
import { AppStore, createDeterministicFingerprint } from '../../src/main/store/appStore'

const tempDirs: string[] = []
function makeStore(): AppStore {
  const dir = mkdtempSync(join(tmpdir(), 'museisle-fp-host-test-'))
  tempDirs.push(dir)
  return new AppStore(dir)
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Host-aligned fingerprint generation and regeneration', () => {
  it('generates macOS arm64 Retina fingerprint aligned to embedded Chromium version', () => {
    const fp = createDeterministicFingerprint('seed-mac-arm', undefined, {
      platform: 'darwin',
      arch: 'arm64',
      chromeVersion: '134.0.6998.166'
    })

    expect(fp.userAgent).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.166 Safari/537.36'
    )
    expect(fp.userAgentMetadata.platform).toBe('macOS')
    expect(fp.userAgentMetadata.architecture).toBe('arm')
    expect(fp.userAgentMetadata.fullVersion).toBe('134.0.6998.166')
    expect(fp.userAgentMetadata.brands).toContainEqual({ brand: 'Google Chrome', version: '134' })
    expect(fp.userAgentMetadata.fullVersionList).toContainEqual({
      brand: 'Google Chrome',
      version: '134.0.6998.166'
    })
    expect(fp.screen.devicePixelRatio).toBe(2)
    expect([8, 12, 16]).toContain(fp.hardwareConcurrency)
  })

  it('generates macOS x64, Windows x64, and Linux x64 fingerprints cleanly', () => {
    const macIntel = createDeterministicFingerprint('seed-mac-x64', undefined, {
      platform: 'darwin',
      arch: 'x64',
      chromeVersion: '134.0.6998.205'
    })
    expect(macIntel.userAgentMetadata.platform).toBe('macOS')
    expect(macIntel.userAgentMetadata.architecture).toBe('x86')
    expect(macIntel.userAgent).toContain('Macintosh; Intel Mac OS X 10_15_7')
    expect(macIntel.userAgent).toContain('Chrome/134.0.6998.205')

    const win = createDeterministicFingerprint('seed-win-x64', undefined, {
      platform: 'win32',
      arch: 'x64',
      chromeVersion: '134.0.6998.166'
    })
    expect(win.userAgentMetadata.platform).toBe('Windows')
    expect(win.userAgentMetadata.architecture).toBe('x86')
    expect(win.userAgent).toContain('Windows NT 10.0; Win64; x64')
    expect(win.screen.devicePixelRatio).not.toBe(2)

    const linux = createDeterministicFingerprint('seed-linux-x64', undefined, {
      platform: 'linux',
      arch: 'x64',
      chromeVersion: '134.0.6998.166'
    })
    expect(linux.userAgentMetadata.platform).toBe('Linux')
    expect(linux.userAgentMetadata.architecture).toBe('x86')
    expect(linux.userAgent).toContain('X11; Linux x86_64')
  })

  it('falls back to Chromium 134 when process.versions.chrome is unavailable or malformed', () => {
    expect(resolveEmbeddedChromeVersion(undefined)).toBe(FALLBACK_CHROME_VERSION)
    expect(resolveEmbeddedChromeVersion('')).toBe(FALLBACK_CHROME_VERSION)
    expect(resolveEmbeddedChromeVersion('invalid')).toBe(FALLBACK_CHROME_VERSION)
    expect(resolveEmbeddedChromeVersion('134.0.6998.205')).toBe('134.0.6998.205')
  })

  it('differentiates OS minor version, screen, concurrency, memory, and noiseSeed across accounts', () => {
    const samples = Array.from({ length: 24 }, (_, idx) =>
      createDeterministicFingerprint(`account-seed-${idx}`, undefined, {
        platform: 'darwin',
        arch: 'arm64',
        chromeVersion: '134.0.6998.166'
      })
    )

    expect(new Set(samples.map((s) => s.userAgentMetadata.platformVersion)).size).toBeGreaterThan(1)
    expect(new Set(samples.map((s) => `${s.screen.width}x${s.screen.height}`)).size).toBeGreaterThan(
      1
    )
    expect(new Set(samples.map((s) => s.hardwareConcurrency)).size).toBeGreaterThan(1)
    expect(new Set(samples.map((s) => s.deviceMemory)).size).toBeGreaterThan(1)
    expect(new Set(samples.map((s) => s.noiseSeed)).size).toBe(24)
  })

  it('sends MacIntel navigator platform and macOS arm Client Hints via CDP', async () => {
    const fp = createDeterministicFingerprint('seed-cdp-mac', undefined, {
      platform: 'darwin',
      arch: 'arm64',
      chromeVersion: '134.0.6998.166'
    })

    const commands: Array<{ method: string; params?: Record<string, unknown> }> = []
    let attached = false
    const dbg: CdpDebuggerLike = {
      isAttached: () => attached,
      attach: () => {
        attached = true
      },
      detach: () => {
        attached = false
      },
      async sendCommand(method, params) {
        commands.push({ method, params })
        return {}
      }
    }

    const res = await applyFingerprintViaCdp({ debugger: dbg }, fp)
    expect(res.applied).toBe(true)

    const uaCmd = commands.find((c) => c.method === 'Network.setUserAgentOverride')
    expect(uaCmd?.params?.platform).toBe('MacIntel')
    expect(uaCmd?.params?.userAgentMetadata).toMatchObject({
      platform: 'macOS',
      architecture: 'arm',
      fullVersion: '134.0.6998.166'
    })
  })

  it('detects host platform mismatch and regenerates fingerprint while preserving geo settings', async () => {
    const store = makeStore()
    const legacyWinFp = createDeterministicFingerprint(
      'legacy-seed',
      { geoMode: 'locked', regionCode: 'JP' },
      {
        platform: 'win32',
        arch: 'x64',
        chromeVersion: '136.0.7103.93'
      }
    )

    expect(doesFingerprintMatchHostPlatform(legacyWinFp, 'darwin')).toBe(false)
    expect(doesFingerprintMatchHostPlatform(legacyWinFp, 'win32')).toBe(true)

    const acc = await store.createAccount({
      name: 'Muse Legacy',
      fingerprint: legacyWinFp
    })

    expect(acc.fingerprint.userAgentMetadata.platform).toBe('Windows')
    expect(acc.fingerprint.regionCode).toBe('JP')

    const regenerated = await store.updateAccount(acc.id, {
      regenerateFingerprint: true
    })

    expect(regenerated.fingerprint.profileSeed).not.toBe(acc.fingerprint.profileSeed)
    expect(doesFingerprintMatchHostPlatform(regenerated.fingerprint, process.platform)).toBe(true)
    expect(regenerated.fingerprint.geoMode).toBe('locked')
    expect(regenerated.fingerprint.regionCode).toBe('JP')
    expect(regenerated.fingerprint.timezone).toBe('Asia/Tokyo')
    expect(regenerated.fingerprint.locale).toBe('ja-JP')
  })
})
