// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SeriesPublicPage } from './series-public-page'
import type { SeriesPage, SeriesSession } from '@paper-pairings/core'
import type { Root } from 'react-dom/client'
import type * as Core from '@paper-pairings/core'

type State = { read: ReturnType<typeof Core.useSeriesPage> }
type Resolved = { seriesCode: string; inviteCode?: string } | null
const join = vi.hoisted((): { resolved: Resolved } => ({ resolved: null }))
vi.mock('convex/react', () => ({ useQuery: () => join.resolved }))
const state = vi.hoisted(() => {
  const initial: State = { read: { state: 'loading' } }
  return initial
})
vi.mock('@paper-pairings/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  useSeriesPage: () => state.read,
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ user: null, loading: false, refreshAuth: vi.fn() }),
}))
vi.mock('./tournament-public-page', () => ({
  TournamentPublicPageContent: (props: object) => (
    <output>{JSON.stringify(props)}</output>
  ),
}))
vi.mock('@/hooks/use-client-clock', () => ({ useClientClock: () => 1500 }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
  SiteShellBackLink: () => null,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    params,
    search,
    children,
  }: {
    params?: { tournamentId?: string }
    search?: { invite?: string }
    children?: React.ReactNode
  }) => (
    <a href={`${params?.tournamentId}?${search?.invite ?? ''}`}>{children}</a>
  ),
}))

const session = (
  publicCode: string,
  change: Partial<SeriesSession> = {},
): SeriesSession => ({
  _id: publicCode as SeriesSession['_id'],
  name: `Pod ${publicCode}`,
  publicCode,
  format: 'draft',
  lifecycle: 'upcoming',
  registration: 'open',
  startDate: 2000,
  onDemand: { opensAt: 1000, closesAt: 2000 },
  timeZone: 'UTC',
  playerCapacity: 8,
  registeredCount: 3,
  entryStatus: undefined,
  participationStatus: undefined,
  awaitingReview: false,
  canClaim: false,
  queueBusy: false,
  forming: false,
  checkInBy: undefined,
  checkedIn: false,
  registrationRequiresApproval: false,
  ...change,
})

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function render(
  sessions: SeriesPage['sessions'],
  offerApp = false,
  organizer: Partial<SeriesPage> = {},
) {
  state.read = {
    state: 'ready',
    page: {
      name: 'Pod',
      publicCode: 'PDS234',
      organizationName: 'Shop',
      organizerReviewed: true,
      suspended: false,
      line: null,
      sessions,
      ...organizer,
    },
  }
  act(() =>
    root.render(
      <SeriesPublicPage
        publicCode="PDS234"
        inviteCode="ABCDEFGHJK"
        offerApp={offerApp}
      />,
    ),
  )
}
// Each heading with the sessions it lists.
const groups = () =>
  [...container.querySelectorAll('section')].map((section) => [
    section.querySelector('h2')!.textContent,
    ...[...section.querySelectorAll('a')].map((a) => a.getAttribute('href')),
  ])

test('lists the viewer’s seats, then what has room, then the rest', () => {
  render([
    session('CCC'),
    session('BBB', { onDemand: undefined, registeredCount: 8 }),
    session('AAA', { lifecycle: 'in_progress', entryStatus: 'confirmed' }),
  ])
  expect(groups()).toEqual([
    ['Your sessions', 'AAA?ABCDEFGHJK'],
    ['Open now', 'CCC?ABCDEFGHJK'],
    ['Other sessions', 'BBB?ABCDEFGHJK'],
  ])
  expect(container.textContent).toContain('3 of 8 players')
  expect(container.textContent).not.toContain('has room right now')
})

test('says when nothing has room', () => {
  render([session('AAA', { onDemand: undefined, registeredCount: 8 })])
  expect(container.textContent).toContain('No session has room right now.')
})

test('labels an unreviewed organizer', () => {
  render([session('AAA')], false, { organizerReviewed: false })
  expect(container.textContent).toContain(
    'Hosted by Shop · Unreviewed organizer',
  )
})

test('a suspended organizer’s sessions take nobody', () => {
  render([session('AAA', { entryStatus: 'pending' })], false, {
    organizationName: null,
    suspended: true,
  })
  expect(groups()).toEqual([['Your sessions', 'AAA?ABCDEFGHJK']])
  expect(container.textContent).toContain('This event is suspended')
  expect(container.textContent).not.toMatch(/Hosted by|Payment needed|room/)
})

test('hands the app the code that opened the page', () => {
  const link = () => container.querySelector('a[href^="paperpairings:"]')
  join.resolved = { seriesCode: 'PDS234', inviteCode: 'ABCDEFGHJK' }
  render([session('AAA')])
  expect(link()).toBeNull()
  render([session('AAA')], true)
  expect(link()?.getAttribute('href')).toBe('paperpairings://join/ABCDEFGHJK')
  // Replaced since: the app could no longer open it.
  join.resolved = null
  render([session('AAA')], true)
  expect(link()).toBeNull()
})

test('an on-demand event’s series is where players join its line', () => {
  const line = { publicCode: 'LNE234' } as SeriesPage['line']
  const shown = () => JSON.parse(container.querySelector('output')!.textContent)
  render([session('AAA')], false, { line })
  expect(shown()).toEqual({ publicCode: 'LNE234', inviteCode: 'ABCDEFGHJK' })
  render([session('AAA')], true, { line })
  expect(shown().joinCode).toBe('ABCDEFGHJK')
  // Closed: its sessions are all there is to see.
  render([session('AAA', { forming: true, registration: 'closed' })])
  expect(container.querySelector('output')).toBeNull()
  expect(groups()).toEqual([['Other sessions', 'AAA?ABCDEFGHJK']])
  expect(container.textContent).toContain('Checking in')
})

test('a hidden series offers sign-in, and an unknown one is not found', () => {
  const show = (read: typeof state.read) => {
    state.read = read
    act(() =>
      root.render(<SeriesPublicPage publicCode="PDS234" offerApp={false} />),
    )
    return container.textContent
  }
  expect(show({ state: 'signInToView' })).toContain('Sign in to view')
  expect(show({ state: 'notFound' })).toContain('Event not found')
})
