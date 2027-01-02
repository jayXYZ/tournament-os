// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { FunctionReference } from 'convex/server'
import type { Root } from 'react-dom/client'
import type * as Core from '@paper-pairings/core'
import type * as Router from '@tanstack/react-router'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'

// Characterization rows for the public event page's RegistrationPanel
// (docs/plans/qr-join.md PR 3): one row per branch the panel has, asserting
// what it renders — badges, buttons, links, and notes in document order —
// and, for the actions, which server call each button makes. They pin the
// panel's behavior so moving it onto the shared derivation in
// @paper-pairings/core can be checked against them.
//
// The data hooks are stubbed at their seams: Convex's useQuery answers the
// event and the fee preview, the core hooks answer the auth gate, the
// registration row, and the refund flag, and the web order hook answers the
// order. A null tournament id skips a hook, as the real ones do.

type Gate = 'pending' | 'signedOut' | 'unverified' | 'ready'

type Answers = {
  event: unknown
  viewer: Gate
  registration: unknown
  order: unknown
  refundFlag: unknown
  feePreview: unknown
  seat: unknown
  missed: Core.MissedCheckIn | null
  seriesPage: unknown
}

const state = vi.hoisted(() => {
  const answers: Answers = {
    event: undefined,
    viewer: 'ready',
    registration: undefined,
    order: undefined,
    refundFlag: undefined,
    feePreview: undefined,
    seat: null,
    missed: null,
    seriesPage: undefined,
  }
  return {
    answers,
    connection: vi.fn(),
    subject: vi.fn(),
    resolveJoinCode: vi.fn(),
    registerSelf: vi.fn(),
    checkInSelf: vi.fn(),
    mine: vi.fn(),
    decide: vi.fn(),
    cancelMyRegistration: vi.fn(),
    createEntryCheckout: vi.fn(),
    refreshAuth: vi.fn(),
    restartAuth: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn() },
  }
})

vi.mock('convex/react', () => ({
  useConvexConnectionState: state.connection,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: FunctionReference<'query'>
    args: unknown
  }) => {
    expect(getFunctionName(query)).toBe('users:viewerSubject')
    const data = args === 'skip' ? undefined : state.subject(args)
    if (data instanceof Error) return { status: 'error', error: data }
    return data === undefined
      ? { status: 'pending' }
      : { status: 'success', data }
  },
  useQuery: (query: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(query)
    if (name === 'tournaments/lifecycle:getPublicTournament') {
      return state.answers.event
    }
    if (name === 'tournaments/invites:resolveJoinCode') {
      return state.resolveJoinCode(args)
    }
    if (name === 'tournaments/registrationFields:mine') return state.mine()
    if (name === 'payments/queries:getFeePreview')
      return state.answers.feePreview
    // The results section below the panel (tournament-public-results.test.tsx
    // covers it); these rows only look at the panel, so it stays loading.
    if (name.startsWith('tournaments/publicResults:')) return undefined
    throw new Error(`Unexpected query ${name}`)
  },
  useQueries: () => ({}),
  useMutation: (mutation: FunctionReference<'mutation'>) => {
    const name = getFunctionName(mutation)
    if (name === 'tournaments/registrationFields:decide') return state.decide
    if (name === 'tournaments/registrations:registerSelf') {
      return state.registerSelf
    }
    if (name === 'tournaments/registrations:cancelMyRegistration') {
      return state.cancelMyRegistration
    }
    throw new Error(`Unexpected mutation ${name}`)
  },
  useAction: () => state.createEntryCheckout,
}))

vi.mock('@paper-pairings/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  useViewerAuthGate: () => state.answers.viewer,
  useMyRegistration: (id: string | null) =>
    id === null ? undefined : state.answers.registration,
  useMyRefundFlag: (id: string | null) =>
    id === null ? undefined : state.answers.refundFlag,
  useRestartConvexAuth: () => state.restartAuth,
  useMissedCheckIn: (id: string | null) =>
    id === null ? undefined : state.answers.missed,
  useMySeat: (id: string | null) =>
    id === null ? undefined : state.answers.seat,
  useCheckInSelf: () => state.checkInSelf,
  useSeriesPage: () =>
    state.answers.seriesPage
      ? { state: 'ready', page: state.answers.seriesPage }
      : { state: 'loading' },
}))

vi.mock('@/hooks/use-my-order', () => ({
  useMyEntryOrder: (id: string | null) =>
    id === null ? undefined : state.answers.order,
}))

vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({
    userId: state.answers.viewer === 'signedOut' ? undefined : 'player',
    user:
      state.answers.viewer === 'signedOut' ? null : { email: 'p@example.com' },
    loading: state.answers.viewer === 'pending',
    refreshAuth: state.refreshAuth,
    signOut: vi.fn(),
  }),
}))

vi.mock('sonner', () => ({ toast: state.toast }))

// The router's Link needs a router; a plain anchor with the resolved path is
// all these rows look at.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    children?: React.ReactNode
  }) => (
    <a
      {...rest}
      href={to.replace(/\$(\w+)/g, (_, key: string) => params?.[key] ?? '')}
    >
      {children}
    </a>
  ),
}))

const { TournamentPublicPageContent } = await import('./tournament-public-page')

const tournamentId = 'tournament-1' as Id<'tournaments'>
const publicCode = '7K3M9Q'
const inviteCode = 'ABCDEFGHJK'
const capacity = 16

const feePreview = {
  entryFeeCents: 1500,
  platformFeeCents: 75,
  processingFeeCents: 77,
  totalCents: 1652,
  currency: 'usd',
}

type Lifecycle = Doc<'tournaments'>['lifecycle']
type Row = Pick<
  Doc<'tournamentRegistrations'>,
  'entryStatus' | 'participationStatus' | 'awaitingReview' | 'admissionRevision'
>
type Order = {
  orderId: string
  status: string
  purpose: 'registration' | 'post_approval'
  cancelOutcome:
    'hold_released' | 'full_refund' | 'entry_only_refund' | 'no_refund' | null
}
type Convention = {
  name: string
  publicCode: string
}
type BadgeGate = 'missing' | 'wrong_day' | null

type Scenario = {
  registrationOnly?: boolean
  fields?: Doc<'tournaments'>['registrationFields']
  visibility?: Doc<'tournaments'>['visibility']
  joinAccess?: Core.PlayerTournamentEvent['joinAccess']
  publication?: Core.PlayerTournamentEvent['publication']
  lifecycle?: Lifecycle
  closed?: true
  opensAt?: number
  closesAt?: number
  paid?: boolean
  approval?: boolean
  automaticWaitlist?: boolean
  inviteOnly?: boolean
  spotsLeft?: number
  viewer?: Gate
  registration?: Row | null | undefined
  order?: Order | null | undefined
  refundFlag?: { repeatDropFeesKept: boolean } | undefined
  feePreview?: 'loaded' | 'loading'
  convention?: Convention | null
  badgeGate?: BadgeGate
  series?: Core.PlayerTournamentEvent['series']
  onDemand?: Doc<'tournaments'>['onDemand']
  forming?: true
  seat?: Core.MySeat | null | undefined
  missed?: Core.MissedCheckIn
  seriesPage?: Partial<Core.SeriesPage>
  details?: string
}

function tournament(
  scenario: Scenario,
): Doc<'tournaments'> & { detailsMarkdown?: string } {
  return {
    _id: tournamentId,
    _creationTime: 0,
    name: 'Store Championship',
    publicCode,
    organizationId: 'organization' as Id<'organizations'>,
    createdBy: 'user' as Id<'users'>,
    visibility: scenario.visibility ?? 'public',
    lifecycle: scenario.lifecycle ?? 'upcoming',
    registration:
      scenario.closed || (scenario.lifecycle ?? 'upcoming') !== 'upcoming'
        ? 'closed'
        : 'open',
    registrationOpensAt: scenario.opensAt,
    registrationClosesAt: scenario.closesAt,
    startDate: 0,
    timeZone: 'America/New_York',
    onDemand: scenario.onDemand,
    playerCapacity: capacity,
    format: scenario.registrationOnly ? 'registration only' : 'standard',
    isTestEvent: false,
    autoPublishPairings: false,
    decklistRequired: false,
    enforceDecklistLegality: true,
    registrationFields: scenario.fields,
    detailsMarkdown: scenario.details,
    registrationRequiresApproval: scenario.approval ?? false,
    automaticWaitlist: scenario.automaticWaitlist,
    inviteOnly: scenario.inviteOnly,
    entryFeeCents: scenario.paid ? 1500 : undefined,
    seed: 1,
    updatedAt: 0,
  }
}

