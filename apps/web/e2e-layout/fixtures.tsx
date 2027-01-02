import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { useMemo, useSyncExternalStore } from 'react'
import type { FunctionReference } from 'convex/server'
import type { PropsWithChildren } from 'react'

const signedIn = !location.search.includes('guest')
export function ClerkProvider({ children }: PropsWithChildren) {
  return children
}
export const ConvexProviderWithAuth = ClerkProvider
export const Authenticated = signedIn ? ClerkProvider : () => null
export const Unauthenticated = signedIn ? () => null : ClerkProvider
export const AuthLoading = () => null
export const TanStackRouterDevtools = () => null
export const useAuth = () => ({ isLoaded: true, isSignedIn: signedIn })
export const useClerk = () => ({})
export const useUser = () => ({
  user: {
    id: 'fixture-player',
    firstName: 'Casey',
    primaryEmailAddress: { emailAddress: 'casey@example.test' },
  },
})
export const useConvexAuth = () => ({
  isAuthenticated: signedIn,
  isLoading: false,
})
export const useConvexConnectionState = () => ({
  connectionCount: 1,
  isWebSocketConnected: true,
})
export const createIsomorphicFn = () => ({
  server: () => ({ client: (fn: unknown) => fn }),
})
export const getCookie = () => null
// Exercise the real sign-in and sign-up frames with a tall, constrained
// replacement for the third-party widget. No credentials or provider script.
function AuthPanel({ label }: { label: string }) {
  return (
    <section
      data-auth-panel
      style={{
        width: '25rem',
        maxWidth: '100%',
        minHeight: '30rem',
        padding: '1rem',
      }}
    >
      <label>
        Email
        <input type="email" />
      </label>
      <button>{label}</button>
    </section>
  )
}
export function SignIn() {
  return <AuthPanel label="Sign in" />
}
export function SignUp() {
  return <AuthPanel label="Sign up" />
}

const player = {
  _id: 'player',
  name: 'Casey Player',
  playerNames: {
    username: 'casey',
    firstName: 'Casey',
    lastName: 'Player',
    listedAs: 'realName',
  },
  publicCode: 'PLAYER',
  historyVisible: true,
}
const params = new URLSearchParams(location.search)
const contrast = params.has('contrast')
// A finished paid event whose transfer failed.
const payout = params.has('payout')
// An organization whose name the operator has not approved.
const unreviewed = params.has('unreviewed')
const suspended = params.has('suspended')
const organization = {
  _id: 'org',
  name: 'Local Games',
  ...(unreviewed
    ? { reviewStatus: 'unreviewed', reviewRequestedAt: 1 }
    : { reviewStatus: 'approved' }),
}
const startDate = Date.now() + 86400000
// An on-demand event that opened an hour ago.
const openHours = {
  opensAt: Date.now() - 3600000,
  closesAt: Date.now() + 36000000,
}
// The states of a convention that approves badges.
const badges = params.get('badges')
const convention = {
  registrationRequiresApproval: badges !== null,
  _id: 'con',
  publicCode: 'LOCAL',
  name: 'Local Convention',
  timeZone: 'America/New_York',
  startDate,
  endDate: startDate + 86400000,
  organizationId: 'org',
  lifecycle: payout ? 'completed' : 'registration',
  visibility: 'public',
  playerCapacity: 120,
  confirmedRegistrationCount: 24,
}
const roster = location.search.includes('roster')
const timerState = params.get('timer')
// Players at their draft tables, or building decks from ?draft=building.
const draftStage = params.get('draft')
const clock = {
  roundId: 'r2',
  durationMs: 3000000,
  startedAt: Date.now() - (timerState === 'overtime' ? 3120000 : 600000),
}
const tournament = {
  roundDurationMs: params.has('longRound') ? 240 * 60_000 : undefined,
  reviewStandings: location.search.includes('review'),
  automaticWaitlist: roster,
  ...convention,
  _id: 'cup',
  name: 'Friday Night Championship',
  format: roster ? 'registration only' : draftStage ? 'draft' : 'modern',
  decklistRequired: !roster,
  entryFeeCents: payout ? 1500 : undefined,
  lifecycle: payout
    ? 'completed'
    : roster || (contrast && location.pathname.endsWith('/settings'))
      ? 'upcoming'
      : 'in_progress',
  registration:
    roster || (contrast && location.pathname.endsWith('/settings'))
      ? 'open'
      : 'closed',
  roundTimer:
    timerState === 'idle' || draftStage === 'drafting'
      ? undefined
      : timerState?.startsWith('paused')
        ? {
            ...clock,
            kind: 'paused',
            remainingMs: timerState === 'paused' ? 754000 : -125000,
          }
        : {
            ...clock,
            ...(draftStage && { roundId: undefined, durationMs: 1500000 }),
            kind: 'running',
            endsAt: clock.startedAt + (draftStage ? 1500000 : clock.durationMs),
          },
}
// An on-demand event whose sessions keep opening.
if (params.has('series'))
  Object.assign(tournament, {
    seriesId: 'series',
    lifecycle: 'upcoming',
    registration: 'open',
    startDate: openHours.closesAt,
    onDemand: openHours,
  })
