// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { useRegistrationInputs } from './registration-fields'
import type { PlayerTournamentEvent } from '@paper-pairings/core'
import {
  omitInvitationLinks,
  rememberInvitation,
} from '@/lib/personal-invitation'

const state = vi.hoisted(() => ({
  viewer: 'signedOut',
  userId: 'player',
  resolve: vi.fn(),
  read: vi.fn(),
  signOut: vi.fn(),
  refreshAuth: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => state.read,
  useQuery: (_: unknown, args: unknown) =>
    args === 'skip' ? undefined : state.resolve(args),
}))
vi.mock('@paper-pairings/core', () => ({
  useViewerAuthGate: () => state.viewer,
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => state }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}))
vi.mock('@/components/tournament-public-page', () => ({
  TournamentPublicPage: ({ publicCode }: { publicCode: string }) => (
    <div>{publicCode}</div>
  ),
  TournamentPublicPageContent: ({
    publicCode,
    invitation,
  }: {
    publicCode: string
    invitation: { reference: string; event: PlayerTournamentEvent }
  }) => {
    const { inputs } = useRegistrationInputs(
      invitation.event.tournament.registrationFields,
      false,
    )
    return (
      <div data-grant={invitation.reference}>
        {publicCode}
        {invitation.event.convention?.scheduleWarning}
        {inputs ?? <input aria-label="Qualifier" />}
      </div>
    )
  },
}))
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => options,
}))
const { Route } = await import('@/routes/invitation')
const Page = (Route as unknown as { component: () => React.ReactNode })
  .component

test('the reference stays in this tab across sign-in and account switch, outside redirect URLs', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const reference = crypto.randomUUID()
  history.replaceState(null, '', '/invitation#' + reference)
  rememberInvitation()
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    expect(location.href).toBe(location.origin + '/invitation')
    await act(() => root.render(<Page />))
    expect(state.resolve).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Sign in')
    await act(() => container.querySelector('button')!.click())
    expect(state.refreshAuth).toHaveBeenCalled()
    state.viewer = 'ready'
    state.resolve.mockReturnValue(null)
    await act(() => root.render(<Page key="other" />))
    expect(state.resolve).toHaveBeenCalledWith({ reference })
    expect(container.textContent).toContain('Switch accounts')
    expect(container.textContent).not.toContain('@')
    await act(() => container.querySelector('button')!.click())
    expect(state.signOut).toHaveBeenCalledWith({
      redirectUrl: location.origin + '/invitation',
    })
    expect(state.read).not.toHaveBeenCalled()
    state.read
      .mockRejectedValueOnce(new Error('Temporary error'))
      .mockResolvedValue({
        event: { tournament: { publicCode: 'CUP123' } },
        remainingMs: 60000,
      })
    state.resolve.mockReturnValue({
      kind: 'check',
      revision: 'a',
      formRevision: 'form',
    })
    await act(() => root.render(<Page key="recipient" />))
    expect(container.textContent).toContain('Try again')
    expect(container.textContent).not.toContain('Switch accounts')
    await act(() => container.querySelector('button')!.click())
    expect(state.read).toHaveBeenLastCalledWith({ reference })
    expect(container.textContent).toBe('CUP123')
    expect(
      container.querySelector('[data-grant]')?.getAttribute('data-grant'),
    ).toBe(reference)
    state.resolve.mockReturnValue({ kind: 'entry', publicCode: 'CUP123' })
    await act(() => root.render(<Page key="recipient" />))
    expect(container.textContent).toBe('CUP123')
    expect(container.querySelector('[data-grant]')).toBeNull()
    state.resolve.mockReturnValue(null)
    await act(() => root.render(<Page key="recipient" />))
    expect(container.textContent).not.toContain('CUP123')
  } finally {
    await act(() => root.unmount())
    sessionStorage.clear()
    history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  }
})

test.each([true, false])(
  'bad links and storage failure have different recovery instructions (blocked %s)',
  async (blocked) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    history.replaceState(null, '', '/invitation#broken')
    if (blocked)
      vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
        throw new Error('Storage blocked')
      })
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(() => root.render(<Page />))
      expect(container.textContent).toContain(
        blocked
          ? 'Allow session storage'
          : 'Reopen the link from your invitation email',
      )
    } finally {
      await act(() => root.unmount())
      vi.restoreAllMocks()
      sessionStorage.clear()
      history.replaceState(null, '', '/')
      vi.unstubAllGlobals()
    }
  },
)

test('monitoring drops navigation breadcrumbs carrying an invitation in either direction', () => {
  const ref = crypto.randomUUID()
  const link = '/invitation#' + ref
  for (const data of [
    { from: '/', to: link },
    { from: '/invitation', to: '#' + ref },
    { from: location.origin + link, to: '/invitation' },
  ]) {
    expect(omitInvitationLinks({ category: 'navigation', data })).toBeNull()
  }
  const ordinary = {
    category: 'navigation',
    data: { from: '/invitation', to: '/' },
  }
  expect(omitInvitationLinks(ordinary)).toEqual(ordinary)
})

