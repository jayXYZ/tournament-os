import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  formatInviteCode,
  joinPath,
  joinQrCaption,
  joinUrl,
  outputUrl,
} from './join-link'

describe('join links', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('uses the configured site without doubling the slash', () => {
    vi.stubEnv('VITE_WEB_APP_ORIGIN', 'https://events.example.test/')
    expect(joinUrl('7K3M9Q')).toBe('https://events.example.test/join/7K3M9Q')
  })

  it('falls back only on a loopback development server', () => {
    vi.stubEnv('VITE_WEB_APP_ORIGIN', '')
    vi.stubEnv('DEV', true)
    vi.stubGlobal('window', { location: new URL('http://localhost:3000') })
    expect(joinUrl('7K3M9Q')).toBe('http://localhost:3000/join/7K3M9Q')
    vi.stubGlobal('window', {
      location: new URL('https://preview.example.test'),
    })
    expect(joinUrl('7K3M9Q')).toBeNull()
    vi.stubGlobal('window', { location: new URL('http://localhost:3000') })
    vi.stubEnv('DEV', false)
    expect(joinUrl('7K3M9Q')).toBeNull()
  })
  it.each([
    '',
    'http://example.com',
    'https://user@example.com',
    'https://example.com/?test=1',
  ])('disables sharing without a canonical HTTPS origin (%s)', (origin) => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_WEB_APP_ORIGIN', origin)
    expect(joinUrl('7K3M9Q')).toBeNull()
  })

  it('builds OBS links on the broadcast site only', () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_WEB_APP_ORIGIN', 'https://events.example.test')
    for (const missing of [undefined, '']) {
      vi.stubEnv('VITE_BROADCAST_ORIGIN', missing)
      expect(outputUrl('match', '7K3M9Q')).toBeNull()
    }
    vi.stubEnv('VITE_BROADCAST_ORIGIN', 'https://overlay.example.test/')
    expect(outputUrl('match', '7K3M9Q')).toBe(
      'https://overlay.example.test/o/match/7K3M9Q',
    )
  })

  it('puts either kind of code under /join', () => {
    expect(joinPath('7K3M9Q')).toBe('/join/7K3M9Q')
    expect(joinPath('ABCDEFGHJK')).toBe('/join/ABCDEFGHJK')
  })

  it('splits an invite code into two groups of five', () => {
    expect(formatInviteCode('ABCDEFGHJK')).toBe('ABCDE-FGHJK')
  })

  it.each([
    [{ registrationRequiresApproval: false }, 'Scan to join'],
    [
      { registrationRequiresApproval: false, entryFeeCents: 1500 },
      'Scan to register — $15.00 entry',
    ],
    [{ registrationRequiresApproval: true }, 'Scan to request a spot'],
    // Approval comes first: scanning files an application either way, and
    // payment only follows approval.
    [
      { registrationRequiresApproval: true, entryFeeCents: 1500 },
      'Scan to request a spot',
    ],
  ])('captions %j as %j', (tournament, caption) => {
    expect(joinQrCaption(tournament)).toBe(caption)
  })
})
