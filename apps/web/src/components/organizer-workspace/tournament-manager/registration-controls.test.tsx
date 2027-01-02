// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DangerZoneCard } from './settings/danger-zone-card'
import { TournamentSettingsView } from './settings/tournament-settings-view'
import { RegistrationControls } from './registration-controls'
import type * as Convex from 'convex/react'
import type * as Router from '@tanstack/react-router'
import type { Root } from 'react-dom/client'
import type { FunctionReference } from 'convex/server'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { Route } from '@/routes/admin.tournaments.$tournamentId'

const mocks = vi.hoisted(() => ({
  preload: vi.fn(),
  managed: vi.fn(),
  pending: vi.fn(() => ({ count: 0 })),
  route: '',
  close: vi.fn(),
  download: vi.fn(),
}))
vi.mock('../organization-context', () => ({
  useOrganization: () => ({ selectedOrganizationId: 'org' }),
}))
vi.mock('convex/react', async (original) => ({
  ...(await original<typeof Convex>()),
  usePaginatedQuery: () => ({ results: [], status: 'Exhausted' }),
  useMutation: (ref: FunctionReference<'mutation'>) =>
    getFunctionName(ref).endsWith(':exportRoster')
      ? mocks.download
      : mocks.close,
  useQuery_experimental: mocks.preload,
  useQuery: (ref: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(ref)
    if (name.endsWith(':getTournamentSetup')) return { tournament, phases: [] }
    if (name.endsWith(':getInviteLink')) return null
    if (name.endsWith(':getDetailsMarkdown')) return null
    if (name.endsWith(':getManagedTournament')) return mocks.managed()
    if (name.endsWith(':getPendingReviewCount')) return mocks.pending()
    if (name === 'cardCatalog:latest') return null
    if (name === 'organizations:listSuspended') return []
    throw new Error(name)
  },
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof Router>()),
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ tournamentId: 'ABC123' }),
  }),
  useChildMatches: ({
    select,
  }: {
    select: (matches: Array<{ routeId: string }>) => boolean
  }) => select([{ routeId: mocks.route }]),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '' }),
  useSearch: () => ({}),
  Link: 'a',
  Navigate: ({ to }: { to: string }) => <span>Redirect {to}</span>,
  Outlet: () => <span>Child</span>,
}))
vi.mock('@/components/shared/workspace-subnav', () => ({
  WorkspaceSubnav: ({ items }: { items: Array<{ label: string }> }) => (
    <span>{items.map((item) => item.label).join(',')}</span>
  ),
}))
const tournament = {
  _id: 'event',
  name: 'Sign-up',
  visibility: 'public',
  publicCode: 'ABC123',
  startDate: Date.UTC(2028, 1, 2),
  timeZone: 'America/New_York',
  format: 'registration only',
  lifecycle: 'upcoming',
  registration: 'open',
  playerCapacity: 12,
  confirmedRegistrationCount: 1,
} as ManagedTournament
let root: Root
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    },
  )
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  mocks.managed.mockReturnValue({ tournament })
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
test.each(['pairings', 'timer', 'standings'])(
  'direct %s links redirect before starting competition queries',
  (child) => {
    const Page = Route.options.component!
    mocks.route = '/admin/tournaments/$tournamentId/' + child
    // Until the event is known to have no rounds, its board loads beside it.
    mocks.managed.mockReturnValueOnce(undefined)
    act(() => root.render(<Page />))
    expect(mocks.preload).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: { publicCode: expect.any(String) as string },
      }),
    )
    act(() => root.render(<Page />))
    expect(mocks.preload).toHaveBeenLastCalledWith(
      expect.objectContaining({ args: 'skip' }),
    )
    expect(document.body.textContent).toContain(
      'Registrations,Activity,Settings',
    )
    expect(document.body.textContent).toContain(
      'Redirect /admin/tournaments/$tournamentId',
    )
    expect(document.body.textContent).not.toContain('Child')
    mocks.route = '/admin/tournaments/$tournamentId/registrations'
    act(() => root.render(<Page />))
    expect(document.body.textContent).toContain('Child')
    mocks.managed.mockReturnValue(null)
    act(() => root.render(<Page />))
    expect(document.body.textContent).toBe('Tournament not found.')
  },
)

// Approval can be turned off while applications still wait for a decision.
test.each([
  ['setup', false],
  ['upcoming', true],
  ['in_progress', false],
  ['completed', false],
] as const)(
  'applications are counted only while they can be decided (%s)',
  (lifecycle, counted) => {
    const Page = Route.options.component!
    mocks.route = '/admin/tournaments/$tournamentId/registrations'
    mocks.managed.mockReturnValue({
      tournament: {
        ...tournament,
        lifecycle,
        registrationRequiresApproval: false,
      },
    })
    act(() => root.render(<Page />))
    expect(mocks.pending.mock.calls.length > 0).toBe(counted)
  },
)

test('download uses a fresh server response and close needs confirmation', async () => {
  const csv = 'Row,Display name\r\n1,"Test"\r\n'
  mocks.download.mockResolvedValue(csv)
  const create = vi.fn(() => 'blob:roster')
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() })
  const save = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  function render(
    lifecycle: ManagedTournament['lifecycle'],
    confirmedRegistrationCount = 1,
  ) {
    act(() =>
      root.render(
        <RegistrationControls
          tournament={{ ...tournament, lifecycle, confirmedRegistrationCount }}
        />,
      ),
    )
  }
  async function click(label: string) {
    const button = [...document.querySelectorAll('button')]
      .reverse()
      .find((el) => el.textContent === label)
    if (!button) throw new Error('Missing ' + label)
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
  }
  render('setup')
  expect(document.body.textContent).not.toContain('Download')
  render('upcoming')
  await click('Download confirmed roster (CSV)')
  expect(mocks.download).toHaveBeenCalledWith({ tournamentId: 'event' })
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ size: csv.length }),
  )
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.contexts[0]).toMatchObject({
    download: expect.stringMatching(
      /^confirmed-roster-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.csv$/,
    ),
  })
  await click('Close registration')
  expect(mocks.close).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('1 total')
  render('upcoming', 2)
  expect(document.body.textContent).not.toContain('permanently stops')
  await click('Close registration')
  expect(document.body.textContent).toContain('2 total')
  expect(mocks.close).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('permanently stops')
  await click('Close registration')
  expect(mocks.close).toHaveBeenCalledWith({
    tournamentId: 'event',
    expectedCount: 2,
  })
  render('completed')
  expect(document.body.textContent).not.toContain('Close registration')
  await click('Download confirmed roster (CSV)')
  expect(mocks.download).toHaveBeenCalledTimes(2)
  render('cancelled')
  expect(document.body.textContent).not.toContain('Download')
})

test('standalone drafts offer deletion without cancellation', async () => {
  await act(() =>
    root.render(
      <DangerZoneCard tournament={{ ...tournament, lifecycle: 'setup' }} />,
    ),
  )
  expect(document.body.textContent).toContain('Delete this event')
  expect(document.body.textContent).not.toContain('Cancel this event')
})

test('standalone settings never load payment or competition controls', async () => {
  await act(() =>
    root.render(<TournamentSettingsView tournamentId={tournament._id} />),
  )
  expect(document.body.textContent).toContain('Registration only')
  for (const label of [
    'Registration fields',
    'Invite only',
    'Automatic waitlist',
  ])
    expect(document.body.textContent).toContain(label)
  expect(document.body.textContent).not.toMatch(
    /entry fee|payout|pairings|decklists|phase settings|reminders|starting table/i,
  )
})
