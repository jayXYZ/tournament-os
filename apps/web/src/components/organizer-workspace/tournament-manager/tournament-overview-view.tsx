import { formatVenue } from '@paper-pairings/shared'
import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ExternalLink, QrCodeIcon } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { DEFAULT_BUILD_DURATION_MS } from '@paper-pairings/shared/draft'
import {
  DEFAULT_ROUND_DURATION_MS,
  formatTimer,
} from '@paper-pairings/shared/timer-utils'
import { DEFAULT_BEST_OF } from '@paper-pairings/shared/match-structure'
import { useOrganization } from '../organization-context'
import { RegistrationControls } from './registration-controls'
import { CopyTournamentDialog } from './copy-tournament-dialog'
import { AttendanceOverview } from './attendance'
import { AwaitingPlayerDetailsCard } from './awaiting-player-details-card'
import { describeCurrentRound, describeNextStep } from './next-step'
import { TableClock } from './pairings/table-details'
import { OverviewLedger } from './overview-ledger'
import { RecentActivityCard } from './overview-activity'
import { JoinQrDialog, JoinQrTrigger } from './join-qr-dialog'
import { fieldIsSet, inProgressRound, liveDraft } from './pairings-board'
import { phaseLabel } from './phase-label'
import { useManagedTournament } from './tournament-manager-context'
import { TournamentBroadcast } from './tournament-broadcast'
import { TournamentProgressBar } from './tournament-progress-bar'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'
import type { OverviewBody } from './next-step'
import { SectionHeader } from '@/components/shared/section-header'
import {
  TournamentLifecycleBadge,
  TournamentVisibilityBadge,
  formatTournamentDateLong,
} from '@/components/tournaments'
import { Button } from '@/components/ui/button'
import {
  DataList,
  DataListItem,
  DataListLabel,
  DataListValue,
} from '@/components/ui/data-list'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCents } from '@/lib/money'

// The organizer's answer to "where are we?": the event's name, the live
// status band with the one next action, the timeline, then what needs doing
// in the current round. The public event page is one link away; it no
// longer occupies the working area.
export function TournamentOverviewView({
  tournamentId,
  publicCode,
}: {
  tournamentId: Id<'tournaments'>
  publicCode: string
}) {
  const { tournament } = useManagedTournament()
  const registrationOnly = tournament.format === 'registration only'
  const board = useQuery(
    api.tournaments.rounds.getPairingsBoard,
    registrationOnly
      ? 'skip'
      : {
          tournamentId,
        },
  )

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
            {tournament.name}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <TournamentLifecycleBadge
              lifecycle={tournament.lifecycle}
              draftStarted={tournament.draftStarted}
            />
            <span className="capitalize">{tournament.format}</span>
            {board ? <span>{describeShape(board)}</span> : null}
            {board ? <span>{describeField(board)}</span> : null}
            <TournamentVisibilityBadge visibility={tournament.visibility} />
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <TournamentBroadcast />
          <CopyTournamentDialog
            key={tournamentId}
            tournamentId={tournamentId}
          />
          {(!registrationOnly || tournament.lifecycle === 'registration') && (
            <JoinQrDialog tournament={tournament}>
              <JoinQrTrigger asChild>
                <Button type="button" variant="outline">
                  <QrCodeIcon data-icon="inline-start" />
                  QR code
                </Button>
              </JoinQrTrigger>
            </JoinQrDialog>
          )}
          <Button asChild type="button" variant="outline">
            <Link
              to="/tournaments/$tournamentId"
              params={{ tournamentId: publicCode }}
              target="_blank"
              rel="noreferrer"
            >
              View public page
              <ExternalLink data-icon="inline-end" />
            </Link>
          </Button>
        </div>
      </header>

      {registrationOnly ? (
        <>
          <RegistrationControls key={tournamentId} tournament={tournament} />
          <RecentActivityCard
            tournamentId={tournamentId}
            publicCode={publicCode}
          />
        </>
      ) : (
        <>
          <TournamentProgressBar
            tournamentId={tournamentId}
            publicCode={publicCode}
            density="expanded"
          />

          {board ? (
            <OverviewBody board={board} publicCode={publicCode} />
          ) : (
            <div className="grid gap-4 lg:grid-cols-[1.55fr_1fr]">
              <Skeleton className="h-64" />
              <Skeleton className="h-64" />
            </div>
          )}
        </>
      )}
      <EventDetails board={board} />
    </section>
  )
}