// A signed-in viewer with no row on an open, free event with room; each
// row overrides only what it is about. `in` keeps an explicit undefined
// (still loading) apart from "not given".
function setScenario(scenario: Scenario) {
  state.answers.event = {
    tournament: { ...tournament(scenario), forming: scenario.forming },
    publication: scenario.publication ?? {
      pairings: true,
      standings: true,
      standingsOpen: true,
    },
    organizationName: null,
    organizerReviewed: true,
    suspended: false,
    registeredCount: capacity - (scenario.spotsLeft ?? 10),
    convention: scenario.convention ?? null,
    badgeGate: scenario.badgeGate ?? null,
    series: scenario.series ?? null,
    joinAccess: scenario.joinAccess ?? { invited: false, canClaim: false },
  }
  state.answers.viewer = scenario.viewer ?? 'ready'
  state.answers.registration =
    'registration' in scenario ? scenario.registration : null
  state.answers.order = 'order' in scenario ? scenario.order : null
  state.answers.seat = 'seat' in scenario ? scenario.seat : null
  state.answers.missed = scenario.missed ?? null
  state.answers.seriesPage = scenario.seriesPage
  state.answers.refundFlag =
    'refundFlag' in scenario
      ? scenario.refundFlag
      : { repeatDropFeesKept: false }
  state.answers.feePreview =
    scenario.feePreview === 'loading' ? undefined : feePreview
}

const confirmed = (participationStatus: Row['participationStatus']): Row => ({
  entryStatus: 'confirmed',
  participationStatus,
})
const pending = (awaitingReview?: true): Row => ({
  entryStatus: 'pending',
  awaitingReview,
})
const status = (entryStatus: Row['entryStatus']): Row => ({ entryStatus })
const order = (
  orderStatus: string,
  purpose: Order['purpose'],
  cancelOutcome: Order['cancelOutcome'] = null,
): Order => ({
  orderId: 'order-1',
  status: orderStatus,
  purpose,
  cancelOutcome,
})

// The convention summary and the server's badge-gate verdict, as
// getPublicTournament ships them (model/conventions.ts childEventBadgeGate
// decides the verdict).
const summerCon: Convention = {
  name: 'Summer Con',
  publicCode: 'SUMCON',
}
const noBadge = { convention: summerCon, badgeGate: 'missing' } as const
const wrongDayBadge = { convention: summerCon, badgeGate: 'wrong_day' } as const
const admittingBadge = { convention: summerCon, badgeGate: null } as const
// A badge-gated parent the viewer may not open: no summary, still gated.
const hiddenNoBadge = { convention: null, badgeGate: 'missing' } as const
const hiddenWrongDay = { convention: null, badgeGate: 'wrong_day' } as const

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  state.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 1,
  })
  state.subject.mockImplementation(() =>
    state.answers.viewer === 'signedOut' ? null : 'player',
  )
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function render(scenario: Scenario) {
  setScenario(scenario)
  act(() => {
    root.render(
      <TournamentPublicPageContent
        publicCode={publicCode}
        inviteCode={inviteCode}
      />,
    )
  })
}

const clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()

function describeElement(element: Element): Array<string> {
  if (element.matches('[data-slot="separator"]')) return []
  const text = clean(element.textContent)
  if (element.matches('[data-slot="badge"]')) {
    return [`badge(${element.getAttribute('data-variant')}): ${text}`]
  }
  if (element instanceof HTMLAnchorElement) {
    return [`link(${element.getAttribute('href')}): ${text}`]
  }
  if (element instanceof HTMLButtonElement) {
    return [`button${element.disabled ? '(disabled)' : ''}: ${text}`]
  }
  if (element instanceof HTMLParagraphElement) {
    return [
      `note: ${text}`,
      ...Array.from(element.querySelectorAll('a')).flatMap(describeElement),
    ]
  }
  return Array.from(element.children).flatMap(describeElement)
}

// Everything below the event's details: the badge-gate notice, when there is
// one, and the registration panel.
function panel(): Array<string> {
  const grid = container.querySelector('article > div.grid')
  if (!grid) throw new Error('event details not rendered')
  return Array.from(grid.children).slice(1).flatMap(describeElement)
}

function button(label: string) {
  const match = Array.from(container.querySelectorAll('button')).find(
    (candidate) => clean(candidate.textContent) === label,
  )
  if (!match) throw new Error(`${label} button not found`)
  return match
}

async function click(label: string) {
  await act(async () => {
    button(label).click()
    await Promise.resolve()
  })
}

// Runs before any test loads the renderer: mounting it here would suspend.
test('the event the server read shows until the live query answers', () => {
  setScenario({ viewer: 'pending' })
  const event = state.answers.event as Core.PlayerTournamentEvent
  const show = () =>
    act(() =>
      root.render(
        <TournamentPublicPageContent
          publicCode={publicCode}
          prefetched={{ now: 0, event }}
        />,
      ),
    )
  state.answers.event = undefined
  show()
  expect(container.textContent).toContain('Store Championship')
  // The live answer wins, even when it takes the event away.
  state.answers.event = null
  state.answers.viewer = 'signedOut'
  show()
  expect(container.textContent).not.toContain('Store Championship')
})

test.each([
  [
    'a running round clock',
    'in_progress',
    {
      roundTimer: { kind: 'running', endsAt: 3_600_000, durationMs: 3_600_000 },
    },
  ],
  [
    'registration closing in between',
    'upcoming',
    { onDemand: { opensAt: 0, closesAt: 60_000 } },
  ],
] as const)(
  'the page hydrates as the server rendered it: %s',
  (_name, lifecycle, details) => {
    vi.useFakeTimers({ now: 60_000 })
    setScenario({ viewer: 'signedOut', lifecycle })
    const answer = state.answers.event as Core.PlayerTournamentEvent
    const event = {
      ...answer,
      // Fake timers format a zero date as the current time.
      tournament: { ...answer.tournament, startDate: 1, ...details },
    } as Core.PlayerTournamentEvent
    state.answers.event = undefined
    const page = (
      <TournamentPublicPageContent
        publicCode={publicCode}
        prefetched={{ now: 60_000, event }}
      />
    )
    const host = document.createElement('div')
    host.innerHTML = renderToString(page)
    const served = host.textContent
    expect(served).toContain('Store Championship')
    // The browser gets there two minutes later.
    vi.setSystemTime(180_000)
    const mismatch = vi.fn()
    let hydrated!: Root
    act(() => {
      hydrated = hydrateRoot(host, page, { onRecoverableError: mismatch })
    })
    expect(mismatch).not.toHaveBeenCalled()
    // Then it shows its own time.
    expect(host.textContent).not.toBe(served)
    act(() => hydrated.unmount())
    vi.useRealTimers()
  },
)

test('an event without a description shows at once', () => {
  render({})
  expect(container.querySelector('article')).not.toBeNull()
  expect(container.textContent).not.toContain('Loading tournament')
})

test('the page waits for the Markdown renderer only when there is a description', async () => {
  render({ details: '**Bring** a decklist.\n\n- Sleeves\n- Dice' })
  // Nothing is shown and then pushed down.
  expect(container.textContent).toContain('Loading tournament')
  expect(container.querySelector('article')).toBeNull()
  await act(async () => {
    await import('@/components/shared/markdown-content')
  })
  expect(container.querySelector('article strong')?.textContent).toBe('Bring')
  expect(container.querySelectorAll('article li')).toHaveLength(2)
  expect(container.textContent).not.toContain('Loading tournament')
  expect(panel().join()).toContain('button: ')
})

test('a description added to an open page keeps the page up while its renderer loads', async () => {
  vi.resetModules()
  const page = await import('./tournament-public-page')
  const show = (details?: string) => {
    setScenario({ details })
    root.render(<page.TournamentPublicPageContent publicCode={publicCode} />)
  }
  act(() => show())
  const article = container.querySelector('article')!
  act(() => show('**Bring** a decklist.'))
  expect(container.textContent).not.toContain('Loading tournament')
  expect(article.style.display).not.toBe('none')
  await act(async () => {
    await import('@/components/shared/markdown-content')
  })
  expect(article.isConnected).toBe(true)
  expect(article.querySelector('strong')?.textContent).toBe('Bring')
  vi.resetModules()
})

test('a failed Markdown download shows the text and keeps registration', async () => {
  vi.resetModules()
  vi.doMock('@/components/shared/markdown-content', () => {
    throw new Error('Failed to fetch dynamically imported module')
  })
  try {
    const page = await import('./tournament-public-page')
    setScenario({ details: '**Bring** a decklist.' })
    await act(async () => {
      root.render(<page.TournamentPublicPageContent publicCode={publicCode} />)
      await import('@/components/shared/markdown-content').catch(() => {})
    })
    expect(container.querySelector('article')?.textContent).toContain(
      '**Bring** a decklist.',
    )
    expect(panel().join()).toContain('button: ')
  } finally {
    vi.doUnmock('@/components/shared/markdown-content')
    vi.resetModules()
  }
})

test('the page says when registration closes, until it has', () => {
  const closesAt = Date.parse('2099-03-06T23:00Z')
  render({ closesAt })
  expect(clean(container.textContent)).toContain(
    'Registration closes:Friday, March 6, 2099 at 6:00 PM EST',
  )
  render({ closesAt, closed: true })
  expect(container.textContent).not.toContain('Registration closes')
})

