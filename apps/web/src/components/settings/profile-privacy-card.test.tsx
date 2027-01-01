// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { FunctionReference } from 'convex/server'
import type * as Core from '@paper-pairings/core'

const update = vi.hoisted(() => vi.fn())
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useLivePlayerWrite: () => (fn: FunctionReference<'mutation'>, args: object) =>
    update(getFunctionName(fn), args),
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: 'jane' }),
}))
vi.mock('@tanstack/react-router', () => ({
  useBlocker: vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}))

const { ProfilePrivacyCard } = await import('./profile-privacy-card')

test('one privacy switch saving does not hold up the other', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const finish: Array<(error?: Error) => void> = []
  update.mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        finish.push((error) => (error ? reject(error) : resolve()))
      }),
  )
  const root = createRoot(
    document.body.appendChild(document.createElement('div')),
  )
  act(() => root.render(<ProfilePrivacyCard me={{ publicCode: 1 }} />))
  const [profile, history] = [
    ...document.querySelectorAll<HTMLButtonElement>('[role=switch]'),
  ]
  const read = (el: HTMLElement) => [
    el.getAttribute('aria-checked'),
    el.getAttribute('aria-busy'),
  ]
  act(() => {
    history.focus()
    history.click()
  })
  expect(read(history)).toEqual(['false', 'true'])
  expect(document.activeElement).toBe(history)
  act(() => history.click())
  act(() => profile.click())
  expect(update.mock.calls).toEqual([
    ['users:updateMyProfileSettings', { historyVisibility: 'private' }],
    ['users:updateMyProfileSettings', { profileVisibility: 'private' }],
  ])
  // A refused save puts that switch back and leaves the other one saving.
  await act(() => {
    finish[0](new Error('offline'))
    return Promise.resolve()
  })
  expect(read(history)).toEqual(['true', 'false'])
  expect(read(profile)).toEqual(['false', 'true'])
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
