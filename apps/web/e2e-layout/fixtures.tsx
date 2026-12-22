import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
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
export const createServerFn = () => ({
  handler: () => () => Promise.resolve({}),
})
export const createIsomorphicFn = () => ({
  server: () => ({ client: (fn: unknown) => fn }),
})
export const auth = () => null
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
  publicCode: 'PLAYER',
  historyVisible: true,
}
const organization = { _id: 'org', name: 'Local Games' }
const startDate = Date.now() + 86400000
const convention = {
  _id: 'con',
  publicCode: 'LOCAL',
  name: 'Local Convention',
  timeZone: 'America/New_York',
  startDate,
  endDate: startDate + 86400000,
  organizationId: 'org',
  lifecycle: 'registration',
  visibility: 'public',
  playerCapacity: 120,
  confirmedRegistrationCount: 24,
}
const params = new URLSearchParams(location.search)
const contrast = params.has('contrast')
const roster = location.search.includes('roster')
const timerState = params.get('timer')
const clock = {
  roundId: 'r2',
  durationMs: 3000000,
  startedAt: Date.now() - (timerState === 'overtime' ? 3120000 : 600000),
}
const tournament = {
  reviewStandings: location.search.includes('review'),
  automaticWaitlist: roster,
  ...convention,
  _id: 'cup',
  name: 'Friday Night Championship',
  format: roster ? 'registration only' : 'modern',
  decklistRequired: !roster,
  lifecycle:
    roster || (contrast && location.pathname.endsWith('/settings'))
      ? 'registration'
      : 'in_progress',
  roundTimer:
    timerState === 'idle'
      ? undefined
      : timerState === 'paused'
        ? { ...clock, kind: 'paused', remainingMs: 754000 }
        : {
            ...clock,
            kind: 'running',
            endsAt: clock.startedAt + clock.durationMs,
          },
}
const registration = {
  _id: 'reg',
  entryStatus: 'confirmed',
  participationStatus: 'active',
  name: player.name,
}
const event = {
  tournament,
  organizationName: organization.name,
  registeredCount: 24,
  publication: { standings: true, pairings: true },
  convention:
    signedIn && !roster && location.search.includes('conflict')
      ? {
          publicCode: convention.publicCode,
          name: convention.name,
          myBadgeCompsThisEvent: false,
          scheduleWarning: 'both_live',
        }
      : null,
  badgeGate: null,
  joinAccess: { invited: false, canClaim: false },
}
const plannedRounds = location.search.includes('ready') ? 15 : 5
const phase = {
  _id: 'phase',
  phaseType: 'swiss',
  phaseOrder: 1,
  phaseCutoff: null,
  phaseRoundMode: 'fixed',
  phaseTotalRounds: plannedRounds,
  roundCount: plannedRounds,
  bestOf: 3,
}
const manualPairing = location.search.includes('unpaired')
const round = {
  _id: 'r2',
  tournamentPhaseId: 'phase',
  roundNumber: 2,
  roundName: 'Round 2',
  roundStatus: 'in_progress',
  pairingsPublishedAt: manualPairing ? undefined : 1,
}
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
  isMe: i === 0,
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
// These are presentation states. The separate loopback rehearsal drives
// real claims, authentication, acknowledgements, loss and handoff.
const broadcastState = new URLSearchParams(location.search).get('broadcast')
const scoring = !!broadcastState
const claim = {
  assignmentId: 'feature',
  writerGeneration: 2,
  controlRevision: 3,
  writerToken: 'layout-only',
}
const appearance = { appear: true, showName: true }
const display = { cameraLeft: 'a', palette: 'mint', nameA: true, nameB: true }
const table = {
  assignmentId: claim.assignmentId,
  appearanceRevision: 1,
  permissionA: appearance,
  permissionB: appearance,
  presentation: display,
  trackable: true,
  official: null,
  labelA: 'Avery Player',
  labelB: 'Casey Player',
  seatA: 'a',
  seatB: 'b',
  round: 'Round 2',
  table: 7,
  bestOf: 3,
  observed: { lifeA: 17, lifeB: 9, winsA: 1, winsB: 0, draws: 1 },
}
const selected = scoring
  ? {
      choice: { kind: 'match', assignmentId: table.assignmentId, ...display },
      graphic: {
        kind: 'match',
        event: tournament.name,
        round: table.round,
        table: 7,
        left: { name: table.labelA, life: 17, wins: 1 },
        right: { name: table.labelB, life: 9, wins: 0 },
        draws: 1,
        bestOf: 3,
        theme: { palette: 'mint' },
      },
      assignment: table,
      issue: null,
    }
  : {
      choice: { kind: 'test' },
      graphic: { kind: 'test' },
      assignment: null,
      issue: null,
    }