test('a session with others links to all of them', () => {
  const link = () =>
    Array.from(container.querySelectorAll('a')).find((a) =>
      a.textContent.includes('See all sessions'),
    )
  render({})
  expect(link()).toBeUndefined()
  render({ series: { publicCode: 'PDS234' } })
  expect(link()?.getAttribute('href')).toContain('/series/')
})

describe('an on-demand event', () => {
  const onDemand = { opensAt: 0, closesAt: Number.MAX_SAFE_INTEGER }
  const series = { publicCode: 'PDS234' }
  const line = (registeredCount: number, place: number | null) =>
    ({
      playerCapacity: 8,
      registeredCount,
      place,
      checkInMinutes: 5,
    }) as Core.SeriesPage['line']
  const page = (
    registeredCount: number,
    place: number | null,
    sessions: Core.SeriesPage['sessions'] = [],
  ) => ({ line: line(registeredCount, place), sessions, suspended: false })
  const seat = (checkIn: Core.MySeat['checkIn']): Core.MySeat => ({
    tournamentId: 'session' as Id<'tournaments'>,
    publicCode: 'POD003',
    name: 'Friday Draft #3',
    lifecycle: 'upcoming',
    checkIn,
  })
  const text = () => clean(container.textContent)

  test('shows how close the next session is and lets a player join', async () => {
    state.registerSelf.mockResolvedValue('registration-1')
    // More are waiting than one session holds, and that fills nothing.
    render({ onDemand, series, spotsLeft: -20, seriesPage: page(36, null) })
    expect(text()).toContain('36 players in line')
    expect(text()).not.toContain('full')
    render({ onDemand, series, seriesPage: page(6, null) })
    expect(text()).toContain('6 of 8 players for the next session')
    expect(text()).toContain('5 minutes to check in')
    expect(text()).not.toMatch(/in line\.|spots left|See all sessions/)
    await click('Join the line')
    expect(state.registerSelf).toHaveBeenCalledOnce()
    expect(state.toast.success).toHaveBeenCalledWith('You’re in line.')
  })

  test('shows a waiting player their place and lets them leave', () => {
    render({
      onDemand,
      series,
      registration: confirmed('active'),
      seriesPage: page(6, 3),
    })
    expect(text()).toContain('You’re number 3 in line.')
    expect(panel()).toContain('button: Leave the line')
  })

  test('a seat replaces joining until the player gives it up', async () => {
    state.checkInSelf.mockResolvedValue(null)
    const scenario = { onDemand, series, seriesPage: page(2, null) }
    // Joining is never offered before the seat is known.
    render({ ...scenario, seat: undefined })
    expect(panel()).not.toContain('button: Join the line')
    render({
      ...scenario,
      seat: seat({ by: Date.now() + 90_000, done: false, waitingFor: 5 }),
    })
    expect(text()).toContain('You have a seat in Friday Draft #3')
    expect(text()).toMatch(/Check in within 1:3[01]/)
    expect(panel()).not.toContain('button: Join the line')
    await click('Check in')
    expect(state.checkInSelf).toHaveBeenCalledWith({ tournamentId: 'session' })

    render({ ...scenario, seat: seat({ done: true, waitingFor: 1 }) })
    expect(text()).toContain('You’re checked in. Waiting for 1 more player.')
    render({ ...scenario, seat: { ...seat(null), lifecycle: 'in_progress' } })
    expect(panel()).toContain(
      'link(/tournaments/POD003/play): Open my player view',
    )
    // Out of that session, they can play again.
    render(scenario)
    expect(panel()).toContain('button: Join the line')
  })

  test('says why a seat is gone, and offers the line again while it is open', () => {
    const missed = { session: 'Friday Draft #3', held: true }
    const registration: Row = { entryStatus: 'cancelled' }
    render({
      onDemand,
      series,
      registration,
      missed,
      seriesPage: page(2, null),
    })
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'You missed check-in for Friday Draft #3, so you lost your seat. Your card wasn’t charged. You can join the line again.',
    )
    expect(panel()).toContain('button: Join the line')
    // The session's page leads back to the line instead.
    render({
      forming: true,
      closed: true,
      series,
      missed: { ...missed, held: false },
    })
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'You missed check-in for Friday Draft #3, so you lost your seat.',
    )
  })

  test('a session’s own page checks its player in and sends others to the line', () => {
    render({
      forming: true,
      closed: true,
      series,
      registration: confirmed('active'),
      seat: seat({ by: Date.now() + 60_000, done: false, waitingFor: 2 }),
    })
    expect(panel()).toContain('button: Check in')
    expect(panel()).toContain('button: Give up my seat')
    render({ forming: true, closed: true, series })
    expect(panel()).toEqual([
      'note: This session takes its players from the event’s line.',
    ])
    expect(text()).toContain('See the line and other sessions of this event')
  })

  test('once closed it says so and leaves out results it never had', () => {
    render({
      onDemand,
      series,
      lifecycle: 'cancelled',
      seriesPage: page(0, null),
    })
    expect(document.querySelector('header')!.textContent).toContain('Closed')
    expect(text()).toContain('no longer takes players')
    expect(text()).not.toContain('This event was cancelled')
  })
})

describe('Open in the app', () => {
  const appLink = () => container.querySelector('a[href^="paperpairings:"]')

  function show(code: string, invite?: string) {
    act(() =>
      root.render(
        <TournamentPublicPageContent
          publicCode={publicCode}
          joinCode={code}
          inviteCode={invite}
        />,
      ),
    )
  }

  test('a registration-only join keeps the app link and web admission without a player view', async () => {
    setScenario({
      registrationOnly: true,
      publication: { pairings: false, standings: false, standingsOpen: false },
    })
    state.resolveJoinCode.mockReturnValue({ publicCode })
    show(publicCode)
    expect(appLink()?.getAttribute('href')).toBe('paperpairings://join/7K3M9Q')
    await click('Register for this event')
    expect(state.registerSelf).toHaveBeenCalledWith(
      expect.objectContaining({ tournamentId }),
    )
    expect(state.createEntryCheckout).not.toHaveBeenCalled()
    expect(container.textContent).not.toMatch(
      /pairings|standings|decklists|player view/i,
    )
  })

  test('a private invite handoff keeps Claim available on a full paid event', async () => {
    setScenario({
      paid: true,
      visibility: 'private',
      joinAccess: { invited: true, canClaim: true },
      spotsLeft: 0,
    })
    state.registerSelf.mockResolvedValue('registration-1')
    state.resolveJoinCode.mockReturnValue({ publicCode, inviteCode })
    show(inviteCode, inviteCode)
    expect(appLink()?.getAttribute('href')).toBe(
      'paperpairings://join/ABCDEFGHJK',
    )
    await click('Claim your seat')
    expect(state.registerSelf).toHaveBeenCalledWith({
      tournamentId,
      inviteCode,
      claimOnly: true,
    })
    expect(state.createEntryCheckout).not.toHaveBeenCalled()
  })

  test.each([false, true])(
    'a private link keeps only the invite and discards draft answers on Claim (registration only %s)',
    async (registrationOnly) => {
      const available = {
        registrationOnly,
        visibility: 'private',
        fields: { publisher: 'required', eligibility: 'required' },
        joinAccess: { invited: true, canClaim: false },
      } as const
      state.resolveJoinCode.mockReturnValue({ publicCode, inviteCode })
      setScenario(available)
      show(inviteCode, inviteCode)
      const publisher = () =>
        container.querySelector<HTMLInputElement>('input[autocomplete="off"]')
      const input = publisher()!
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, 'SYN-DRAFT')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(publisher()?.value).toBe('SYN-DRAFT')
      setScenario({
        ...available,
        joinAccess: { invited: true, canClaim: true },
      })
      show(inviteCode, inviteCode)
      expect(publisher()).toBeNull()
      expect(container.querySelector('input[type=checkbox]')).toBeNull()
      expect(appLink()?.getAttribute('href')).toBe(
        'paperpairings://join/ABCDEFGHJK',
      )
      await click('Claim your seat')
      expect(state.registerSelf.mock.calls).toEqual([
        [
          {
            tournamentId,
            inviteCode,
            personalInvitation: undefined,
            claimOnly: true,
          },
        ],
      ])
      expect(state.decide).not.toHaveBeenCalled()
      setScenario(available)
      show(inviteCode, inviteCode)
      expect(publisher()?.value).toBe('')
      const registration = { ...confirmed('active'), _id: 'registration' }
      state.mine.mockReturnValue({
        answerId: 'filing',
        revision: 0,
        shared: false,
        answers: { publisherId: 'SYN-STAFF', eligible: true },
      })
      setScenario({ ...available, registration })
      show(inviteCode, inviteCode)
      expect(publisher()).toBeNull()
      expect(container.textContent).toContain(
        'My registration details · Private',
      )
      expect(container.textContent).toContain('SYN-STAFF')
      expect(container.textContent).not.toContain('SYN-DRAFT')
      expect(state.decide).not.toHaveBeenCalled()
      state.mine.mockReturnValue(null)
    },
  )

  test('a signed-out public join keeps web sign-in', async () => {
    setScenario({ viewer: 'signedOut' })
    state.resolveJoinCode.mockReturnValue({ publicCode })
    show(publicCode)
    expect(appLink()?.getAttribute('href')).toBe('paperpairings://join/7K3M9Q')
    expect(clean(appLink()!.textContent)).toBe('Open in the app')
    await click('Sign in to register')
    expect(state.refreshAuth).toHaveBeenCalledWith({ ensureSignedIn: true })
  })

  test('a live invite opens the same code and still registers on the web', async () => {
    setScenario({
      visibility: 'private',
      joinAccess: { invited: true, canClaim: false },
    })
    state.resolveJoinCode.mockReturnValue({ publicCode, inviteCode })
    show(inviteCode, inviteCode)
    expect(state.resolveJoinCode).toHaveBeenCalledWith({ code: inviteCode })
    expect(appLink()?.getAttribute('href')).toBe(
      'paperpairings://join/ABCDEFGHJK',
    )
    await click('Register for this event')
    expect(state.registerSelf).toHaveBeenCalledWith({
      tournamentId,
      inviteCode,
    })
  })

  test('rotation removes both the handoff and first admission for staff who can still view the page', () => {
    setScenario({
      visibility: 'private',
      joinAccess: { invited: true, canClaim: false },
    })
    state.resolveJoinCode.mockReturnValue({ publicCode, inviteCode })
    show(inviteCode, inviteCode)
    expect(appLink()).not.toBeNull()
    expect(button('Register for this event').disabled).toBe(false)

    setScenario({
      visibility: 'private',
      joinAccess: { invited: false, canClaim: false },
    })
    state.resolveJoinCode.mockReturnValue(null)
    show(inviteCode, inviteCode)
    expect(appLink()).toBeNull()
    expect(panel()).toEqual([
      'note: Invite required to register for this private event.',
    ])
  })

  test('an invite search parameter alone never triggers an app link', () => {
    render({})
    expect(state.resolveJoinCode).not.toHaveBeenCalled()
    expect(appLink()).toBeNull()
  })

  test.each([undefined, { publicCode }, { publicCode: '123456', inviteCode }])(
    'no handoff for a pending or mismatched resolution %j',
    (resolution) => {
      setScenario({})
      state.resolveJoinCode.mockReturnValue(resolution)
      show(inviteCode, inviteCode)
      expect(appLink()).toBeNull()
    },
  )
})