const session = {
  _id: 'session-3',
  name: 'Friday Pod #3',
  publicCode: 'LOCAL',
  format: 'draft',
  lifecycle: 'upcoming',
  registration: 'open',
  startDate: openHours.closesAt,
  onDemand: openHours,
  timeZone: 'America/New_York',
  playerCapacity: 8,
  registeredCount: 3,
  entryFeeCents: 1500,
  awaitingReview: false,
  canClaim: false,
  queueBusy: false,
  registrationRequiresApproval: false,
}
// The same event while players wait in its line.
const line = {
  ...session,
  _id: 'line',
  name: 'Friday Pod',
  registeredCount: 5,
  entryStatus: 'confirmed',
  checkInMinutes: 5,
  repeats: true,
  place: 3,
}
// A scheduled event that repeats through the day.
if (params.has('times'))
  Object.assign(tournament, {
    seriesId: 'series',
    lifecycle: 'upcoming',
    registration: 'open',
  })
// Two sessions of one series in a public list, on their own or at a convention.
const listedSessions = (conventionId?: string) =>
  [3, 2].map((number) => ({
    ...session,
    _id: `session-${number}-${conventionId}`,
    name: `Friday Pod #${number}`,
    registeredCount: number === 3 ? 3 : 8,
    isTestEvent: false,
    conventionId,
    organizationName: 'Local Games',
    series: { publicCode: conventionId ?? 'LOCAL', name: 'Friday Pod' },
  }))