test('warning refreshes keep private answers without extending the grant', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const reference = crypto.randomUUID()
  history.replaceState(null, '', '/invitation#' + reference)
  const container = document.createElement('div')
  const root = createRoot(container)
  const snapshot = (scheduleWarning?: string) => ({
    event: {
      tournament: {
        publicCode: 'CUP123',
        registrationFields: { publisher: 'required', eligibility: 'required' },
      },
      convention: { scheduleWarning },
    },
    remainingMs: 1000,
  })
  const render = async (revision: string, formRevision = 'form') => {
    state.resolve.mockReturnValue({ kind: 'check', revision, formRevision })
    await act(() => root.render(<Page />))
  }
  const publisher = () =>
    container.querySelector<HTMLInputElement>('input:not([type=checkbox])')!
  const eligibility = () =>
    container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  const answer = () =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(publisher(), 'ABC-123')
      publisher().dispatchEvent(new Event('input', { bubbles: true }))
      eligibility().click()
    })
  try {
    state.viewer = 'ready'
    state.read.mockResolvedValue(snapshot())
    await render('initial')
    answer()
    const field = publisher()
    await act(() => vi.advanceTimersByTimeAsync(400))
    state.read
      .mockRejectedValueOnce(new Error('Temporary error'))
      .mockResolvedValue(snapshot('same_start'))
    await render('warning')
    expect(container.textContent).toContain('Try again')
    expect(publisher()).toBe(field)
    expect(publisher().value).toBe('ABC-123')
    await act(() => container.querySelector('button')!.click())
    expect(container.textContent).not.toContain('Try again')
    expect(container.textContent).toContain('same_start')
    expect(publisher()).toBe(field)
    expect(publisher().value).toBe('ABC-123')
    expect(eligibility().checked).toBe(true)
    let complete!: (value: ReturnType<typeof snapshot>) => void
    state.read.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve
      }),
    )
    await render('clear')
    expect(container.textContent).not.toContain('same_start')
    expect(publisher().value).toBe('ABC-123')
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(publisher()).toBeNull()
    await act(() => complete(snapshot()))
    expect(publisher()).toBeNull()
    await render('new', 'next')
    answer()
    await render('changed', 'changed-admission')
    expect(publisher().value).toBe('')
    expect(eligibility().checked).toBe(false)
    answer()
    state.userId = 'other'
    await render('changed', 'changed-admission')
    expect(publisher().value).toBe('')
    expect(eligibility().checked).toBe(false)
    state.resolve.mockReturnValue(null)
    await act(() => root.render(<Page />))
    expect(publisher()).toBeNull()
    expect(container.textContent).not.toContain('CUP123')
  } finally {
    await act(() => root.unmount())
    state.viewer = 'signedOut'
    state.userId = 'player'
    sessionStorage.clear()
    history.replaceState(null, '', '/')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

test('a capacity refresh preserves the draft and focus only for the same recipient and link', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const render = () => act(() => root.render(<Page />))
  const input = () => host.querySelector('input')!
  state.viewer = 'ready'
  state.userId = 'first'
  state.resolve.mockReturnValue({
    kind: 'check',
    revision: 'initial',
    formRevision: 'same-form',
  })
  state.read.mockResolvedValue({
    event: { tournament: { publicCode: 'CUP123' } },
    remainingMs: 60000,
  })
  history.replaceState(null, '', '/invitation#' + crypto.randomUUID())
  try {
    await render()
    input().focus()
    input().value = 'SYN-0042'
    state.resolve.mockReturnValue({
      kind: 'check',
      revision: 'capacity',
      formRevision: 'same-form',
    })
    await render()
    expect(input().value).toBe('SYN-0042')
    expect(document.activeElement).toBe(input())
    state.userId = 'second'
    await render()
    expect(input().value).toBe('')
    input().value = 'SYN-NEW'
    history.replaceState(null, '', '/invitation#' + crypto.randomUUID())
    await act(() => {
      window.dispatchEvent(new Event('hashchange'))
    })
    expect(input().value).toBe('')
  } finally {
    await act(() => root.unmount())
    host.remove()
    sessionStorage.clear()
    history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  }
})

test('a stalled capacity refresh cannot extend the current invitation deadline', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  state.viewer = 'ready'
  state.resolve.mockReturnValue({ kind: 'check', revision: 'before' })
  state.read.mockResolvedValueOnce({
    event: { tournament: { publicCode: 'CUP123' } },
    remainingMs: 1000,
  })
  history.replaceState(null, '', '/invitation#' + crypto.randomUUID())
  try {
    await act(() => root.render(<Page />))
    expect(host.textContent).toBe('CUP123')
    await act(() => vi.advanceTimersByTimeAsync(750))
    state.read.mockImplementationOnce(() => new Promise(() => {}))
    state.resolve.mockReturnValue({ kind: 'check', revision: 'after' })
    await act(() => root.render(<Page />))
    expect(host.textContent).toBe('CUP123')
    await act(() => vi.advanceTimersByTimeAsync(250))
    expect(host.textContent).toContain('unavailable')
    expect(host.querySelector('input')).toBeNull()
  } finally {
    await act(() => root.unmount())
    sessionStorage.clear()
    history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