function OverviewBody({
  board,
  publicCode,
}: {
  board: PairingsBoard
  publicCode: string
}) {
  const description = describeNextStep(board)
  const round = inProgressRound(board)
  const phaseBoard = round
    ? board.phases.find(
        (candidate) => candidate.phase._id === round.tournamentPhaseId,
      )
    : undefined
  const bestOf = phaseBoard?.phase.bestOf ?? DEFAULT_BEST_OF
  // The phase-type draw rule (model/phases.ts requireValidMatchResult):
  // brackets never end in a draw, so result entry refuses one up front.
  const allowDraws = phaseBoard?.phase.phaseType !== 'single_elimination'
  const tournamentId = board.tournament._id

  const liveRound =
    round &&
    (description.body === 'live' || description.body === 'unpublished-pairings')
      ? round
      : null

  const activity = (
    <div className="flex flex-col gap-8">
      <AttendanceOverview tournamentId={tournamentId} publicCode={publicCode} />
      <RecentActivityCard tournamentId={tournamentId} publicCode={publicCode} />
    </div>
  )
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[1.55fr_1fr]">
      {liveRound ? (
        <TableClock value={board.tournament.roundTimer ?? null}>
          <OverviewLedger
            key={liveRound._id}
            roundId={liveRound._id}
            roundLabel={describeCurrentRound(board)}
            bestOf={bestOf}
            allowDraws={allowDraws}
            publicCode={publicCode}
          >
            {activity}
          </OverviewLedger>
        </TableClock>
      ) : (
        <>
          <div className="flex flex-col gap-8">
            <StateCard
              body={description.body}
              board={board}
              publicCode={publicCode}
            />
            <AwaitingPlayerDetailsCard
              entrants={board.playersAwaitingDetails}
              publicCode={publicCode}
            />
          </div>
          {activity}
        </>
      )}
    </div>
  )
}

// What the body says when there is no round to list, in the same voice as
// the band: the actual condition and the place to act on it.
function StateCard({
  body,
  board,
  publicCode,
}: {
  body: OverviewBody
  board: PairingsBoard
  publicCode: string
}) {
  const { field, tournament } = board
  const params = { tournamentId: publicCode }
  let title: string
  let text: string
  let action: ReactNode = null

  switch (body) {
    case 'setup':
      title = 'Not published yet'
      text =
        'Only your team can see this event. Check the phases, dates and entry fee before publishing to open registration.'
      action = (
        <Button asChild type="button" variant="outline">
          <Link to="/admin/tournaments/$tournamentId/settings" params={params}>
            Event settings
          </Link>
        </Button>
      )
      break
    case 'registration':
      title = `${field.confirmed} of ${tournament.playerCapacity} registered`
      text =
        field.confirmed < 2
          ? 'At least two players are needed to pair round 1.'
          : board.playersAwaitingDetails.length > 0
            ? 'Every entrant needs a name before round 1 can be paired; the entries still awaiting player details are listed below.'
            : 'Approvals, waitlist, and decklists live in Registrations. Generate pairings when the field is set.'
      action = (
        <Button asChild type="button" variant="outline">
          <Link
            to="/admin/tournaments/$tournamentId/registrations"
            params={params}
          >
            Registrations
          </Link>
        </Button>
      )
      break
    case 'draft': {
      const stage = liveDraft(board)?.draftStatus
      title =
        stage === 'drafting'
          ? 'Players are drafting'
          : stage === 'building'
            ? 'Players are building decks'
            : 'The draft is over'
      text =
        stage === 'drafting'
          ? 'Each player can see their pod, their seat and a diagram of their table. Start deck building when every pod is done.'
          : stage === 'building'
            ? 'Pair the first round when time is up, or sooner if every deck is ready.'
            : 'Pair the first round when everyone is ready.'
      action = (
        <Button asChild type="button" variant="outline">
          <Link
            to="/admin/tournaments/$tournamentId/pairings"
            params={params}
            search={{ meeting: true }}
          >
            Draft seats
          </Link>
        </Button>
      )
      break
    }
    case 'between-rounds':
      title = `${describeCurrentRound(board)} complete`
      // A later phase with its own player meeting is seated before it is
      // paired, so the card names that step rather than the next round.
      text = [
        tournament.reviewStandings
          ? 'Review and release standings separately. You can continue play while standings are held.'
          : 'Standings are posted.',
        board.nextStep.kind === 'startPlayerMeeting'
          ? 'Start the player meeting to seat the next phase. The seats fix who made the cut and set the field for the first round.'
          : board.nextStep.kind === 'startDraft'
            ? 'Seat the draft for the next phase. The seats fix who made the cut and who can play each other.'
            : 'Generate the next round when the room is ready. New pairings reflect any drops made now.',
      ].join(' ')
      action = (
        <Button asChild type="button" variant="outline">
          <Link to="/admin/tournaments/$tournamentId/standings" params={params}>
            Standings
          </Link>
        </Button>
      )
      break
    case 'final-round-complete':
      title = `${describeCurrentRound(board)} complete`
      text = tournament.reviewStandings
        ? 'Complete the tournament, then review and release final standings.'
        : 'Standings are posted and no rounds remain. Complete the tournament to post final standings and close the event.'
      action = (
        <Button asChild type="button" variant="outline">
          <Link to="/admin/tournaments/$tournamentId/standings" params={params}>
            Standings
          </Link>
        </Button>
      )
      break
    case 'finished':
      title = 'Tournament complete'
      text = tournament.reviewStandings
        ? 'The event is closed. Check final publication in Standings.'
        : 'Final standings are posted and the event is closed.'
      action = (
        <Button asChild type="button" variant="outline">
          <Link to="/admin/tournaments/$tournamentId/standings" params={params}>
            Final standings
          </Link>
        </Button>
      )
      break
    case 'cancelled':
      title = 'Tournament cancelled'
      text = 'Refunds and payment outcomes are recorded in Activity.'
      break
    case 'live':
    case 'unpublished-pairings':
      // Handled by the ledger; kept exhaustive for the switch.
      title = describeCurrentRound(board)
      text = ''
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title={title} description={text} />
      {action ? <div>{action}</div> : null}
    </section>
  )
}