const registration = {
  _id: 'reg',
  entryStatus: 'confirmed',
  participationStatus: 'active',
  name: player.name,
}
const event = {
  tournament,
  organizationName: suspended ? null : organization.name,
  organizerReviewed: !unreviewed,
  suspended,
  registeredCount: 24,
  publication: {
    standings: true,
    standingsOpen: true,
    pairings: true,
    decklists: params.has('decklists')
      ? { audience: 'public', timing: 'start', canView: true }
      : undefined,
  },
  convention:
    signedIn && !roster && location.search.includes('conflict')
      ? {
          publicCode: convention.publicCode,
          name: convention.name,
          scheduleWarning: 'both_live',
        }
      : null,
  badgeGate: null,
  series: params.has('series') ? { publicCode: 'LOCAL' } : null,
  joinAccess: { invited: false, canClaim: false },
}
const plannedRounds = location.search.includes('ready') ? 15 : 5
const meetings = params.has('meetings')
const phase = {
  _id: 'phase',
  phaseType: 'swiss',
  phaseOrder: 1,
  phaseCutoff: null,
  phaseRoundMode: 'fixed',
  phaseTotalRounds: plannedRounds,
  phaseStatus: draftStage ? 'upcoming' : 'in_progress',
  draftStatus: draftStage ?? undefined,
  roundCount: plannedRounds,
  bestOf: 3,
  ...(meetings && { playerMeeting: true, playerMeetingStatus: 'completed' }),
}
const manualPairing = location.search.includes('unpaired')
const round = {
  _id: 'r2',
  matchSlices: 1,
  tournamentPhaseId: 'phase',
  roundNumber: 2,
  roundName: 'Round 2',
  roundStatus: 'in_progress',
  pairingsPublishedAt: manualPairing ? undefined : 1,
}
const draftSeats = Array.from({ length: 18 }, (_, i) => ({
  _id: 'seat' + i,
  registrationId: 'reg' + i,
  podNumber: i < 10 ? 1 : 2,
  seatNumber: i < 10 ? i + 1 : i - 9,
  playerName:
    i === 5 ? 'Maximiliana Featherstonehaugh-Montgomery' : 'Player ' + (i + 1),
  registrationStatus: i === 7 ? 'dropped' : 'active',
}))
const rows = Array.from({ length: 24 }, (_, i) => ({
  rank: i + 1,
  playerId: 'reg' + i,
  name: 'Player ' + (i + 1),
  matchPoints: 3,
  matchWins: 1,
  matchLosses: 0,
  matchDraws: 0,
  opponentMatchWinPct: 0.5,
  gameWinPct: 0.5,
  opponentGameWinPct: 0.5,
}))
const match = {
  _id: 'match',
  matchStatus: 'upcoming',
  tableNumber: 7,
  bestOf: 3,
}
const players = [player.name, 'Avery Player'].map((name, i) => ({
  name,
  playerName: name,
  registrationId: 'reg' + i,
  playerId: 'reg' + i,
  isBye: false,
  gameWins: null,
  gameLosses: null,
  gameDraws: null,
}))
const failedPayout = {
  status: 'failed',
  error: 'Stripe could not complete this transfer.',
  totalEntryCents: 36000,
  absorbedFeeCents: 0,
  remainingDeductionCents: 0,
  netCents: 36000,
}
const answers: Record<string, unknown> = {
  'payments/queries:getFeePreview': null,
  'payments/payouts:getTournamentPayout': failedPayout,
  'payments/payouts:getConventionPayout': failedPayout,
  'cardCatalog:latest': null,
  'tournaments/invites:resolveJoinCode': null,
  'tournaments/invites:getInviteLink': { code: 'ABCDEFGHJK' },
  'series:forTournament': {
    name: 'Friday Pod',
    publicCode: 'LOCAL',
    repeats: !params.has('times'),
    repeatHours: params.has('times') ? null : session.onDemand,
    line: params.has('times') ? null : tournament,
    newest: tournament,
    registering: tournament,
    upcoming: [0, 1, 2].map((later) => ({
      ...tournament,
      _id: later ? `later-${later}` : tournament._id,
      name: `Friday Pod #${later + 1}`,
      startDate: startDate + later * 7200000,
      confirmedRegistrationCount: 8 - later,
      ...(!params.has('times') && {
        onDemand: undefined,
        formingFrom: tournament._id,
      }),
    })),
    playing: [],
  },
  'series:get': {
    name: 'Friday Pod',
    publicCode: 'LOCAL',
    organizationName: suspended ? null : organization.name,
    organizerReviewed: !unreviewed,
    suspended,
    line: params.has('series') ? line : null,
    sessions: [
      ...(suspended ? [] : [session]),
      {
        ...session,
        _id: 'session-2',
        name: 'Friday Pod #2',
        registeredCount: 8,
        entryStatus: 'confirmed',
      },
      {
        ...session,
        _id: 'session-1',
        name: 'Friday Pod',
        lifecycle: 'in_progress',
        startDate: startDate - 90000000,
        registeredCount: 8,
      },
    ],
  },
  'conventions/registrations:getMyBadge':
    badges === 'waitlisted'
      ? { ticketTypeId: 'weekend', entryStatus: 'waitlisted' }
      : badges === 'pending'
        ? {
            ticketTypeId: 'weekend',
            entryStatus: 'pending',
            awaitingReview: true,
          }
        : null,
  'conventions/badgeReview:getPendingReviewCount': {
    count: badges === null ? 0 : 99,
    capped: badges !== null,
  },
  // ?series=line leaves the viewer waiting.
  'tournaments/player:getMySeat':
    params.get('series') === ''
      ? {
          tournamentId: 'session-3',
          publicCode: 'LOCAL',
          name: 'Friday Pod #3',
          lifecycle: 'upcoming',
          checkIn: { by: Date.now() + 240_000, done: false, waitingFor: 2 },
        }
      : null,
  'tournaments/player:getMissedCheckIn': null,
  'payments/queries:getMyBadgeOrder': null,
  'payments/queries:getMyBadgeRefundFlag': null,
  'payments/queries:getMyEntryOrder': null,
  'organizations:getArchiveBlocker': null,
  'tournaments/registrations:getLateEntrySeats': null,
  'personalInvitations:canSend': false,
  'tournaments/rounds:previewStandings': {
    token: 'local-review',
    roundNumber: 1,
    final: false,
    rows,
    unranked: [
      {
        name: 'Unranked entrant',
        matchWins: 0,
        matchLosses: 1,
        matchDraws: 0,
        matchPoints: 0,
      },
    ],
  },

  'payments/connect:getOrganizationPaymentSettings': {
    stripeConfigured: false,
    canManage: true,
    connection: null,
  },
  'tournaments/decklists:listMissingDecklists': params.has('decklists')
    ? rows.map((row) => ({
        registrationId: row.playerId,
        playerName: row.name,
      }))
    : [],
  'users:hasUnclaimedGuest': false,
  'users:me': player,
  'push:settings': {
    configured: true,
    settings: {
      enabled: false,
      detailed: false,
      inApp: { tournament: true, pairing: true, round: false, reminder: false },
      push: { tournament: true, pairing: true, round: false, reminder: false },
    },
  },
  'users:signInDue': null,
  'users:needsPlayerNames': location.search.includes('setup'),
  'users:viewerSubject': signedIn ? 'fixture-player' : null,
  'users:getPublicPlayer': player,
  'organizations:listMine': [{ organization, membership: { role: 'owner' } }],
  'organizations:listSuspended': suspended
    ? [
        {
          name: organization.name,
          reason: 'This name belongs to another store.',
        },
      ]
    : [],
  'organizations:listMembers': [],
  'organizations:listInvitations': [],
  'conventions/lifecycle:getPublicConvention': {
    convention,
    invited: false,
    organizationName: suspended ? null : organization.name,
    organizerReviewed: !unreviewed,
    suspended,
    registeredCount: 5,
  },
  'conventions/lifecycle:getManagedConvention': { convention },
  'conventions/invites:getInviteLink': { code: 'ABCDEFGHJK' },
  'conventions/ticketTypes:listTicketTypesForOrganizer': payout
    ? [
        {
          _id: 'ticket',
          name: 'Weekend badge',
          priceCents: 1500,
          confirmedCount: 24,
          salesOpen: true,
          effectiveSaleEndDate: convention.endDate,
        },
      ]
    : [],
  'conventions/ticketTypes:listPublicTicketTypes':
    badges === null
      ? []
      : [
          {
            ticketTypeId: 'weekend',
            name: 'General admission',
            description: 'Admission for all convention days.',
            priceCents: 2000,
            totalWithFeesCents: 2194,
            salesOpen: true,
            soldOut: false,
            saleStartDate: null,
            saleEndDate: convention.endDate,
            admissionStartDate: null,
            admissionEndDate: null,
          },
        ],
  'conventions/events:listPublicOnDemandEvents': listedSessions(),
  'conventions/events:countChildEvents': { count: 0, hasMore: false },
  'tournaments/lifecycle:previewTournamentCopy': {
    name: tournament.name,
    timeZone: tournament.timeZone,
    visibility: tournament.visibility,
    start: '2030-01-11T18:00',
    revision: 'local',
    repeats: false,
    decklistRequired: true,
    registrationClosesAt: null,
  },
  'tournaments/rounds:getRoundPrint': location.pathname.endsWith('/standings')
    ? {
        kind: 'standings',
        tournament: tournament.name,
        revision: 1,
        phase: 'Swiss',
        round: 'Round 1',
        rows: rows.map((row) => ({
          ...row,
          player: { name: row.name, number: row.rank },
        })),
      }
    : manualPairing
      ? null
      : {
          kind: 'pairings',
          tournament: tournament.name,
          revision: 1,
          phase: 'Swiss',
          round: round.roundName,
          held: false,
          bestOf: phase.bestOf,
          tables: [
            {
              table: match.tableNumber,
              one: { name: players[0].name, number: 1 },
              two: { name: players[1].name, number: 2 },
            },
          ],
          byes: [],
          byeLabel: 'Bye',
        },
  'tournaments/lifecycle:getManagedTournament': { tournament },
  'tournaments/lifecycle:getPublicTournament': event,
  'tournaments/lifecycle:getDetailsMarkdown': null,
  'tournaments/lifecycle:getTournamentSetup': {
    tournament,
    phases: [phase],
    testConfig: null,
  },
  'tournaments/registrations:getPendingReviewCount': { count: 2 },
  'tournaments/registrations:getMyRegistration': registration,
  'tournaments/registrations:getDropReview': {
    dropToken: 'local-review',
    concedes: true,
    refundCount: 0,
  },
  'tournaments/registrations:getAttendance': {
    checkInEnabled: false,
    canConfigure: false,
  },
  'tournaments/draft:listDraftSeats': {
    draftStatus: draftStage,
    seats: draftSeats,
  },
  'tournaments/player:getMyCurrentMatch': {
    kind: draftStage ? 'draft' : 'match',
    draft: {
      stage: draftStage,
      phaseName: 'Phase 1',
      podNumber: 1,
      seatNumber: 3,
      seats: draftSeats
        .filter((seat) => seat.podNumber === 1)
        .map((seat) => ({
          seatNumber: seat.seatNumber,
          name: seat.playerName,
          left: seat.registrationStatus !== 'active',
        })),
    },
    myRegistrationId: 'reg',
    myRegistrationStatus: 'active',
    tournament,
    round,
    match,
    me: { isBye: false, name: player.name },
    opponent: { name: 'Avery Player' },
  },
  'tournaments/player:getMyAlerts': [alertEvent()],
  'tournaments/player:getMyStanding': { version: '1.0', rank: 1 },
  'tournaments/player:getMyMatchHistory': [],
  'tournaments/decklists:getMyDecklistStatus': {
    registrationId: 'reg',
    decklist: null,
    submissionOpen: !location.search.includes('closed'),
  },
  'tournaments/decklists:getMyDecklist': {
    registrationId: 'reg',
    decklist: null,
    revision: 0,
    enforceDecklistLegality: contrast,
    submissionOpen: !location.search.includes('closed'),
    format: 'modern',
  },
  'tournaments/rounds:getPairingsBoard': {
    tournament,
    advanceTarget: 'local-round-2',
    nextStartingTable: 1,
    playersAwaitingDetails: [],
    rewind: { eligible: false },
    field: {
      active: 24,
      confirmed: 24,
      dropped: 0,
      eliminated: 0,
      disqualified: 0,
    },
    liveRound: draftStage
      ? null
      : {
          tableCount: 12,
          resultsIn: location.search.includes('ready') ? 12 : 11,
          activeTableCount: 1,
        },
    phases: [
      {
        phase,
        timeline: {
          startRoundNumber: 1,
          plannedRoundCount: meetings ? null : plannedRounds,
        },
        rounds: draftStage
          ? []
          : [
              {
                ...round,
                _id: 'r1',
                roundNumber: 1,
                roundName: 'Round 1',
                roundStatus: 'completed',
              },
              round,
            ],
      },
      ...(meetings
        ? [
            {
              phase: {
                ...phase,
                _id: 'phase2',
                phaseOrder: 2,
                playerMeetingStatus: undefined,
              },
              timeline: {
                startRoundNumber: null,
                plannedRoundCount: plannedRounds,
              },
              rounds: [],
            },
          ]
        : []),
    ],
    nextStep: draftStage
      ? {
          kind:
            draftStage === 'drafting' ? 'startDeckBuilding' : 'startTournament',
          phaseId: 'phase',
          ready: true,
          reason: null,
        }
      : {
          roundId: round._id,
          kind: manualPairing ? 'publishPairings' : 'completeRound',
          ready: location.search.includes('ready'),
          reason: manualPairing ? '2 unpaired players' : 'Matches pending',
        },
  },
  'tournaments/rounds:listRoundPairings': [{ match, players }],
  'tournaments/rounds:listRoundPlayerLabels': [],
  'tournaments/publicResults:listPublicDecklists': rows.map((row) => ({
    code: row.playerId,
    name: row.name,
  })),
  'tournaments/publicResults:getPublicDecklist': {
    name: 'Local deck',
    maindeck: [{ name: 'Island', quantity: 60 }],
    sideboard: [],
  },
  'tournaments/publicResults:getPublicStandings': {
    standings: {
      roundNumber: 1,
      roundName: 'Round 1',
      version: '1.0',
      rows,
    },
  },
  'tournaments/publicResults:getPublicMatches': {
    phases: [{ ...phase, rounds: [{ ...round, roundId: round._id }] }],
    round: { ...round, ...phase, roundId: round._id, slices: 1 },
    matches: [
      {
        ...match,
        matchId: match._id,
        players,
        playerReported: false,
        resultKind: null,
      },
    ],
  },

  'tournaments/registrations:roundFavorites': tournament.reviewStandings
    ? rows.filter((row) => row.rank % 2 === 0).map((row) => row.playerId)
    : ['reg0'],
  'tournaments/rounds:listRoundStandings': rows.map((standing) => ({
    standing,
    playerName: standing.name,
    registrationStatus: 'active',
  })),
  'tournaments/rounds:listUnpairedPlayers': manualPairing
    ? [
        { registrationId: 'first', playerName: 'Alex' },
        {
          registrationId: 'second',
          playerName: 'Alexandra Morgan Stephenson Ramirez Montgomery Taylor',
        },
      ]
    : [],
}
// Publishes another pairing at the given table, for the alerts at the root.
const alertListeners = new Set<() => void>()
window.addEventListener('layout-alert', (published) => {
  const { detail } = published as CustomEvent<number>
  answers['tournaments/player:getMyAlerts'] = [alertEvent(detail)]
  for (const listener of alertListeners) listener()
})
function alertEvent(tableNumber?: number) {
  return {
    publicCode: 'LOCAL',
    tournament: { name: tournament.name, lifecycle: 'in_progress' },
    myRegistrationId: 'reg',
    myRegistrationStatus: 'active',
    ...(tableNumber === undefined
      ? { kind: 'pairings_pending' }
      : {
          kind: 'match',
          round: { roundNumber: 2 },
          match: {
            _id: 'alert-' + tableNumber,
            tableNumber,
            matchStatus: 'upcoming',
          },
          me: { isBye: false },
        }),
  }
}
// The CSV rehearsal supplies synthetic results from the Convex specs.
const replay = (
  window as Window & {
    standingsReplay?: {
      board: unknown
      rows: unknown
      query: (args: unknown) => Promise<unknown>
    }
  }
).standingsReplay
if (replay) {
  answers['tournaments/rounds:getPairingsBoard'] = replay.board
  answers['tournaments/rounds:listRoundStandings'] = replay.rows
  answers['tournaments/rounds:previewStandings'] = null
}
// The large-field timing supplies its own matches and standings.
Object.assign(
  answers,
  (window as Window & { fieldAnswers?: Record<string, unknown> }).fieldAnswers,
)

