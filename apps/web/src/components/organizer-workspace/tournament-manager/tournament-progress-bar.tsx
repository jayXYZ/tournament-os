import { useRef } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import {
  Globe,
  Layers,
  ListOrdered,
  Send,
  Swords,
  TimerIcon,
  Trophy,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import { awaitsOnDemandStart } from '@paper-pairings/shared/event-start'
import { useFixedTableNotices } from './fixed-table-notices'
import { AwaitingLink } from './attendance'
import { describeNextStep, withinOnDemandHours } from './next-step'
import { advanceAction, describeAdvanceTarget } from './progression-timeline'
import { RoundTimerChip } from './round-timer-chip'
import { PublishTournamentButton } from './settings/publish-tournament-button'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'
import type { AdvanceStep } from './progression-timeline'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { useClientClock } from '@/hooks/use-client-clock'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import './tournament-progress-bar.css'

// The live clock and the tournament's one advance action, which travel with
// the section tabs on every page.
export function TournamentProgressBar({
  tournamentId,
  publicCode,
}: {
  tournamentId: Id<'tournaments'>
  publicCode: string
}) {
  const live = useQuery(api.tournaments.rounds.getPairingsBoard, {
    tournamentId,
  })
  const now = useClientClock({
    enabled: !!live && awaitsOnDemandStart(live.tournament),
  })
  const board = live && withinOnDemandHours(live, now)
  // Registrations has a local count button that also clears search and payment.
  const onRoster = useLocation({
    select: (location) => /\/registrations\/?$/.test(location.pathname),
  })
  const navigate = useNavigate()

  // Keep the bar's shell (and the advance control's slot) visible while the
  // board loads so the layout doesn't jump when it resolves.
  if (!board) {
    return (
      <Skeleton
        aria-busy
        className="ml-auto h-8 w-[25.5rem] max-w-full max-[29rem]:h-13"
      />
    )
  }

  const onAdvanced = () => void navigate({ to: '.', search: {}, replace: true })
  return (
    <div
      role="group"
      aria-label="Tournament progress"
      className="ml-auto flex w-[25.5rem] max-w-full flex-col gap-1"
    >
      {/* Reserve 10rem for the longest clock, 0.5rem for the gap and
            15rem for the action. On phones both slots shrink together. */}
      <div className="flex items-center gap-2">
        <div className="flex w-40 max-w-[45%] shrink-0 sm:justify-end">
          <RoundTimerChip board={board} publicCode={publicCode} />
        </div>
        <AdvanceStepButton board={board} onAdvanced={onAdvanced} />
      </div>
      {board.awaitingCheckIn && !onRoster ? (
        <div className="text-right">
          <AwaitingLink
            publicCode={publicCode}
            awaiting={board.awaitingCheckIn}
          />
        </div>
      ) : null}
    </div>
  )
}

function AdvanceStepButton({
  board,
  onAdvanced,
}: {
  board: PairingsBoard
  onAdvanced: () => void
}) {
  const notices = useFixedTableNotices()
  const advance = useMutation(api.tournaments.rounds.advance)
  const terminalStatus = useRef<HTMLSpanElement>(null)
  const action = advanceAction(board)
  const slot = 'w-60 min-w-0 max-w-full'
  if (action.kind === 'tournamentCancelled') {
    return (
      <span ref={terminalStatus} tabIndex={-1} className={slot}>
        <Badge variant="destructive">Tournament cancelled</Badge>
      </span>
    )
  }
  if (action.kind === 'tournamentCompleted') {
    return (
      <span ref={terminalStatus} tabIndex={-1} className={slot}>
        <Button
          type="button"
          disabled
          className="h-auto min-h-8 w-full whitespace-normal max-[29rem]:min-h-13"
        >
          <Trophy />
          Tournament complete
        </Button>
      </span>
    )
  }

  const { step } = action
  const tournamentId = board.tournament._id

  const icons = {
    publishTournament: Globe,
    startPlayerMeeting: Users,
    startDraft: Users,
    startDeckBuilding: Layers,
    startTournament: Swords,
    publishPairings: Send,
    startTimer: TimerIcon,
    completeRound: ListOrdered,
    generateNextRound: Swords,
    completeTournament: Trophy,
  } satisfies Record<AdvanceStep['kind'], typeof Globe>
  const description = describeNextStep(board)
  const context = describeAdvanceTarget(board, step)
  const StepIcon = icons[step.kind]
  const { resetsRoundSelection } = action

  const className = cn(
    'h-auto min-h-8 w-full whitespace-normal py-1.5 text-balance disabled:text-muted-foreground max-[29rem]:min-h-13 max-[24rem]:px-2',
    !step.ready && step.kind !== 'completeRound' && 'py-0.5 text-xs/3.5',
  )
  const content = (
    <>
      <StepIcon className="max-[24rem]:hidden" />
      {action.label}
    </>
  )

  // Publishing asks when players can register, so it is never a hold.
  if (step.kind === 'publishTournament')
    return (
      <div
        className={cn(slot, step.ready && 'advance-step-attention')}
        data-attention={step.ready || undefined}
      >
        <PublishTournamentButton
          tournament={board.tournament}
          trigger={
            <Button
              type="button"
              variant="brand"
              className={className}
              disabled={!step.ready}
              title={action.title}
            >
              {content}
            </Button>
          }
        />
      </div>
    )

  // Keep a refused draw visible across tabs so staff can resolve conflicts.
  // Rethrow so the button skips its success state on failure.
  async function handleAdvance() {
    try {
      await advance({ tournamentId, expectedTarget: board.advanceTarget })
      notices?.report(null)
      if (resetsRoundSelection) {
        onAdvanced()
      }
    } catch (error) {
      const message = mutationErrorMessage(
        error,
        'Could not advance the tournament.',
      )
      if (
        notices &&
        (step.kind === 'startTournament' || step.kind === 'generateNextRound')
      ) {
        notices.report(message)
      } else toast.error(message)
      throw error
    }
  }

  return (
    <div
      className={cn(slot, step.ready && 'advance-step-attention')}
      data-attention={step.ready || undefined}
      // A disabled button ignores the pointer, so its slot shows why it waits.
      title={step.ready ? undefined : action.title}
    >
      <HoldButton
        fallbackFocusRef={terminalStatus}
        actionLabel={description.reviewLabel ?? description.actionLabel}
        targetLabel={[
          board.tournament.name,
          context,
          board.nextStartingTable !== null &&
          (step.kind === 'startPlayerMeeting' ||
            step.kind === 'startTournament' ||
            step.kind === 'generateNextRound')
            ? `Starting table ${board.nextStartingTable}`
            : null,
          description.hint,
        ]
          .filter(Boolean)
          .join(' · ')}
        holdTarget={board.advanceTarget}
        className={className}
        variant="brand"
        disabled={!step.ready}
        onConfirm={handleAdvance}
        successLabel={action.successLabel}
        title={
          action.title ??
          (step.ready ? 'Click to review or hold to confirm' : undefined)
        }
      >
        {content}
      </HoldButton>
    </div>
  )
}
