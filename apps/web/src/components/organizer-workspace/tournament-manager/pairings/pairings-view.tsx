import { useQuery } from 'convex/react'
import { Swords } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { DEFAULT_BEST_OF } from '@paper-pairings/shared/match-structure'
import { RoundPrintDialog } from '../printing/round-print-dialog'
import { RoundPicker } from '../round-picker'
import { DraftSeatingCard } from '../draft-seating-card'
import { PlayerMeetingCard } from '../player-meeting-card'
import { PairingsSettingsMenu } from './pairings-settings-menu'
import { ReminderOffset, TableClock } from './table-details'
import { PairingsTable } from './pairings-table'
import { UnpairedPlayersPanel } from './unpaired-players-panel'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RoundSelection } from '@/components/tournaments'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import {
  isTournamentEnded,
  useTournamentRoundNavigation,
} from '@/components/tournaments'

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
  const ended =
    board !== undefined && isTournamentEnded(board.tournament.lifecycle)
  const navigation = useTournamentRoundNavigation(
    phases,
    'all',
    roundSelection,
    ended,
  )

  const activePhase = navigation.activePhase?.phase
  const selectedRound = navigation.selectedRound

  // Results are entered only into an active round of an event in play, the
  // gate recordMatchResult enforces: a cancelled event leaves its current
  // round in progress, but its record is frozen.
  const canEnterResults =
    board?.tournament.lifecycle === 'in_progress' &&
    selectedRound?.roundStatus === 'in_progress'
  // Manual pairing edits (break / re-pair / bye) exist only while the
  // selected round's pairings are organizer-only, and never in a bracket —
  // the same gate the backend enforces (model/manualPairing.ts).
  const canEditPairings =
    canEnterResults &&
    selectedRound.pairingsPublishedAt === undefined &&
    activePhase?.phaseType === 'swiss'
  // Time extensions and empty table flags both require published pairings.
  const isPublishedLiveRound =
    canEnterResults && selectedRound.pairingsPublishedAt !== undefined
  // The phase-type draw rule (model/phases.ts requireValidMatchResult):
  // brackets never end in a draw, so result entry refuses one up front.
  const allowDraws = activePhase?.phaseType !== 'single_elimination'

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {board && (
          <RoundPicker
            board={board}
            navigation={navigation}
            onSelect={onRoundSelectionChange}
          />
        )}
        {!navigation.openingSelected && (
          <div className="flex items-center gap-2">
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
        )}
      </div>
      {navigation.openingSelected === 'draft' &&
      activePhase?.draftStatus !== undefined ? (
        <DraftSeatingCard
          key={activePhase._id}
          phase={activePhase}
          ended={ended}
          undoesStart={activePhase.phaseOrder === 1}
          onDemand={
            activePhase.phaseOrder === 1 && !!board?.tournament.onDemand
          }
          revision={board?.tournament.progressionRevision ?? 0}
        />
      ) : null}
      {navigation.openingSelected === 'meeting' &&
      activePhase?.playerMeetingStatus !== undefined ? (
        <PlayerMeetingCard
          phaseId={activePhase._id}
          meetingStatus={activePhase.playerMeetingStatus}
        />
      ) : null}

      {!navigation.openingSelected ? (
        <div className="flex flex-col gap-4">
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
              <ReminderOffset value={board.tournament.reminderMinutes}>
                <TableClock
                  value={
                    isPublishedLiveRound
                      ? (board.tournament.roundTimer ?? null)
                      : undefined
                  }
                >
                  <PairingsTable
                    tournamentId={board.tournament._id}
                    roundId={selectedRound._id}
                    matchSlices={selectedRound.matchSlices}
                    bestOf={activePhase?.bestOf ?? DEFAULT_BEST_OF}
                    allowDraws={allowDraws}
                    heldRevision={
                      canEnterResults && !isPublishedLiveRound
                        ? (selectedRound.pairingRevision ?? 0)
                        : undefined
                    }
                    canEditPairings={canEditPairings}
                    canEnterResults={canEnterResults}
                    isPublishedLiveRound={isPublishedLiveRound}
                  />
                </TableClock>
              </ReminderOffset>
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}
