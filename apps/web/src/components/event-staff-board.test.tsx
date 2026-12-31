// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { EventStaffBoard } from './event-staff-board'

const state = vi.hoisted(() => ({
  viewer: 'ready',
  read: vi.fn(),
  write: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: state.read,
  useMutation: () => state.write,
}))
vi.mock('@paper-pairings/core', () => ({
  useViewerAuthGate: () => state.viewer,
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => state }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
  SiteShellBackLink: () => null,
}))

test('an open assignment discards stale entries, hides private tables on revocation and gates sign-in', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = () => act(() => root.render(<EventStaffBoard link="grant" />))
  const show = (role: string, expected: string) =>
    state.read.mockReturnValue({
      name: 'Private cup',
      role,
      round: {
        name: 'Round 2',
        bestOf: 3,
        allowDraws: true,
        tables: [
          {
            table: 9,
            players: [{ name: 'Avery' }, { name: 'Sky' }],
            pending: true,
            minutes: 0,
            edit:
              role === 'coverage' || !expected
                ? null
                : { matchId: 'match', expected },
          },
        ],
      },
    })
  try {
    show('judge', 'first')
    await render()
    expect(state.read).toHaveBeenLastCalledWith(expect.anything(), {
      link: 'grant',
    })
    expect(container.textContent).toContain('Avery')
    const reason = container.querySelector<HTMLInputElement>('[name="reason"]')!
    reason.value = 'Unsubmitted private reason'
    show('judge', 'new')
    await render()
    expect(container.contains(reason)).toBe(false)
    expect(
      container.querySelector<HTMLInputElement>('[name="reason"]')?.value,
    ).toBe('')
    state.read.mockReturnValue(null)
    await render()
    expect(container.textContent).toContain('unavailable')
    expect(container.textContent).not.toContain('Private cup')
    expect(container.textContent).not.toContain('Avery')
    expect(container.querySelector('form')).toBeNull()
    show('coverage', '')
    await render()
    expect(container.textContent).toContain('Table 9')
    expect(container.querySelector('form')).toBeNull()
    show('scorekeeper', 'score')
    await render()
    expect(container.querySelector('[name="first"]')).toBeTruthy()
    expect(container.querySelector('[name="reason"]')).toBeNull()
    show('scorekeeper', '')
    await render()
    expect(container.textContent).toContain(
      'Ask an organizer to record this score',
    )
    expect(container.querySelector('form')).toBeNull()
    state.viewer = 'signedOut'
    await render()
    expect(state.read).toHaveBeenLastCalledWith(expect.anything(), 'skip')
    expect(container.textContent).not.toContain('Sky')
    expect(state.write).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