const checking = ['button(disabled): Checking your registration']
const closedNote = 'note: Registration is closed for this event.'
const finishedNote = 'note: The event has finished, so registration is closed.'
const cancelledEventNote =
  'note: The event was cancelled, so registration is closed.'
const organizerSeatNote = 'note: Changes to this seat are up to the organizer.'
const spots = 'note: 10 spots left'
const cancel = 'button: Cancel registration'
const withdraw = 'button: Withdraw registration'
const playerView = `link(/tournaments/${publicCode}/play): Open my player view`
const followNote =
  'note: You can still follow standings and your match history.'
const registered = "badge(default): You're registered"
const dropped = 'badge(secondary): You dropped from this event'
const disqualified = 'badge(secondary): You were disqualified from this event'
const eliminated = "badge(secondary): You've been eliminated from this event"
const pendingBadge = 'badge(outline): Registration pending organizer approval'
const approvedBadge = 'badge(outline): Application approved — payment required'
const directDueBadge = 'badge(outline): Payment required to finish registering'
const waitlistBadge = "badge(outline): You're on the waitlist"
const missingBadgeNotice = [
  'note: This event requires a confirmed Summer Con badge — register for the convention first.',
  'link(/conventions/SUMCON): register for the convention',
]
const wrongDayNotice = [
  "note: Your Summer Con badge does not cover this event's date. Review the convention or contact the organizer.",
  'link(/conventions/SUMCON): Review the convention',
]
const hiddenWrongDayNotice =
  "note: Your convention badge does not cover this event's date. Contact the organizer for help."
const hiddenMissingNotice =
  'note: This event requires a confirmed convention badge.'
const missingBadgeButton = 'button(disabled): Convention badge required'
const wrongDayButton = 'button(disabled): Your badge does not cover this date'
const chargedNow = 'note: Your card is charged when you pay.'
const repeatCancellationNote =
  'note: If you pay and cancel again by the refund deadline, only the entry cost is refundable.'
const fullRefundNote = 'note: Cancelling refunds your payment in full.'
const entryOnlyNote =
  'note: Cancelling refunds the entry cost only — fees are not refunded on a repeat drop.'
const noRefundNote =
  'note: The refund deadline has passed, so cancelling will not refund your payment.'

