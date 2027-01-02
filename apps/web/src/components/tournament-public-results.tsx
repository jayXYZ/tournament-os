import { memo, useDeferredValue, useMemo, useRef, useState } from 'react'
import { useQuery } from 'convex/react'
import { ChevronLeft, ChevronRight, ListOrdered, Swords } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  displayPlayerName,
  isEnded,
  standingsAreFinal,
  useKeptResult,
  useSettledQuery,
} from '@paper-pairings/core'
import type { PlayerTournamentEvent } from '@paper-pairings/core'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ScoreSlip } from '@/components/shared/score-slip'
import {
  ScoreSlipPlayers,
  ScoreSlipResult,
  ScoreSlipTable,
} from '@/components/shared/score-slip'
import { LongList } from '@/components/shared/long-list'
import { SectionHeader } from '@/components/shared/section-header'
import { StandingsRows } from '@/components/shared/standings-rows'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useQueryParts } from '@/hooks/use-query-parts'
import { inTableOrder } from '@/lib/table-order'
import { cn } from '@/lib/utils'

type Lifecycle = Doc<'tournaments'>['lifecycle']
type PublicMatches = NonNullable<
  FunctionReturnType<typeof api.tournaments.publicResults.getPublicMatches>
>
type PublicRound = PublicMatches['phases'][number]['rounds'][number] & {
  phaseName: string
  phaseCount: number
}

// Public Results (CONTEXT.md) on the event page: the released rounds'
// matches and the latest standings, each for its own audience.
// Both read reactive queries, so a result the organizer enters or a round
// they complete shows here without a reload. Once the event has ended the
// results are final, so each is read once and its subscription ends
// (useSettledQuery). A player renamed later shows the next time it opens. The
// page's own event query stays live and takes this section away if the viewer
// loses access. The queries take the page's public code and invite code and
// apply the page's own access rule server-side; nothing here decides who may
// see what.
export function TournamentPublicResults({
  publicCode,
  inviteCode,
  lifecycle,
  publication,
}: {
  publication: PlayerTournamentEvent['publication']
  publicCode: string
  inviteCode?: string
  lifecycle: Lifecycle
}) {
  // undefined follows the latest released round as new ones come out; a
  // round the viewer picked stays picked. Lifted above the tabs so moving
  // between them keeps the choice.
  const [roundId, setRoundId] = useState<Id<'tournamentRounds'> | undefined>()

  const { pairings, standings } = publication
  if (!pairings && !standings) {
    return (
      <TableEmptyState
        icon={Swords}
        title="Pairings and standings"
        description="Only registered players can see pairings, match results and standings."
        className="min-h-40"
      />
    )
  }
  const restriction = !pairings
    ? 'Only registered players can see pairings and match results.'
    : !standings
      ? 'Only registered players can see standings.'
      : null
  if (lifecycle === 'setup' || lifecycle === 'upcoming') {
    return (
      <TableEmptyState
        icon={Swords}
        title="Pairings and standings"
        description={
          restriction ?? 'Pairings and standings appear here when released.'
        }
        className="min-h-40"
      />
    )
  }

  const matchesView = (
    <PublicMatchesView
      publicCode={publicCode}
      inviteCode={inviteCode}
      roundId={roundId}
      onSelectRound={setRoundId}
      cancelled={lifecycle === 'cancelled'}
      ended={isEnded(lifecycle)}
    />
  )
  const standingsView = (
    <PublicStandingsView
      publicCode={publicCode}
      // Players share this query when anyone may read the standings. An
      // invite code grants nothing then and would split its cache.
      inviteCode={publication.standingsOpen ? undefined : inviteCode}
      final={lifecycle === 'completed'}
      cancelled={lifecycle === 'cancelled'}
    />
  )
  return (
    <section aria-label="Pairings and standings">
      {restriction ? (
        <>
          <p className="mb-3 text-sm text-muted-foreground">{restriction}</p>
          {pairings ? matchesView : standingsView}
        </>
      ) : (
        <Tabs
          defaultValue={lifecycle === 'in_progress' ? 'matches' : 'standings'}
        >
          <TabsList className="w-fit">
            <TabsTrigger value="matches">Matches</TabsTrigger>
            <TabsTrigger value="standings">Standings</TabsTrigger>
          </TabsList>
          <TabsContent value="matches">{matchesView}</TabsContent>
          <TabsContent value="standings">{standingsView}</TabsContent>
        </Tabs>
      )}
    </section>
  )
}

