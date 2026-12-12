import { useQuery } from 'convex/react'
import { Swords } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { DEFAULT_BEST_OF } from '@paper-pairings/shared/match-structure'
import { RoundPrintDialog } from '../printing/round-print-dialog'
import { PlayerMeetingCard } from '../player-meeting-card'
import { PairingsSettingsMenu } from './pairings-settings-menu'
import { PairingsTable } from './pairings-table'
import { UnpairedPlayersPanel } from './unpaired-players-panel'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RoundSelection } from '@/components/tournaments'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { useTournamentRoundNavigation } from '@/components/tournaments'

export function PairingsView({
  tournamentId,
  roundSelection,
  onRoundSelectionChange,
}: {
  tournamentId: Id<'tournaments'>
  roundSelection: RoundSelection
  onRoundSelectionChange: (selection: RoundSelection) => void
}) {
  const board = useQuery(api.tournaments.rounds.getPairingsBoard, {
    tournamentId,
  })

  const phases = board?.phases ?? []
  const navigation = useTournamentRoundNavigation(phases, 'all', roundSelection)

  const activePhase = navigation.activePhase?.phase
  const selectedRound = navigation.selectedRound

  // Manual pairing edits (break / re-pair / bye) exist only while the
  // selected round's pairings are organizer-only, and never in a bracket —
  // the same gate the backend enforces (model/manualPairing.ts).
  const canEditPairings =
    selectedRound?.roundStatus === 'in_progress' &&
    selectedRound.pairingsPublishedAt === undefined &&
    activePhase?.phaseType === 'swiss'
  // Results are entered only into an active round of an event in play, the
  // gate recordMatchResult enforces: a cancelled event leaves its current
  // round in progress, but its record is frozen.
  const canEnterResults =
    board?.tournament.lifecycle === 'in_progress' &&
    selectedRound?.roundStatus === 'in_progress'
  // Match time extensions ride the round timer, which runs only for the
  // live round of a live event once its pairings are public
  // (model/timer.ts). A cancelled event's round still reads in_progress.
  const canExtendTime =
    board?.tournament.lifecycle === 'in_progress' &&
    selectedRound?.roundStatus === 'in_progress' &&
    selectedRound.pairingsPublishedAt !== undefined
  // The phase-type draw rule (model/phases.ts requireValidMatchResult):
  // brackets never end in a draw, so result entry refuses one up front.
  const allowDraws = activePhase?.phaseType !== 'single_elimination'

  return (
    <section className="flex flex-col gap-4">
      {navigation.isPlayerMeetingSelected &&
      activePhase?.playerMeetingStatus !== undefined ? (
        <PlayerMeetingCard
          phaseId={activePhase._id}
          meetingStatus={activePhase.playerMeetingStatus}
        />
      ) : null}

      {!navigation.isPlayerMeetingSelected ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-end gap-2">
            <RoundPrintDialog
              tournamentId={tournamentId}
              kind="pairings"
              roundId={selectedRound?._id}
            />
            <PairingsSettingsMenu
              board={board}
              roundId={navigation.selectedRound?._id ?? null}
              onRewound={() => onRoundSelectionChange({})}
            />
          </div>
          {board === undefined ? (
            <TableLoadingSkeleton />
          ) : navigation.availableRounds.length === 0 || !selectedRound ? (
            <TableEmptyState
              icon={Swords}
              title="No pairings yet"
              description="Generate pairings to create the first round and assign players to tables."
            />
          ) : (
            <>
              {canEditPairings ? (
                <UnpairedPlayersPanel roundId={selectedRound._id} />
              ) : null}
              <PairingsTable
                roundId={selectedRound._id}
                bestOf={activePhase?.bestOf ?? DEFAULT_BEST_OF}
                allowDraws={allowDraws}
                canEditPairings={canEditPairings}
                canEnterResults={canEnterResults}
                canExtendTime={canExtendTime}
              />
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}