const rows: Array<[string, Scenario, Array<string>]> = [
  // The viewer.
  ['auth still settling', { viewer: 'pending' }, checking],
  [
    'an unverified viewer',
    { viewer: 'unverified' },
    [
      "note: You're signed in, but the server couldn't confirm your session. Try again, or sign out and sign back in.",
      'button: Try again',
      'button: Sign out',
    ],
  ],
  [
    'an unverified viewer after registration closed',
    { viewer: 'unverified', lifecycle: 'in_progress' },
    [
      "note: You're signed in, but the server couldn't confirm your session. Try again, or sign out and sign back in.",
      'button: Try again',
      'button: Sign out',
    ],
  ],
  // The badge-gate notice waits for the gate too: until Convex verifies the
  // viewer, the server reads them as anonymous and the gate says "missing".
  [
    'auth still settling on a badge-gated event',
    { viewer: 'pending', ...noBadge },
    checking,
  ],
  [
    'an unverified viewer on a badge-gated event',
    { viewer: 'unverified', ...noBadge },
    [
      "note: You're signed in, but the server couldn't confirm your session. Try again, or sign out and sign back in.",
      'button: Try again',
      'button: Sign out',
    ],
  ],
  [
    'signed out while registration is open',
    { viewer: 'signedOut' },
    ['button: Sign in to register', spots],
  ],
  [
    'signed out with one spot left',
    { viewer: 'signedOut', spotsLeft: 1 },
    ['button: Sign in to register', 'note: 1 spot left'],
  ],
  [
    'signed out on a full event',
    { viewer: 'signedOut', spotsLeft: 0 },
    ['button: Sign in to register', 'note: 0 spots left'],
  ],
  [
    'signed out on a badge-gated event',
    { viewer: 'signedOut', ...noBadge },
    [...missingBadgeNotice, 'button: Sign in to register', spots],
  ],
  [
    'signed out after registration closed',
    { viewer: 'signedOut', lifecycle: 'in_progress' },
    [closedNote],
  ],
  [
    'signed out on a completed event',
    { viewer: 'signedOut', lifecycle: 'completed' },
    [closedNote],
  ],
  ['the registration row loading', { registration: undefined }, checking],

  // A confirmed, active seat.
  [
    'active while registration is open',
    { registration: confirmed('active') },
    [registered, cancel],
  ],
  [
    'active on a paid event, refundable in full',
    {
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'full_refund'),
    },
    [registered, cancel, fullRefundNote],
  ],
  [
    'active on a paid event, a repeat drop refunds the entry only',
    {
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'entry_only_refund'),
    },
    [registered, cancel, entryOnlyNote],
  ],
  [
    'active on a paid event past the refund deadline',
    {
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'no_refund'),
    },
    [registered, cancel, noRefundNote],
  ],
  [
    'active on a paid event with no order, as staff enroll a player',
    { paid: true, registration: confirmed('active'), order: null },
    [registered, cancel],
  ],
  [
    'active on a paid event while the order loads',
    { paid: true, registration: confirmed('active'), order: undefined },
    [registered, 'button(disabled): Checking refund terms'],
  ],
  [
    'active while the event runs',
    { registration: confirmed('active'), lifecycle: 'in_progress' },
    [registered, playerView],
  ],
  [
    'active on a paid event while it runs',
    {
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'no_refund'),
      lifecycle: 'in_progress',
    },
    [registered, playerView],
  ],
  [
    'active after the event completed',
    { registration: confirmed('active'), lifecycle: 'completed' },
    [registered, finishedNote],
  ],
  [
    'active on a cancelled event',
    { registration: confirmed('active'), lifecycle: 'cancelled' },
    [registered, cancelledEventNote],
  ],
  [
    'active on a full event',
    { registration: confirmed('active'), spotsLeft: 0 },
    [registered, cancel],
  ],
  [
    // The notice above the panel ignores the registration.
    'active on a badge-gated event without a badge',
    { registration: confirmed('active'), ...noBadge },
    [...missingBadgeNotice, registered, cancel],
  ],

  // A confirmed seat out of contention.
  [
    'dropped while registration is open',
    { registration: confirmed('dropped') },
    [dropped, cancel],
  ],
  [
    'dropped on a paid event while registration is open',
    {
      paid: true,
      registration: confirmed('dropped'),
      order: order('paid', 'registration', 'full_refund'),
    },
    [dropped, cancel, fullRefundNote],
  ],
  [
    'dropped while the event runs',
    { registration: confirmed('dropped'), lifecycle: 'in_progress' },
    [dropped, playerView, followNote],
  ],
  [
    'dropped after the event completed',
    { registration: confirmed('dropped'), lifecycle: 'completed' },
    [dropped, finishedNote],
  ],
  [
    'disqualified while registration is open',
    // No cancel offer: the server's cancel rule (registrationDropEffect)
    // takes only an active or dropped seat.
    { registration: confirmed('disqualified') },
    [disqualified, organizerSeatNote],
  ],
  [
    'disqualified while the event runs',
    { registration: confirmed('disqualified'), lifecycle: 'in_progress' },
    [disqualified, playerView, followNote],
  ],
  [
    'disqualified after the event completed',
    { registration: confirmed('disqualified'), lifecycle: 'completed' },
    [disqualified, finishedNote],
  ],
  [
    // No cancel offer: elimination only happens in play.
    'eliminated while registration is open',
    { registration: confirmed('eliminated') },
    [eliminated, organizerSeatNote],
  ],
  [
    'eliminated while the event runs',
    { registration: confirmed('eliminated'), lifecycle: 'in_progress' },
    [eliminated, playerView, followNote],
  ],
  [
    'eliminated after the event completed',
    { registration: confirmed('eliminated'), lifecycle: 'completed' },
    [eliminated, finishedNote],
  ],
  [
    // The schema leaves participationStatus optional; mutations set it on
    // every confirmation. The panel reads a missing one as active, as the
    // server's standings do; the server's cancel rule would refuse it.
    'confirmed with no participation status',
    { registration: { entryStatus: 'confirmed' } },
    [registered, cancel],
  ],

  // A pending entry.
  [
    'an application under review',
    { registration: pending(true), approval: true },
    [pendingBadge, withdraw],
  ],
  [
    'an application under review after registration closed',
    { registration: pending(true), approval: true, lifecycle: 'in_progress' },
    [pendingBadge, closedNote],
  ],
  [
    'an application under review on a paid event (no order yet)',
    {
      registration: pending(true),
      approval: true,
      paid: true,
      order: null,
    },
    [pendingBadge, withdraw],
  ],
  [
    'a pending entry on a paid event while the order loads',
    { registration: pending(), paid: true, order: undefined },
    checking,
  ],
  [
    'an approved application owing payment',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
    },
    [approvedBadge, 'button: Complete payment — $16.52', withdraw, chargedNow],
  ],
  [
    'an approved application with a repeat cancellation warning',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      refundFlag: { repeatDropFeesKept: true },
    },
    [
      approvedBadge,
      'button: Complete payment — $16.52',
      withdraw,
      chargedNow,
      repeatCancellationNote,
    ],
  ],
  [
    'an approved application owing payment, fee preview loading',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      feePreview: 'loading',
    },
    [approvedBadge, 'button: Complete payment', withdraw, chargedNow],
  ],
  [
    'an approved application mid-checkout',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('awaiting_payment', 'post_approval'),
    },
    [approvedBadge, 'button: Complete payment — $16.52', withdraw, chargedNow],
  ],
  [
    'an unfinished direct checkout',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
    },
    [directDueBadge, 'button: Complete payment — $16.52', withdraw, chargedNow],
  ],
  [
    'an unfinished direct checkout with a repeat cancellation warning',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
      refundFlag: { repeatDropFeesKept: true },
    },
    [
      directDueBadge,
      'button: Complete payment — $16.52',
      withdraw,
      chargedNow,
      repeatCancellationNote,
    ],
  ],
  [
    'an approved application owing payment after registration closed',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      lifecycle: 'in_progress',
    },
    [approvedBadge, closedNote],
  ],
  [
    'an unfinished direct checkout after registration closed',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
      lifecycle: 'in_progress',
    },
    [directDueBadge, closedNote],
  ],
  [
    // Checkout re-checks capacity before resuming a direct checkout.
    'an unfinished direct checkout on a full event',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
      spotsLeft: 0,
    },
    [directDueBadge, 'button(disabled): Tournament is full', withdraw],
  ],
  [
    // Checkout refuses a payment at capacity in approval mode too.
    'an approved application owing payment on a full event',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      refundFlag: { repeatDropFeesKept: true },
      spotsLeft: 0,
    },
    [approvedBadge, 'button(disabled): Tournament is full', withdraw],
  ],
  [
    'an approved application owing payment behind a wrong-day badge',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      ...wrongDayBadge,
    },
    [...wrongDayNotice, approvedBadge, wrongDayButton, withdraw],
  ],
  [
    'an unfinished direct checkout without a badge',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
      ...noBadge,
    },
    [...missingBadgeNotice, directDueBadge, missingBadgeButton, withdraw],
  ],
  [
    // The newest order belongs to an earlier attempt: a live application
    // under a refunded order is one real case (paymentsRefunds.convex.spec.ts).
    'a pending entry whose order can no longer be paid',
    {
      registration: pending(),
      paid: true,
      order: order('canceled', 'registration'),
    },
    [pendingBadge, withdraw],
  ],
  [
    'a pending entry whose order expired, after registration closed',
    {
      registration: pending(),
      paid: true,
      order: order('expired', 'registration'),
      lifecycle: 'in_progress',
    },
    [pendingBadge, closedNote],
  ],
  [
    'a pending entry on a full event',
    { registration: pending(true), approval: true, spotsLeft: 0 },
    [pendingBadge, withdraw],
  ],

  // Waitlisted and rejected.
  [
    'a waitlisted entry',
    { registration: status('waitlisted') },
    [waitlistBadge, withdraw],
  ],
  [
    'a waitlisted entry after registration closed',
    { registration: status('waitlisted'), lifecycle: 'in_progress' },
    [waitlistBadge, closedNote],
  ],
  [
    'a waitlisted entry on a paid event with a payable order',
    {
      registration: status('waitlisted'),
      paid: true,
      order: order('requires_payment', 'post_approval'),
    },
    [waitlistBadge, withdraw],
  ],
  [
    'a declined entry',
    { registration: status('rejected') },
    ['badge(destructive): Your registration was declined'],
  ],
  [
    'a declined entry after registration closed',
    { registration: status('rejected'), lifecycle: 'in_progress' },
    ['badge(destructive): Your registration was declined'],
  ],

  // No live entry.
  ['a free event', {}, ['button: Register for this event', spots]],
  [
    'a free event with one spot left',
    { spotsLeft: 1 },
    ['button: Register for this event', 'note: 1 spot left'],
  ],
  [
    'a cancelled row re-registers like a fresh one',
    { registration: status('cancelled') },
    ['button: Register for this event', spots],
  ],
  ['approval mode', { approval: true }, ['button: Request to register', spots]],
  [
    'a paid event',
    { paid: true },
    [
      'button: Register — $16.52',
      'note: 10 spots left · $15.00 entry + $1.52 fees',
    ],
  ],
  [
    'a paid event, fee preview loading',
    { paid: true, feePreview: 'loading' },
    ['button: Register for this event', spots],
  ],
  [
    'a paid event with the repeat cancellation flag',
    { paid: true, refundFlag: { repeatDropFeesKept: true } },
    [
      'button: Register — $16.52',
      'note: 10 spots left · $15.00 entry + $1.52 fees',
      repeatCancellationNote,
    ],
  ],
  [
    'a cancelled paid entry while the full refund is pending',
    {
      paid: true,
      registration: status('cancelled'),
      order: order('paid', 'registration'),
      refundFlag: { repeatDropFeesKept: true },
    },
    [
      'button: Register — $16.52',
      'note: 10 spots left · $15.00 entry + $1.52 fees',
      repeatCancellationNote,
    ],
  ],
  [
    'a paid event while the refund flag loads',
    { paid: true, refundFlag: undefined },
    [
      'button: Register — $16.52',
      'note: 10 spots left · $15.00 entry + $1.52 fees',
    ],
  ],
  [
    'a cancelled row on a paid event after an earlier full refund',
    {
      paid: true,
      registration: status('cancelled'),
      order: order('refunded', 'registration'),
      refundFlag: { repeatDropFeesKept: true },
    },
    [
      'button: Register — $16.52',
      'note: 10 spots left · $15.00 entry + $1.52 fees',
      repeatCancellationNote,
    ],
  ],
  [
    'a paid event in approval mode',
    { paid: true, approval: true },
    [
      'button: Request to register',
      'note: 10 spots left · $16.52 due after approval',
    ],
  ],
  [
    'a paid event in approval mode, fee preview loading',
    { paid: true, approval: true, feePreview: 'loading' },
    ['button: Request to register', spots],
  ],
  [
    'a paid event in approval mode after an earlier full refund',
    { paid: true, approval: true, refundFlag: { repeatDropFeesKept: true } },
    [
      'button: Request to register',
      'note: 10 spots left · $16.52 due after approval',
    ],
  ],
  [
    'a badge-gated event the badge admits',
    { ...admittingBadge },
    ['button: Register for this event', spots],
  ],
  ['registration closed', { lifecycle: 'in_progress' }, [closedNote]],
  [
    'a badge-gated event under way, without a badge',
    { lifecycle: 'in_progress', ...noBadge },
    [closedNote],
  ],
  ['an upcoming event closed to players', { closed: true }, [closedNote]],
  [
    'an upcoming event with a time to open',
    { closed: true, opensAt: Date.parse('2099-03-06T23:00Z') },
    ['note: Registration opens Friday, March 6, 2099 at 6:00 PM EST.'],
  ],
  [
    'an application while registration is closed',
    { closed: true, approval: true, registration: pending(true) },
    [pendingBadge, withdraw],
  ],
  ['a completed event', { lifecycle: 'completed' }, [closedNote]],
  ['a cancelled event', { lifecycle: 'cancelled' }, [closedNote]],
  ['a full event', { spotsLeft: 0 }, ['button(disabled): Tournament is full']],
  [
    'a full event in approval mode',
    { spotsLeft: 0, approval: true },
    ['button(disabled): Tournament is full'],
  ],
  [
    'a full badge-gated event without a badge',
    { spotsLeft: 0, ...noBadge },
    [...missingBadgeNotice, 'button(disabled): Tournament is full'],
  ],
  [
    'a badge-gated event without a badge',
    { ...noBadge },
    [...missingBadgeNotice, missingBadgeButton, spots],
  ],
  [
    'a badge-gated event with a wrong-day badge',
    { ...wrongDayBadge },
    [...wrongDayNotice, wrongDayButton, spots],
  ],
  [
    'a badge-gated paid event without a badge',
    { paid: true, ...noBadge },
    [...missingBadgeNotice, missingBadgeButton, spots],
  ],
  [
    'a hidden badge-gated parent',
    { ...hiddenNoBadge },
    [hiddenMissingNotice, missingBadgeButton, spots],
  ],
  [
    'a hidden badge-gated parent, signed out',
    { viewer: 'signedOut', ...hiddenNoBadge },
    [hiddenMissingNotice, 'button: Sign in to register', spots],
  ],
  [
    'a hidden badge-gated parent with a wrong-day badge',
    { ...hiddenWrongDay },
    [hiddenWrongDayNotice, wrongDayButton, spots],
  ],
  [
    'an approved application behind a hidden parent with a wrong-day badge',
    {
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
      ...hiddenWrongDay,
    },
    [hiddenWrongDayNotice, approvedBadge, wrongDayButton, withdraw],
  ],
  [
    'an unfinished direct checkout behind a hidden badge-gated parent',
    {
      registration: pending(),
      paid: true,
      order: order('awaiting_payment', 'registration'),
      ...hiddenNoBadge,
    },
    [hiddenMissingNotice, directDueBadge, missingBadgeButton, withdraw],
  ],
  [
    'a badge-gated event after registration closed',
    { ...noBadge, lifecycle: 'in_progress' },
    [closedNote],
  ],
]