function PublicStandingsView({
  publicCode,
  inviteCode,
  final,
  cancelled,
}: {
  publicCode: string
  inviteCode?: string
  final: boolean
  cancelled: boolean
}) {
  const result = useSettledQuery(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode, inviteCode },
    final || cancelled,
    (answer) =>
      answer !== null &&
      standingsAreFinal(
        cancelled ? 'cancelled' : 'completed',
        answer.standings,
      ),
  )

  if (result === undefined) {
    return <Skeleton className="h-56" />
  }
  // The server independently rechecks both event and standings access.
  if (result === null) {
    return null
  }
  const { standings } = result
  if (standings === null) {
    return (
      <TableEmptyState
        icon={ListOrdered}
        title={cancelled ? 'No standings' : 'No standings yet'}
        description={
          // A cancelled event will never post any, so it must not promise them.
          cancelled
            ? 'No standings were released before cancellation.'
            : 'Standings appear when released.'
        }
        className="min-h-48"
      />
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <SectionHeader
        title={
          final && standings.final !== false ? 'Final standings' : 'Standings'
        }
        description={`After ${standings.roundName}`}
      />
      <StandingsRows rows={standings.rows} />
    </div>
  )
}

// A large round loads in slices, so a reported result re-sends one of them to
// each visitor and not every match. The first slice names the round, and the
// others follow it there. Once the event has ended, the whole round is kept and
// its subscriptions end, as useSettledQuery does for a single query.
function usePublicMatches(
  args: FunctionArgs<typeof api.tournaments.publicResults.getPublicMatches>,
  ended: boolean,
) {
  const query = api.tournaments.publicResults.getPublicMatches
  const [hit, keep] = useKeptResult<PublicMatches>(
    ended ? JSON.stringify(args) : null,
  )
  const first = useQuery(query, hit ? 'skip' : { ...args, slice: 0 })
  const round = first?.round
  const rest = useQueryParts(
    query,
    Array.from({ length: (round?.slices ?? 1) - 1 }, (_, index) => ({
      ...args,
      roundId: round?.roundId,
      slice: index + 1,
    })),
    JSON.stringify([args.publicCode, args.inviteCode, round?.roundId]),
  )
  const live = useMemo(() => {
    if (!first?.round) return first
    // A slice of a round that was just withdrawn answers for another one.
    const current = first.round.roundId
    if (!rest || rest.some((part) => part?.round?.roundId !== current))
      return undefined
    if (rest.length === 0) return first
    return {
      ...first,
      matches: inTableOrder(
        [first, ...rest].flatMap((part) => part?.matches ?? []),
        (match) => match,
      ),
    }
  }, [first, rest])
  if (hit) return { live: hit.result, phases: hit.result.phases }
  // Null can be a refusal, so it is never kept.
  if (live) keep(live)
  return { live, phases: first?.phases }
}