// "Swiss, 5 rounds, then Top 8"
function describeShape(board: PairingsBoard) {
  return board.phases
    .map((phaseBoard, index) => {
      const label = phaseLabel(
        phaseBoard.phase,
        index > 0 ? board.phases[index - 1].phase : undefined,
      )
      const planned = phaseBoard.timeline.plannedRoundCount
      return planned === null
        ? label
        : `${label}, ${planned} ${planned === 1 ? 'round' : 'rounds'}`
    })
    .join(', then ')
}

// Who is playing, not who registered: "31 playing, 1 dropped" during the
// event; registration against capacity before it.
function describeField(board: PairingsBoard) {
  const { field, tournament } = board
  if (!fieldIsSet(tournament)) {
    return `${field.confirmed} of ${tournament.playerCapacity} registered`
  }
  const departures = field.dropped + field.eliminated + field.disqualified
  return departures === 0
    ? `${field.active} playing`
    : `${field.active} playing, ${departures} out`
}

// Scheduled date, host, capacity, and fee: true and secondary during play,
// stated once each.
function EventDetails({ board }: { board: PairingsBoard | undefined }) {
  const { tournament } = useManagedTournament()
  const { organizations } = useOrganization()
  const organizationName = organizations?.find(
    (row) => row.organization._id === tournament.organizationId,
  )?.organization.name
  const firstPhase = board?.phases.at(0)?.phase

  return (
    <DataList
      orientation="vertical"
      className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5 wrap-anywhere sm:grid-cols-3 lg:grid-cols-4 [&>div:first-child]:col-span-2"
    >
      <Detail label="Starts">
        {formatTournamentDateLong(tournament.startDate, tournament.timeZone)}
      </Detail>
      {tournament.venue && (
        <Detail label="Venue">{formatVenue(tournament.venue)}</Detail>
      )}
      <Detail label="Registered">
        {tournament.confirmedRegistrationCount} of {tournament.playerCapacity}
      </Detail>
      {organizationName ? (
        <Detail label="Hosted by">{organizationName}</Detail>
      ) : null}
      <Detail label="Entry">
        {tournament.entryFeeCents
          ? formatCents(tournament.entryFeeCents)
          : 'Free'}
      </Detail>
      {firstPhase ? (
        <Detail label="Matches">Best of {firstPhase.bestOf}</Detail>
      ) : null}
      {tournament.format !== 'registration only' && (
        <Detail label="Round length">
          {formatTimer(tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS)}
        </Detail>
      )}
      {tournament.format === 'draft' && (
        <Detail label="Deck building">
          {formatTimer(tournament.buildDurationMs ?? DEFAULT_BUILD_DURATION_MS)}
        </Detail>
      )}
      {tournament.isTestEvent ? <Detail label="Test event">Yes</Detail> : null}
    </DataList>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DataListItem>
      <DataListLabel>{label}</DataListLabel>
      <DataListValue>{children}</DataListValue>
    </DataListItem>
  )
}