describe('RegistrationPanel', () => {
  test.each(rows)('%s', (_name, scenario, expected) => {
    render(scenario)
    expect(panel()).toEqual(expected)
  })
})

// A private event answers null to a viewer it doesn't admit, so a signed-out
// null is not known to be a missing event: the page offers sign-in, which
// returns here (refreshAuth). A null for a signed-in viewer is final.
describe('an event the lookup answers null', () => {
  function renderNull(viewer: Gate) {
    setScenario({ viewer })
    state.answers.event = null
    act(() => {
      root.render(
        <TournamentPublicPageContent
          publicCode={publicCode}
          inviteCode={inviteCode}
        />,
      )
    })
  }
  const text = () => clean(container.textContent)

  test('a signed-out viewer is offered sign-in', async () => {
    renderNull('signedOut')
    expect(text()).toContain('Sign in to view this event')
    expect(text()).not.toContain('Tournament not found')
    await click('Sign in')
    expect(state.refreshAuth).toHaveBeenCalledWith({ ensureSignedIn: true })
  })

  test('a signed-in viewer is told it was not found', () => {
    renderNull('ready')
    expect(text()).toContain('Tournament not found')
    expect(text()).not.toContain('Sign in')
  })

  // A private event the viewer holds a row in resolves only for a verified
  // identity, so the null is not yet known to be a bad code: offer the
  // gate's recovery, as the /join route does, never "not found".
  test('an unverified viewer is offered the handshake restart', async () => {
    renderNull('unverified')
    expect(text()).toContain("We couldn't verify your account")
    expect(text()).not.toContain('Tournament not found')
    await click('Try again')
    expect(state.restartAuth).toHaveBeenCalled()
  })

  // The null may still turn into the event once Convex verifies the viewer.
  test('waits while the auth gate settles', () => {
    renderNull('pending')
    expect(text()).toContain('Loading tournament')
  })
})