export function useWriter({ nonce }: { nonce: string }) {
  const desk = location.pathname.startsWith('/admin')
  return {
    session: scoring
      ? {
          claim,
          visit:
            broadcastState === 'recovery' ? '' : nonce + (desk ? '-demo' : ''),
        }
      : null,
  }
}

const answers: Record<string, unknown> = {
  'cardCatalog:latest': null,
  'tournaments/eventStaff:manage': scoring
    ? [
        {
          assignmentId: 'staff',
          role: 'coverage',
          name: 'Una Helper',
          account: null,
        },
      ]
    : [],
  'tournaments/eventStaff:board': {
    name: tournament.name,
    role: 'scorekeeper',
    round: {
      name: round.roundName,
      bestOf: 3,
      allowDraws: true,
      tables: [
        {
          table: 9,
          players: players.map(({ name }) => ({ name })),
          pending: true,
          minutes: 0,
          edit: { matchId: 'match', expected: 'local' },
        },
      ],
    },
  },
  'tournaments/invites:resolveJoinCode': null,
  'conventions/registrations:getMyBadge': null,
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
  'tournaments/decklists:listMissingDecklists': [],
  'users:hasUnclaimedGuest': false,
  'users:me': player,
  'users:viewerSubject': signedIn ? 'fixture-player' : null,
  'users:getPublicPlayer': player,
  'organizations:listMine': [{ organization, membership: { role: 'owner' } }],
  'organizations:listMembers': [],
  'organizations:listInvitations': [],
  'conventions/lifecycle:getPublicConvention': {
    convention,
    organizationName: organization.name,
    registeredCount: 5,
  },
  'conventions/lifecycle:getManagedConvention': { convention },
  'conventions/ticketTypes:listTicketTypesForOrganizer': [],
  'conventions/ticketTypes:listPublicTicketTypes': [],
  'conventions/events:countChildEvents': { count: 0, hasMore: false },
  'tournaments/lifecycle:previewTournamentCopy': {
    name: tournament.name,
    timeZone: tournament.timeZone,
    visibility: tournament.visibility,
    start: '2030-01-11T18:00',
    revision: 'local',
    decklistRequired: true,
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
  'tournaments/lifecycle:getTournamentSetup': {
    tournament,
    phases: [phase],
    testConfig: null,
  },
  'tournaments/registrations:getPendingReviewCount': { count: 2 },
  'tournaments/registrations:getMyRegistration': registration,
  'tournaments/registrations:getAttendance': {
    checkInEnabled: false,
    canConfigure: false,
  },
  'tournaments/player:getMyCurrentMatch': {
    kind: 'match',
    myRegistrationId: 'reg',
    myRegistrationStatus: 'active',
    tournament,
    round,
    match,
    me: { isBye: false, name: player.name },
    opponent: { name: 'Avery Player' },
  },
  'tournaments/player:getLatestStandings': { roundNumber: 1, rows },
  'tournaments/player:getMyMatchHistory': [],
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
    rewind: { eligible: false },
    field: {
      active: 24,
      confirmed: 24,
      dropped: 0,
      eliminated: 0,
      disqualified: 0,
    },
    liveRound: {
      tableCount: 12,
      resultsIn: location.search.includes('ready') ? 12 : 11,
      activeTableCount: 1,
      byeCount: 0,
      playerReportedCount: 0,
    },
    phases: [
      {
        phase,
        timeline: { startRoundNumber: 1, plannedRoundCount: plannedRounds },
        rounds: [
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
    ],
    nextStep: {
      roundId: round._id,
      kind: manualPairing ? 'publishPairings' : 'completeRound',
      ready: location.search.includes('ready'),
      reason: manualPairing ? '2 unpaired players' : 'Matches pending',
    },
  },
  'tournaments/broadcast:marker': null,
  'tournaments/broadcast:reviewedTables': {
    page: [],
    isDone: true,
    continueCursor: '',
  },
  'tournaments/broadcast:console': {
    canConfigure: scoring,
    unavailable: null,
    source: { sourceId: 'demo', sourceKey: 'demo', programRevision: 0 },
    round: { roundId: 'r2', published: true, label: 'Round 2' },
    preview: selected,
    program: selected,
    candidate: null,
    control: scoring
      ? {
          role: 'desk',
          status: 'active',
          assignment: table,
          assignmentId: table.assignmentId,
        }
      : null,
    draftRevision: 1,
    controlRevision: claim.controlRevision,
  },
  'tournaments/broadcast:controller': {
    event: 'Local championship',
    round: 'Round 2',
    table: 7,
    labelA: 'Player A',
    labelB: 'Player B',
    claimed: scoring,
    observed: { lifeA: 20, lifeB: 20, winsA: 0, winsB: 0, draws: 0 },
    ...(scoring && {
      ...table,
      writerGeneration: claim.writerGeneration,
      controlRevision: claim.controlRevision,
      gameGeneration: 1,
      observationRevision: 1,
      lastAcknowledgement:
        broadcastState === 'sides'
          ? undefined
          : {
              commandId: 'orientation',
              observationRevision: 1,
              gameGeneration: 1,
            },
      orientationRevision: 1,
      cameraLeft: 'a',
      canUndo: true,
      undoKind: 'win',
    }),
  },
  'tournaments/rounds:listRoundPairings': [{ match, players }],
  'tournaments/publicResults:getPublicStandings': {
    standings: {
      roundName: 'Round 1',
      rows: rows.map(({ isMe: _isMe, ...row }) => row),
    },
  },
  'tournaments/publicResults:getPublicMatches': {
    phases: [{ ...phase, rounds: [{ ...round, roundId: round._id }] }],
    round: { ...round, ...phase, roundId: round._id },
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

export function useQuery(ref: FunctionReference<'query'>, args: unknown) {
  if (args === 'skip') return undefined
  const key = getFunctionName(ref)
  if (!(key in answers)) throw new Error('Missing layout fixture: ' + key)
  return answers[key] ?? null
}
export function useQuery_experimental({
  query,
  args,
}: {
  query: FunctionReference<'query'>
  args: unknown
}) {
  const data = useQuery(query, args)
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
  'tournaments/lifecycle:listPublic': [
    { ...tournament, registeredCount: 24, organizationName: organization.name },
  ],
  'tournaments/lifecycle:listForOrganization': [
    { ...tournament, registeredCount: 24 },
  ],
  'tournaments/registrations:listMyTournaments': [
    {
      tournament: { ...tournament, registeredCount: 24 },
      organizationName: organization.name,
      registration,
    },
  ],
  'tournaments/registrations:listRegistrationPage': [
    {
      registration,
      canSetFixedTable: contrast && !roster,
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
export const useAction = () => write
export const useConvex = () => ({
  connectionState: useConvexConnectionState,
  subscribeToConnectionState: () => () => {},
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