export function useQuery(ref: FunctionReference<'query'>, args: unknown) {
  if (args === 'skip') return undefined
  const key = getFunctionName(ref)
  if (!(key in answers)) throw new Error('Missing layout fixture: ' + key)
  return answers[key] ?? null
}
export function useQueries(
  queries: Record<string, { query: FunctionReference<'query'>; args: unknown }>,
) {
  return useMemo(
    () =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => [
          key,
          useQuery(query, args),
        ]),
      ),
    [queries],
  )
}
export function useQuery_experimental({
  query,
  args,
}: {
  query: FunctionReference<'query'>
  args: unknown
}) {
  const data = useSyncExternalStore(
    (listener) => {
      alertListeners.add(listener)
      return () => alertListeners.delete(listener)
    },
    () => useQuery(query, args),
  )
  return data === undefined
    ? { status: 'pending' }
    : { status: 'success', data }
}
const empty = {
  status: 'Exhausted',
  results: [],
  loadMore: () => {},
  isLoading: false,
}
const pages: Record<string, Array<unknown>> = {
  'conventions/registrations:listBadgePage':
    badges === null
      ? []
      : [
          {
            registration: {
              _id: 'request',
              entryStatus: 'pending',
              awaitingReview: true,
            },
            playerName: 'Alexandra Morgan Stephenson Ramirez',
            paymentStatus: null,
            approveEffect: 'pending',
            waitlistEffect: 'waitlist',
          },
          {
            registration: { _id: 'full', entryStatus: 'waitlisted' },
            playerName: 'Avery Player',
            paymentStatus: null,
            approveEffect: null,
            waitlistEffect: null,
          },
          {
            registration: { _id: 'paid', entryStatus: 'confirmed' },
            playerName: player.name,
            paymentStatus: 'paid',
            approveEffect: null,
            waitlistEffect: null,
          },
        ].map((row) => ({
          ...row,
          ticketTypeName: 'General admission',
          approveSoldOut: row.registration._id === 'full',
          rejectEffect:
            row.registration.entryStatus === 'confirmed' ? 'remove' : 'decline',
        })),
  'tournaments/lifecycle:listPublic': [
    {
      ...tournament,
      lifecycle: 'upcoming',
      // The longest action: a scheduled opening.
      registration: 'closed',
      registrationOpensAt: startDate - 3600000,
      registeredCount: 24,
      organizationName: organization.name,
      venue: {
        name: 'Community Hall',
        street: '1 Main St',
        city: 'Boston',
        region: 'MA',
        postalCode: '02111',
        country: 'US',
      },
    },
  ],
  'tournaments/lifecycle:listPublicOnDemand': [
    ...listedSessions(),
    ...listedSessions('con'),
  ],
  'conventions/lifecycle:listPublic': [
    {
      ...convention,
      registeredCount: 12,
      organizationName: organization.name,
      // The longest action: badges that go on sale later.
      sales: [{ opensAt: startDate - 3600000, closesAt: startDate }],
    },
  ],
  'tournaments/lifecycle:listForOrganization': [
    { ...tournament, registeredCount: 24 },
  ],
  'tournaments/registrations:listMyTournaments': [
    {
      tournament: { ...tournament, registeredCount: 24 },
      organizationName: suspended ? null : organization.name,
      organizerReviewed: !unreviewed,
      suspended,
      registration,
    },
  ],
  'tournaments/registrations:listRegistrationPage': [
    {
      registration,
      canSetFixedTable: contrast && !roster,
      dropEffect: contrast ? 'drop' : undefined,
      dropToken: 'local-drop',
      playerName: player.name,
      favorite: true,
      favoriteMembershipId: 'member',
    },
    ...(roster
      ? [
          {
            registration: {
              _id: 'waiting',
              entryStatus: 'waitlisted',
              waitlistTicket: 9,
            },
            favorite: false,
            favoriteMembershipId: 'member',
            playerName: 'Waiting Player',
          },
        ]
      : []),
  ],
}
export function usePaginatedQuery(
  ref: FunctionReference<'query'>,
  args: { lifecycle?: string; favorites?: object } | 'skip',
) {
  if (
    args === 'skip' ||
    (args.lifecycle && args.lifecycle !== tournament.lifecycle)
  )
    return empty
  const key = getFunctionName(ref)
  const results = pages[key] ?? empty.results
  if (
    key === 'tournaments/registrations:listRegistrationPage' &&
    args.favorites
  )
    return {
      ...empty,
      results: results.filter((row) => (row as { favorite: boolean }).favorite),
    }
  return { ...empty, results }
}
const write = () => Promise.resolve(null)
// Let the motion check inspect pending feedback before the local write resolves.
function advance() {
  return new Promise<void>((resolve) => {
    const request = new CustomEvent('layout-advance', {
      cancelable: true,
      detail: resolve,
    })
    if (window.dispatchEvent(request)) resolve()
  })
}
export function useMutation(ref: FunctionReference<'mutation'>) {
  const name = getFunctionName(ref)
  if (contrast && name === 'tournaments/decklists:submitMyDecklist')
    return () =>
      Promise.reject(
        new ConvexError({
          code: 'DECKLIST_REFUSED',
          status: 'illegal',
          rules: ['banned'],
        }),
      )
  if (
    contrast &&
    (name === 'tournaments/registrations:setFixedTable' ||
      name === 'tournaments/rounds:pairPlayers')
  )
    return () => Promise.reject(new Error('Table unavailable'))
  return name === 'tournaments/rounds:advance' ? advance : write
}
export function useAction(ref: FunctionReference<'action'>) {
  if (
    contrast &&
    getFunctionName(ref) === 'payments/connect:refreshAccountStatus'
  )
    return () => Promise.reject(new Error('Stripe is unavailable'))
  return write
}
export const useConvex = () => ({
  query: (ref: FunctionReference<'query'>, args: unknown) => {
    const name = getFunctionName(ref)
    if (contrast && name === 'tournaments/entrantImport:preview')
      return Promise.resolve({
        token: 'local-preview',
        columns: [],
        seatsRemaining: 0,
        checkIn: false,
        late: null,
        rows: [
          {
            line: 2,
            name: 'Casey',
            email: 'invalid',
            status: 'error',
            detail: 'Invalid email',
          },
        ],
      })
    return replay && name === 'tournaments/rounds:getStandingsCsv'
      ? replay.query(args)
      : write()
  },
})