describe('RegistrationPanel actions', () => {
  test.each([{ spotsLeft: 0 }, noBadge, { lifecycle: 'in_progress' as const }])(
    'claims an enrolled paid seat before admission gates %o',
    async (gate) => {
      state.registerSelf.mockResolvedValue('registration-1')
      render({
        ...gate,
        paid: true,
        approval: true,
        joinAccess: { invited: false, canClaim: true },
      })
      expect(panel()).toEqual(['button: Claim your seat'])
      await click('Claim your seat')
      expect(state.registerSelf).toHaveBeenCalledWith({
        tournamentId,
        inviteCode,
        claimOnly: true,
      })
      expect(state.createEntryCheckout).not.toHaveBeenCalled()
    },
  )

  test('an on-demand event takes players within its hours and says when the card is charged', async () => {
    const day = 24 * 60 * 60_000
    render({ paid: true, onDemand: { opensAt: 0, closesAt: 1 } })
    expect(panel()).toEqual(['note: The line is closed.'])
    expect(document.querySelector('header')?.textContent).toContain(
      'Registration closed',
    )
    render({
      paid: true,
      onDemand: {
        opensAt: Date.parse('2099-03-06T05:00Z'),
        closesAt: Date.parse('2099-03-07T04:59Z'),
      },
    })
    expect(document.querySelector('header')?.textContent).toContain(
      'Registration not open yet',
    )
    expect(panel()).toEqual([
      'note: The line opens Friday, March 6, 2099 at 12:00 AM EST.',
    ])
    const today = { opensAt: Date.now() - day, closesAt: Date.now() + day }
    render({ paid: true, onDemand: today })
    expect(panel()).toContain(
      'note: Your card is held now and charged when your session starts. Leave before then, or miss check-in, and you won’t be charged.',
    )
    // Checkout refuses if those terms have changed since.
    state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
    await click('Join the line — $16.52')
    expect(state.createEntryCheckout).toHaveBeenCalledWith({
      expectedHoldDay: today.opensAt,
      tournamentId,
      inviteCode,
    })
    render({
      paid: true,
      onDemand: today,
      registration: confirmed('active'),
      order: order('authorized', 'registration', 'hold_released'),
    })
    expect(panel()).toContain(
      'note: Your card is on hold until your session starts. Leaving before then releases it, or refunds you in full if you were just charged.',
    )
  })

  test.each([true, false])(
    'a personal invitation follows the normal payment decision (paid %s)',
    async (paid) => {
      setScenario({
        paid,
        refundFlag: { repeatDropFeesKept: true },
        visibility: 'private',
        joinAccess: { invited: true, canClaim: false },
      })
      state.registerSelf.mockResolvedValue('registration-1')
      state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
      act(() =>
        root.render(
          <TournamentPublicPageContent
            publicCode={publicCode}
            invitation={{
              reference: 'reference',
              event: state.answers.event as Core.PlayerTournamentEvent,
            }}
          />,
        ),
      )
      expect(panel().includes(repeatCancellationNote)).toBe(paid)
      await click(
        paid
          ? 'Accept invitation and pay — $16.52'
          : 'Accept invitation · Register for this event',
      )
      expect(
        paid ? state.createEntryCheckout : state.registerSelf,
      ).toHaveBeenCalledWith({
        ...(paid && { expectedHoldDay: null }),
        tournamentId,
        personalInvitation: 'reference',
        inviteCode: undefined,
      })
    },
  )

  test.each([0, 10])(
    'a paid queue with %i spots warns before joining',
    (spotsLeft) => {
      render({
        automaticWaitlist: true,
        paid: true,
        spotsLeft,
        refundFlag: { repeatDropFeesKept: true },
      })
      expect(panel()).toContain(repeatCancellationNote)
      expect(container.textContent).not.toContain('received a refund')
    },
  )

  test('invite only keeps shared access read-only and a full paid queue requests no checkout', async () => {
    render({ inviteOnly: true, paid: true })
    expect(container.textContent).toContain('Open your personal invitation')
    expect(container.textContent).not.toContain('Register —')
    render({ automaticWaitlist: true, paid: true, spotsLeft: 0 })
    await click('Join waitlist')
    expect(state.registerSelf).toHaveBeenCalledWith({
      tournamentId,
      inviteCode,
    })
    expect(state.createEntryCheckout).not.toHaveBeenCalled()
    expect(container.textContent).toContain('24 hours')
  })

  test('a free registration calls registerSelf with the invite code', async () => {
    state.registerSelf.mockResolvedValue('registration-1')
    render({})
    await click('Register for this event')
    expect(state.registerSelf).toHaveBeenCalledWith({
      tournamentId,
      inviteCode,
    })
    expect(state.toast.success).toHaveBeenCalledWith(
      "You're registered. See you at the event!",
    )
    expect(state.createEntryCheckout).not.toHaveBeenCalled()
  })

  test('an application calls registerSelf and says it awaits approval', async () => {
    state.registerSelf.mockResolvedValue('registration-1')
    render({ approval: true, paid: true })
    await click('Request to register')
    expect(state.registerSelf).toHaveBeenCalledWith({
      tournamentId,
      inviteCode,
    })
    expect(state.toast.success).toHaveBeenCalledWith(
      'Registration submitted for organizer approval.',
    )
  })

  test('a failed registration toasts the error', async () => {
    state.registerSelf.mockRejectedValue(new Error('boom'))
    render({})
    await click('Register for this event')
    expect(state.toast.error).toHaveBeenCalled()
    expect(state.toast.success).not.toHaveBeenCalled()
  })

  test('a paid registration opens Checkout', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    state.createEntryCheckout.mockResolvedValue({
      kind: 'checkout',
      url: 'https://checkout.stripe.test/session',
    })
    render({ paid: true })
    await click('Register — $16.52')
    expect(state.createEntryCheckout).toHaveBeenCalledWith({
      expectedHoldDay: null,
      tournamentId,
      inviteCode,
    })
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/session')
    expect(state.registerSelf).not.toHaveBeenCalled()
  })

  test('a Checkout that finds an enrolled seat says there is nothing to pay', async () => {
    state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
    render({ paid: true })
    await click('Register — $16.52')
    expect(state.toast.success).toHaveBeenCalledWith(
      "You're already registered for this event — there's nothing to pay.",
    )
    expect(button('Register — $16.52').disabled).toBe(false)
  })

  test('a failed Checkout toasts the error and re-enables the button', async () => {
    state.createEntryCheckout.mockRejectedValue(new Error('boom'))
    render({ paid: true })
    await click('Register — $16.52')
    expect(state.toast.error).toHaveBeenCalledWith('boom')
    expect(button('Register — $16.52').disabled).toBe(false)
  })

  test('completing payment opens Checkout for the pending entry', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    state.createEntryCheckout.mockResolvedValue({
      kind: 'checkout',
      url: 'https://checkout.stripe.test/session',
    })
    render({
      registration: pending(),
      approval: true,
      paid: true,
      order: order('requires_payment', 'post_approval'),
    })
    await click('Complete payment — $16.52')
    expect(state.createEntryCheckout).toHaveBeenCalledWith({
      expectedHoldDay: null,
      tournamentId,
      inviteCode,
    })
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/session')
  })

  test('paid cancellation waits for the quote and confirms the displayed order and outcome', async () => {
    render({ paid: true, registration: confirmed('active'), order: undefined })
    expect(button('Checking refund terms').disabled).toBe(true)
    render({
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'full_refund'),
    })
    const prior = button('Cancel registration')
    render({
      paid: true,
      registration: confirmed('active'),
      order: order('paid', 'registration', 'no_refund'),
    })
    expect(prior.isConnected).toBe(false)
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    try {
      await click('Cancel registration')
      expect(confirm).toHaveBeenCalledWith(
        expect.stringContaining('will not refund'),
      )
      expect(state.cancelMyRegistration).not.toHaveBeenCalled()
      await click('Cancel registration')
      expect(state.cancelMyRegistration).toHaveBeenCalledWith({
        tournamentId,
        expectedCancellation: { orderId: 'order-1', outcome: 'no_refund' },
      })
    } finally {
      confirm.mockRestore()
    }
  })

  test('a slow clock cannot trap a player in a stale refund quote', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      state.cancelMyRegistration
        .mockRejectedValueOnce(
          new ConvexError({
            kind: 'CancellationChanged',
            outcome: 'no_refund',
          }),
        )
        .mockResolvedValueOnce(null)
      render({
        paid: true,
        registration: confirmed('active'),
        order: order('paid', 'registration', 'full_refund'),
      })
      await click('Cancel registration')
      expect(state.cancelMyRegistration).toHaveBeenCalledTimes(1)
      expect(state.toast.success).not.toHaveBeenCalled()
      expect(panel()).toContain(noRefundNote)
      await click('Cancel registration')
      expect(confirm).toHaveBeenLastCalledWith(
        expect.stringContaining('will not refund'),
      )
      expect(state.cancelMyRegistration).toHaveBeenLastCalledWith({
        tournamentId,
        expectedCancellation: { orderId: 'order-1', outcome: 'no_refund' },
      })
    } finally {
      confirm.mockRestore()
    }
  })

  test('cancelling a seat calls cancelMyRegistration', async () => {
    state.cancelMyRegistration.mockResolvedValue(null)
    render({ registration: confirmed('active') })
    await click('Cancel registration')
    expect(state.cancelMyRegistration).toHaveBeenCalledWith({ tournamentId })
    expect(state.toast.success).toHaveBeenCalledWith(
      'Your registration has been cancelled.',
    )
  })

  test('a dropped player cancels the same way', async () => {
    state.cancelMyRegistration.mockResolvedValue(null)
    render({ registration: confirmed('dropped') })
    await click('Cancel registration')
    expect(state.cancelMyRegistration).toHaveBeenCalledWith({ tournamentId })
    expect(state.toast.success).toHaveBeenCalledWith(
      'Your registration has been cancelled.',
    )
  })

  test.each<[string, Scenario]>([
    ['an application', { registration: pending(true), approval: true }],
    ['a waitlisted entry', { registration: status('waitlisted') }],
    [
      'an entry owing payment',
      {
        registration: pending(),
        paid: true,
        order: order('awaiting_payment', 'registration'),
      },
    ],
    [
      'an entry owing payment behind the badge gate',
      {
        registration: pending(),
        paid: true,
        order: order('awaiting_payment', 'registration'),
        ...noBadge,
      },
    ],
  ])('withdrawing %s calls cancelMyRegistration', async (_name, scenario) => {
    state.cancelMyRegistration.mockResolvedValue(null)
    render(scenario)
    await click('Withdraw registration')
    expect(state.cancelMyRegistration).toHaveBeenCalledWith({ tournamentId })
    expect(state.toast.success).toHaveBeenCalledWith(
      'Your registration has been withdrawn.',
    )
  })

  test('an unverified viewer can restart the Convex handshake', async () => {
    render({ viewer: 'unverified' })
    await click('Try again')
    expect(state.restartAuth).toHaveBeenCalled()
  })
})

test('restricted results wait for viewer authentication to settle', () => {
  const publication = {
    pairings: false,
    standings: false,
    standingsOpen: false,
  }
  render({ viewer: 'pending', publication })
  expect(
    container.querySelector('[aria-label="Checking results access"]'),
  ).not.toBeNull()
  expect(container.textContent).not.toContain('Only registered players')
  render({ viewer: 'signedOut', publication })
  expect(container.textContent).toContain('Only registered players')
})

test('a private decklist selection waits for authorization and disappears with access', async () => {
  function renderLink(
    viewer: Gate,
    canView: boolean,
    lifecycle: Lifecycle = 'completed',
  ) {
    setScenario({
      viewer,
      lifecycle,
      publication: {
        pairings: false,
        standings: false,
        standingsOpen: false,
        decklists: { timing: 'completion', audience: 'registered', canView },
      },
    })
    act(() =>
      root.render(
        <TournamentPublicPageContent
          publicCode={publicCode}
          inviteCode={inviteCode}
          decklist={{ code: 'one', select: vi.fn() }}
        />,
      ),
    )
  }
  renderLink('pending', true)
  expect(document.querySelector('[role=dialog]')).toBeNull()
  renderLink('ready', true)
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Loading decklist…',
  )
  renderLink('unverified', true)
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(container.textContent).toContain(
    'Verify your account below to check this decklist.',
  )
  await click('Try again')
  expect(state.restartAuth).toHaveBeenCalled()
  for (const lifecycle of ['in_progress', 'cancelled'] as const) {
    renderLink('signedOut', false, lifecycle)
    expect(container.textContent).not.toContain(
      'Sign in to check this decklist',
    )
    expect(container.textContent).toContain(
      'This decklist is unavailable to you.',
    )
  }
  renderLink('signedOut', false)
  await click('Sign in to check this decklist')
  expect(state.refreshAuth).toHaveBeenCalledWith({ ensureSignedIn: true })
  renderLink('ready', false)
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(container.textContent).toContain(
    'This decklist is unavailable to you.',
  )
})