function PublicMatchesView({
  publicCode,
  inviteCode,
  roundId,
  onSelectRound,
  cancelled,
  ended,
}: {
  publicCode: string
  inviteCode?: string
  roundId: Id<'tournamentRounds'> | undefined
  onSelectRound: (roundId: Id<'tournamentRounds'> | undefined) => void
  cancelled: boolean
  ended: boolean
}) {
  const { live, phases } = usePublicMatches(
    { publicCode, inviteCode, roundId },
    ended,
  )
  // Convex answers undefined while a changed round argument loads; holding
  // the previous round's matches keeps the list (and the viewer's place on
  // the page) steady through the switch. The event page remounts this view
  // per public code, so one event's matches never stand in for another's.
  // A round the organizer has withdrawn is never held: the new round index
  // can arrive before the rest of the round that replaces it.
  const held = useRef<PublicMatches | null | undefined>(undefined)
  const heldRound = held.current?.round?.roundId
  const withdrawn =
    phases !== undefined &&
    !phases.some(({ rounds }) =>
      rounds.some((round) => round.roundId === heldRound),
    )
  if (live !== undefined || withdrawn) {
    held.current = live
  }
  const result = live ?? held.current
  const [filter, setFilter] = useState('')
  // The typed letter shows first and the list catches up with it.
  const search = useDeferredValue(filter)

  if (result === undefined) {
    return <Skeleton className="h-56" />
  }
  if (result === null) {
    return null
  }
  if (result.round === null) {
    return (
      <TableEmptyState
        icon={Swords}
        title={cancelled ? 'No pairings' : 'No pairings yet'}
        description={
          cancelled
            ? 'The event was cancelled before any pairings were released.'
            : 'Pairings appear here as soon as the organizer releases them.'
        }
        className="min-h-48"
      />
    )
  }

  const current = result.round
  const rounds: Array<PublicRound> = result.phases.flatMap((phase) =>
    phase.rounds.map((round) => ({
      ...round,
      phaseName: phase.phaseName,
      phaseCount: result.phases.length,
    })),
  )
  const selectedIndex = rounds.findIndex(
    (round) => round.roundId === current.roundId,
  )
  const previous = selectedIndex > 0 ? rounds[selectedIndex - 1] : undefined
  const next =
    selectedIndex >= 0 && selectedIndex < rounds.length - 1
      ? rounds[selectedIndex + 1]
      : undefined
  // Stepping onto the newest round goes back to following the latest one.
  const select = (round: PublicRound) =>
    onSelectRound(
      round.roundId === rounds.at(-1)?.roundId ? undefined : round.roundId,
    )
  const selected = rounds.at(selectedIndex)

  return (
    <div
      className={cn(
        'flex flex-col gap-3 transition-opacity',
        live === undefined && 'opacity-60',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Previous round"
          disabled={!previous}
          onClick={() => previous && select(previous)}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        {/* Polite, so stepping between rounds is announced to a screen reader. */}
        <div className="min-w-0" aria-live="polite">
          <h2 className="text-sm font-medium">
            {current.roundName}
            {selected && selected.phaseCount > 1 ? (
              <span className="font-normal text-muted-foreground">
                {' '}
                · {selected.phaseName}
              </span>
            ) : null}
          </h2>
          <p className="text-xs/relaxed text-muted-foreground">
            {selectedIndex + 1} of {rounds.length}{' '}
            {rounds.length === 1 ? 'round' : 'rounds'}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Next round"
          disabled={!next}
          onClick={() => next && select(next)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        <RoundStatusBadge status={current.roundStatus} cancelled={cancelled} />
        <Input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Find a player"
          aria-label="Find a player"
          className="ml-auto h-8 w-full sm:w-48"
        />
      </div>
      <MatchList
        matches={result.matches}
        search={search}
        cancelled={cancelled}
      />
    </div>
  )
}

const MatchList = memo(function MatchList({
  matches,
  search,
  cancelled,
}: {
  matches: PublicMatches['matches']
  search: string
  cancelled: boolean
}) {
  // Tailwind's `sm`, where the result moves up beside the names.
  const oneLine = useMediaQuery('(min-width: 40rem)')
  const needle = search.trim().toLowerCase()
  const shown = useMemo(
    () =>
      needle
        ? matches.filter((match) =>
            match.players.some((player) =>
              displayPlayerName(player.name).toLowerCase().includes(needle),
            ),
          )
        : matches,
    [matches, needle],
  )
  if (shown.length === 0)
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {/* A round can be released with nobody left to pair. */}
        {matches.length === 0
          ? 'No matches in this round.'
          : 'No players match your search.'}
      </p>
    )
  return (
    <LongList
      items={shown}
      getKey={(match) => match.matchId}
      rowHeight={oneLine ? 45 : 69}
      className="rounded-md border"
      betweenClassName="border-t"
      // Names first, whole: on a phone the result drops under them rather
      // than truncating them, since a name is what a visitor scans for.
      rowClassName="flex items-start gap-3 px-3 py-2.5 text-sm sm:items-center"
    >
      {(match) => <MatchRow match={match} cancelled={cancelled} />}
    </LongList>
  )
})

function RoundStatusBadge({
  status,
  cancelled,
}: {
  status: PublicMatches['phases'][number]['rounds'][number]['roundStatus']
  cancelled: boolean
}) {
  if (status === 'completed') {
    return <Badge variant="secondary">Finished</Badge>
  }
  if (cancelled || status === 'cancelled') {
    return <Badge variant="outline">Not finished</Badge>
  }
  return <Badge>In progress</Badge>
}

function MatchRow({
  match,
  cancelled,
}: {
  match: ScoreSlip
  cancelled: boolean
}) {
  return (
    <>
      <span className="w-8 shrink-0 text-right">
        <ScoreSlipTable row={match} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span className="min-w-0 break-words">
          <ScoreSlipPlayers row={match} layout="inline" />
        </span>
        <ScoreSlipResult
          row={match}
          // It names the winner, and a skipped group clips what overflows it.
          className="shrink-0 wrap-anywhere sm:max-w-1/2"
          pendingLabel={cancelled ? 'No result recorded' : 'Awaiting'}
        />
      </div>
    </>
  )
}
