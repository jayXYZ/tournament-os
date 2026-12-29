import { Check, ChevronDown } from 'lucide-react'
import { phaseLabel } from './phase-label'
import { phaseOpening, phaseSlots } from './progression-timeline'
import type { PairingsBoard } from './pairings-board'
import type {
  RoundSelection,
  useTournamentRoundNavigation,
} from '@/components/tournaments'
import { StatusDot } from '@/components/shared/status-dot'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// Read the same resolved selection as the table, including after a rewind
// or a switch from live pairings to the latest completed standings.
export function RoundPicker({
  board,
  navigation,
  onSelect,
}: {
  board: PairingsBoard
  navigation: ReturnType<typeof useTournamentRoundNavigation>
  onSelect: (selection: RoundSelection) => void
}) {
  const { mode, selectedRound, activePhase, openingSelected } = navigation
  const multiplePhases = board.phases.length > 1
  const openingLabel = (name: string, order: number) =>
    multiplePhases ? `${name} · Phase ${order}` : name
  const label =
    openingSelected && activePhase
      ? openingLabel(
          openingSelected === 'draft' ? 'Draft' : 'Player meeting',
          activePhase.phase.phaseOrder,
        )
      : (selectedRound?.roundName ?? 'Round schedule')
  const live =
    selectedRound?.roundStatus === 'in_progress' &&
    board.tournament.lifecycle === 'in_progress'
  return (
    <div className="mr-auto flex min-w-0 max-w-full items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="min-w-0 shrink"
            aria-label={`Select round, ${label}`}
          >
            <span className="truncate">{label}</span>
            <ChevronDown data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64 max-w-[90vw]">
          {board.phases.map((phaseBoard, index) => {
            const { phase } = phaseBoard
            const order = phase.phaseOrder
            const name = phaseLabel(phase, board.phases[index - 1]?.phase)
            const heading = multiplePhases ? `Phase ${order} · ${name}` : name
            const opening = mode === 'all' ? phaseOpening(board, phase) : null
            const seatingSelected =
              openingSelected !== null && activePhase?.phase._id === phase._id
            return (
              <DropdownMenuGroup key={phase._id} aria-label={heading}>
                <DropdownMenuLabel className="wrap-anywhere text-gray-a11">
                  {heading}
                </DropdownMenuLabel>
                {opening && (
                  <DropdownMenuItem
                    disabled={opening.state === 'pending'}
                    aria-current={seatingSelected || undefined}
                    onSelect={() => onSelect({ phase: order, meeting: true })}
                  >
                    {openingLabel(opening.name, order)}
                    {seatingSelected && <Check className="ml-auto" />}
                  </DropdownMenuItem>
                )}
                {phaseSlots(phaseBoard).map((slot, i) => {
                  if (slot.kind !== 'round') {
                    // Until an earlier dynamic phase resolves, none of this
                    // phase's future rounds have numbers. Explain that once.
                    if (
                      slot.kind === 'planned' &&
                      slot.roundNumber === null &&
                      i > phaseBoard.rounds.length
                    )
                      return null
                    return (
                      <DropdownMenuItem key={i} disabled>
                        {slot.kind === 'planned' && slot.roundNumber !== null
                          ? `Round ${slot.roundNumber}`
                          : 'Rounds to be determined'}
                      </DropdownMenuItem>
                    )
                  }
                  const { round } = slot
                  const selected = selectedRound?._id === round._id
                  const current = round.roundStatus === 'in_progress'
                  return (
                    <DropdownMenuItem
                      key={round._id}
                      aria-current={selected || undefined}
                      disabled={
                        round.roundStatus !== 'completed' &&
                        !(mode === 'all' && current)
                      }
                      onSelect={() =>
                        onSelect({ phase: order, round: round.roundNumber })
                      }
                    >
                      <span className="truncate">{round.roundName}</span>
                      {current &&
                        board.tournament.lifecycle === 'in_progress' && (
                          <span className="text-xs text-muted-foreground">
                            Current
                          </span>
                        )}
                      {selected && <Check className="ml-auto" />}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuGroup>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {live ? (
        selectedRound.pairingsPublishedAt === undefined ? (
          <StatusDot tone="warning">Unpublished</StatusDot>
        ) : (
          <StatusDot tone="live">Live</StatusDot>
        )
      ) : selectedRound?.roundStatus === 'completed' && mode === 'all' ? (
        <StatusDot tone="muted">Completed</StatusDot>
      ) : null}
    </div>
  )
}