test('registration-only event offers admission and withdrawal without results or a player view', async () => {
  const scenario = {
    registrationOnly: true,
    publication: { pairings: false, standings: false, standingsOpen: false },
  }
  render({ ...scenario, spotsLeft: 0 })
  expect(panel()).toEqual(['button(disabled): Event is full'])
  render(scenario)
  await click('Register for this event')
  expect(state.registerSelf).toHaveBeenCalledWith(
    expect.objectContaining({ tournamentId }),
  )
  render({ ...scenario, registration: confirmed('active') })
  expect(panel()).toEqual([registered, cancel])
  render({
    ...scenario,
    registration: confirmed('active'),
    lifecycle: 'completed',
  })
  expect(container.textContent).toContain('Registration is closed')
  expect(container.textContent).not.toMatch(
    /pairings|standings|match history|cancel registration|player view/i,
  )
  expect(state.createEntryCheckout).not.toHaveBeenCalled()
})

test('a closed roster offers sign-in to check an existing seat without advertising admission', async () => {
  render({
    registrationOnly: true,
    lifecycle: 'completed',
    viewer: 'signedOut',
  })
  expect(panel()).toEqual([
    closedNote,
    'button: Sign in to check your registration',
  ])
  await click('Sign in to check your registration')
  expect(state.refreshAuth).toHaveBeenCalledWith({ ensureSignedIn: true })
  expect(state.registerSelf).not.toHaveBeenCalled()
})

test.each(['pending', 'waitlisted'] as const)(
  'cancelling a roster ends the %s notice immediately',
  (entryStatus) => {
    render({
      registrationOnly: true,
      lifecycle: 'cancelled',
      registration: status(entryStatus),
    })
    expect(container.textContent).toContain('This event was cancelled.')
    expect(panel()).toEqual([closedNote])
  },
)

describe('qualifier registration', () => {
  const fields = { publisher: 'required', eligibility: 'optional' } as const
  test.each([true, false])(
    'collects private answers without inferring consent, paid %s',
    async (paid) => {
      state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
      render({ fields, paid })
      const input = container.querySelector<HTMLInputElement>(
        'input[autocomplete="off"]',
      )!
      expect(input.required).toBe(true)
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, 'SYN-123')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() =>
        container
          .querySelector<HTMLInputElement>('input[type="checkbox"]')!
          .click(),
      )
      await click(paid ? 'Register — $16.52' : 'Register for this event')
      expect(
        paid ? state.createEntryCheckout : state.registerSelf,
      ).toHaveBeenCalledWith({
        ...(paid && { expectedHoldDay: null }),
        tournamentId,
        inviteCode,
        answers: { publisherId: 'SYN-123', eligible: true },
      })
      expect(window.location.href).not.toContain('SYN-123')
    },
  )
  test.each([true, false])(
    'personal qualifier re-entry forwards the current revision and answers, queue %s',
    async (automaticWaitlist) => {
      setScenario({
        fields: { publisher: 'off', eligibility: 'required' },
        paid: true,
        inviteOnly: true,
        visibility: 'private',
        joinAccess: { invited: true, canClaim: false },
        automaticWaitlist,
        spotsLeft: automaticWaitlist ? 0 : 1,
        registration: {
          entryStatus: 'cancelled',
          admissionRevision: 'current',
        },
      })
      state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
      act(() =>
        root.render(
          <TournamentPublicPageContent
            publicCode={publicCode}
            invitation={{
              reference: 'link',
              event: state.answers.event as Core.PlayerTournamentEvent,
            }}
          />,
        ),
      )
      act(() =>
        container
          .querySelector<HTMLInputElement>('input[type="checkbox"]')!
          .click(),
      )
      await click(
        automaticWaitlist
          ? 'Accept invitation · Join waitlist'
          : 'Accept invitation and pay — $16.52',
      )
      expect(
        automaticWaitlist ? state.registerSelf : state.createEntryCheckout,
      ).toHaveBeenCalledWith({
        ...(!automaticWaitlist && { expectedHoldDay: null }),
        tournamentId,
        personalInvitation: 'link',
        expectedRevision: 'current',
        answers: { eligible: true },
      })
      expect(
        automaticWaitlist ? state.createEntryCheckout : state.registerSelf,
      ).not.toHaveBeenCalled()
    },
  )
  test('sharing controls follow the live answer version and disappear on deletion', async () => {
    const registration = { ...pending(true), _id: 'registration' }
    const record = {
      answerId: 'answer',
      answers: { publisherId: 'SYN-123' },
      shared: false,
      revision: 0,
    }
    state.mine.mockReturnValue(record)
    render({ fields, registration })
    expect(container.querySelector('input')).toBeNull()
    await click('Share with organization owners')
    expect(state.decide).toHaveBeenCalledWith({
      registrationId: 'registration',
      answerId: 'answer',
      revision: 0,
      decision: 'share',
    })
    state.mine.mockReturnValue({ ...record, shared: true, revision: 1 })
    render({ fields, registration })
    await click('Stop sharing')
    expect(state.decide).toHaveBeenLastCalledWith({
      registrationId: 'registration',
      answerId: 'answer',
      revision: 1,
      decision: 'withdraw',
    })
    state.mine.mockReturnValue(null)
    render({ fields, registration })
    expect(container.textContent).not.toContain('SYN-123')
  })
})

describe('personal convention warnings', () => {
  const convention = { ...summerCon, scheduleWarning: 'same_start' } as const
  test.each([
    ['Register for this event', {}],
    ['Request to register', { approval: true, paid: true }],
    ['Register — $16.52', { paid: true }],
    [
      'Complete payment — $16.52',
      {
        paid: true,
        approval: true,
        registration: pending(),
        order: order('requires_payment', 'post_approval'),
      },
    ],
  ] as const)('keeps %s available', (label, scenario) => {
    render({ ...scenario, convention })
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'starts at the same time',
    )
    expect(button(label).disabled).toBe(false)
  })
  test('hides cached parent details and warnings until the current socket and viewer agree', () => {
    render({ convention })
    expect(container.textContent).toContain('Summer Con')
    state.connection.mockReturnValue({
      isWebSocketConnected: false,
      connectionCount: 1,
    })
    render({ convention })
    expect(container.textContent).not.toMatch(/Summer Con|Schedule conflict/)
    state.connection.mockReturnValue({
      isWebSocketConnected: true,
      connectionCount: 2,
    })
    for (const subject of [
      undefined,
      'previous-account',
      null,
      new Error('offline'),
    ]) {
      state.subject.mockReturnValue(subject)
      render({ convention })
      expect(state.subject).toHaveBeenLastCalledWith({ observation: 2 })
      expect(button('Register for this event').disabled).toBe(false)
      expect(container.textContent).not.toMatch(/Summer Con|Schedule conflict/)
      expect(
        container.querySelector('a[href="/conventions/SUMCON"]'),
      ).toBeNull()
    }
    state.subject.mockReturnValue('player')
    render({ convention: null })
    expect(container.textContent).not.toMatch(/Summer Con|Schedule conflict/)
    render({ convention })
    expect(container.textContent).toContain('Schedule conflict')
  })
  test('clears the warning across sign-out and schedule updates', () => {
    render({ convention, registration: confirmed('active') })
    expect(container.textContent).toContain('Schedule conflict')
    render({ convention, viewer: 'signedOut' })
    expect(container.textContent).not.toMatch(/Schedule conflict|Summer Con/)
    render({ convention: summerCon })
    expect(container.textContent).not.toContain('Schedule conflict')
  })
})

test.each([true, false])(
  'a replacement withdrawal clears the draft and submits only reviewed answers, paid %s',
  async (paid) => {
    const fields = { publisher: 'off', eligibility: 'required' } as const
    const show = (cancelledGuestFiling: string) =>
      render({
        paid,
        fields,
        joinAccess: { invited: false, canClaim: false, cancelledGuestFiling },
      })
    const checkbox = () =>
      container.querySelector<HTMLInputElement>('input[type=checkbox]')!
    state.createEntryCheckout.mockResolvedValue({ kind: 'registered' })
    show('first')
    act(() => checkbox().click())
    show('first')
    expect(checkbox().checked).toBe(true)
    show('second')
    expect(checkbox().checked).toBe(false)
    act(() => checkbox().click())
    await click(paid ? 'Register — $16.52' : 'Register for this event')
    expect(
      paid ? state.createEntryCheckout : state.registerSelf,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCancelledFiling: 'second',
        answers: { eligible: true },
      }),
    )
  },
)
