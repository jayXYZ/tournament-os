// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import type * as Core from '@paper-pairings/core'

const pass = ({ children }: { children?: ReactNode }) => <>{children}</>
const mocks = vi.hoisted(() => ({ me: vi.fn() }))
vi.mock('convex/react', () => ({
  AuthLoading: () => null,
  Unauthenticated: () => null,
  Authenticated: pass,
  useQuery: mocks.me,
}))
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useLivePlayerWrite: () => vi.fn(),
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: 'jane' }),
}))
vi.mock('@/hooks/use-ensure-user-row', () => ({
  useEnsureUserRow: () => ({ failure: null }),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: pass,
  SiteShellBackLink: () => null,
}))
vi.mock('@/components/settings/notifications', () => ({
  AccountNotifications: () => null,
}))
vi.mock('@/components/settings/profile-privacy-card', () => ({
  ProfilePrivacyCard: () => null,
}))

const { PlayerSettingsPage } = await import('./player-settings-page')

test('names saved in account setup fill the form on a settings page already open', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const root = createRoot(
    document.body.appendChild(document.createElement('div')),
  )
  const show = (me: object) => {
    mocks.me.mockReturnValue(me)
    act(() => root.render(<PlayerSettingsPage />))
  }
  show({ _id: 'user' })
  expect(document.querySelector('input')).toBeNull()
  show({
    _id: 'user',
    playerNames: {
      username: 'Nightfall',
      firstName: 'Jane',
      lastName: 'Doe',
      listedAs: 'username',
    },
  })
  expect(
    [...document.querySelectorAll('input')].map(({ value }) => value),
  ).toEqual(expect.arrayContaining(['Nightfall', 'Jane', 'Doe']))
  expect(
    document.querySelector('[role=radio][data-state=checked]'),
  ).toHaveProperty('value', 'username')
  // Nothing to save until a name changes, and Cancel puts the saved one back.
  const buttons = () =>
    [...document.querySelectorAll('button:not([role])')].map(
      (el) => el.textContent,
    )
  expect(buttons()).toEqual([])
  const username = document.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(username, 'Daybreak')
    username.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(buttons()).toEqual(['Save player name', 'Cancel'])
  act(() =>
    document
      .querySelector<HTMLButtonElement>('button[type=button]:not([role])')!
      .click(),
  )
  expect(username.value).toBe('Nightfall')
  expect(buttons()).toEqual([])
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
