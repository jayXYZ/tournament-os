// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ConvexError } from 'convex/values'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Root } from 'react-dom/client'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  useConvexAuth: vi.fn(),
  useQuery: vi.fn(),
  save: vi.fn(),
  subject: vi.fn(),
  signOut: vi.fn(),
}))
vi.mock('@paper-pairings/core/player-writes', () => ({
  useLivePlayerWrite: (subject: string | null) => {
    mocks.subject(subject)
    return mocks.save
  },
}))
vi.mock('convex/react', () => ({
  useConvexAuth: mocks.useConvexAuth,
  useQuery: mocks.useQuery,
  useMutation: () => () => {
    throw new Error('Unexpected queued write')
  },
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: mocks.auth }))

const { AccountSetup } = await import('./account-setup')

let root: Root
// jsdom has no modal dialogs.
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.open = true
})

function signIn(userId: string, firstName = 'Jane') {
  mocks.auth.mockReturnValue({
    userId,
    user: { firstName, lastName: 'Doe' },
    signOut: mocks.signOut,
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.resetAllMocks()
  HTMLDialogElement.prototype.showModal = showModal
  mocks.useConvexAuth.mockReturnValue({
    isLoading: false,
    isAuthenticated: true,
  })
  mocks.useQuery.mockReturnValue(true)
  mocks.save.mockResolvedValue('user')
  signIn('jane')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

// Resolves once the dialog's own download has.
const render = () =>
  act(async () => {
    root.render(<AccountSetup />)
    await import('./account-setup-dialog')
  })
const dialog = () => document.querySelector('[role=dialog]')
function field(label: string) {
  const target = [...document.querySelectorAll('label')].find(
    (el) => el.textContent === label,
  )
  return document.getElementById(target!.htmlFor) as HTMLInputElement
}
function type(label: string, value: string) {
  const input = field(label)
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const submit = () =>
  act(async () => {
    document.querySelector('form')!.requestSubmit()
    await Promise.resolve()
  })
// Click the whole choice card, as a player does, not the radio inside it.
const choose = (value: string) =>
  act(() =>
    document
      .querySelector(`[role=radio][value=${value}]`)!
      .closest('label')!
      .click(),
  )

test('opens only for a verified viewer with setup to do, and cannot be dismissed', async () => {
  mocks.useQuery.mockReturnValue(false)
  await render()
  expect(dialog()).toBeNull()
  mocks.useQuery.mockReturnValue(true)
  await render()
  expect(dialog()).not.toBeNull()
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(dialog()).not.toBeNull()
  mocks.auth.mockReturnValue({ user: null, signOut: mocks.signOut })
  await render()
  expect(dialog()).toBeNull()
})

test('requires every field and an explicit listing choice before saving', async () => {
  await render()
  expect(field('First name').value).toBe('Jane')
  expect(document.querySelector('[role=radio][data-state=checked]')).toBeNull()
  await submit()
  expect(mocks.save).not.toHaveBeenCalled()
  expect(dialog()!.textContent).toContain('Choose a username.')
  expect(dialog()!.textContent).toContain('Choose how you want to be listed.')
  const group = document.querySelector('[role=radiogroup]')!
  expect(
    group
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)!.textContent),
  ).toContain('Choose how you want to be listed.')

  type('Username', 'Nightfall')
  expect(dialog()!.textContent).not.toContain('Choose a username.')
  choose('username')
  expect(
    document.querySelector('[role=radio][data-state=checked]'),
  ).toHaveProperty('value', 'username')
  const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id)
  expect(new Set(ids).size).toBe(ids.length)
  await submit()
  expect(mocks.subject).toHaveBeenLastCalledWith('jane')
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    username: 'Nightfall',
    firstName: 'Jane',
    lastName: 'Doe',
    listedAs: 'username',
  })
})

test('keeps the form and shows a taken username, through a token refresh', async () => {
  await render()
  type('Username', 'Nightfall')
  choose('realName')
  mocks.save.mockRejectedValueOnce(new ConvexError('That username is taken.'))
  await submit()
  expect(dialog()!.textContent).toContain('That username is taken.')
  mocks.useQuery.mockReturnValue(undefined)
  await render()
  expect(field('Username').value).toBe('Nightfall')
})

test('a different account never inherits an open form', async () => {
  await render()
  type('Username', 'Nightfall')
  mocks.useQuery.mockReturnValue(undefined)
  signIn('someone-else', 'Sam')
  await render()
  expect(dialog()).toBeNull()
  mocks.useQuery.mockReturnValue(true)
  await render()
  expect(field('Username').value).toBe('')
  expect(field('First name').value).toBe('Sam')
})

// Loads a fresh copy of the root code whose dialog download does as told.
async function renderDownload(download: () => Promise<never>) {
  vi.resetModules()
  vi.doMock('./account-setup-dialog', download)
  const fresh = await import('./account-setup')
  await act(async () => {
    root.render(<fresh.AccountSetup />)
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  return document.querySelector('dialog')!
}

describe('before the dialog has downloaded', () => {
  afterEach(() => {
    vi.doUnmock('./account-setup-dialog')
    vi.resetModules()
  })

  test('setup blocks the page while the download is pending', async () => {
    const notice = await renderDownload(() => new Promise(() => {}))
    expect(notice.textContent).toBe('Loading account setup…')
    expect(showModal).toHaveBeenCalledOnce()
    const escape = new Event('cancel', { cancelable: true })
    act(() => void notice.dispatchEvent(escape))
    expect(escape.defaultPrevented).toBe(true)
    // A browser that closes it anyway finds it open again.
    act(() => {
      notice.open = false
      notice.dispatchEvent(new Event('close'))
    })
    expect(showModal).toHaveBeenCalledTimes(2)
    expect(notice.open).toBe(true)
  })

  test('a failed download still blocks the page, and offers a reload or sign-out', async () => {
    const notice = await renderDownload(() =>
      Promise.reject(new Error('Failed to fetch dynamically imported module')),
    )
    expect(notice.open).toBe(true)
    expect(
      document.getElementById(notice.getAttribute('aria-labelledby')!)!
        .textContent,
    ).toBe('Account setup didn’t load')
    const [signOut, reload] = notice.querySelectorAll('button')
    expect(reload.textContent).toBe('Reload')
    expect(document.activeElement).toBe(reload)
    expect(signOut.textContent).toBe('Sign out')
    act(() => signOut.click())
    expect(mocks.signOut).toHaveBeenCalledOnce()
  })
})
