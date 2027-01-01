import { useRef } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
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
import { LiveStatusBand } from './live-status-band'
import { phaseLabel } from './phase-label'
import {
  activeRoundProgress,
  activeRoundStepPresentation,
  advanceAction,
  betweenRoundTarget,
  describeAdvanceTarget,
  phaseOpening,
  phaseSlots,
} from './progression-timeline'
import { RoundTimerChip } from './round-timer-chip'
import { PublishTournamentButton } from './settings/publish-tournament-button'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'
import type {
  ActiveRoundProgress,
  ActiveRoundStep,
  AdvanceStep,
  PhaseBoard,
  PhaseOpening,
  ProgressBarDensity,
  RoundSlot,
} from './progression-timeline'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { useClientClock } from '@/hooks/use-client-clock'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn, revealFocused } from '@/lib/utils'

// The overview owns the full timeline. Elsewhere only the clock and
// advance action travel with the section tabs.
export function TournamentProgressBar({
  tournamentId,
  publicCode,
  density = 'compact',
}: {
  tournamentId: Id<'tournaments'>
  publicCode: string
  density?: ProgressBarDensity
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
    if (density === 'expanded') {
      return (
        <div aria-busy className="flex flex-col gap-4">
          <Skeleton className="h-28 rounded-lg" />
          <div className="flex items-center gap-3 px-1">
            {Array.from({ length: 3 }, (_, index) => (
              <Skeleton key={index} className="size-6 rounded-full" />
            ))}
          </div>
        </div>
      )
    }
    return (
      <Skeleton
        aria-busy
        className="ml-auto h-8 w-[25.5rem] max-w-full max-[29rem]:h-13"
      />
    )
  }

  const onAdvanced = () => void navigate({ to: '.', search: {}, replace: true })
  const action = (
    <AdvanceStepButton
      board={board}
      density={density}
      onAdvanced={onAdvanced}
    />
  )
  if (density === 'compact') {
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
          {action}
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

  const activeProgress = activeRoundProgress(board)
  const betweenTarget = betweenRoundTarget(board)
  // Named once, in order, so a phase and the section after it (which cites
  // it as "rounds set after X") agree on what it is called: an unnamed
  // bracket takes its name from the cut before it (phaseLabel).
  const phaseNames = board.phases.map((phaseBoard, phaseIndex) =>
    phaseLabel(
      phaseBoard.phase,
      phaseIndex > 0 ? board.phases[phaseIndex - 1].phase : undefined,
    ),
  )
  const timeline = (
    <div
      onFocus={revealFocused}
      className="-m-1 flex min-w-16 scroll-px-1 items-end gap-6 overflow-x-auto p-1"
    >
      {board.phases.map((phaseBoard, phaseIndex) => (
        <PhaseSection
          key={phaseBoard.phase._id}
          phaseBoard={phaseBoard}
          phaseName={phaseNames[phaseIndex]}
          previousPhaseName={phaseIndex > 0 ? phaseNames[phaseIndex - 1] : null}
          publicCode={publicCode}
          activeProgress={activeProgress}
          opening={phaseOpening(board, phaseBoard.phase)}
          openingIsNext={
            (board.nextStep.kind === 'startPlayerMeeting' ||
              board.nextStep.kind === 'startDraft') &&
            board.nextStep.phaseId === phaseBoard.phase._id
          }
          betweenRoundSlotIndex={
            betweenTarget?.phaseId === phaseBoard.phase._id
              ? betweenTarget.slotIndex
              : null
          }
        />
      ))}
    </div>
  )

  return (
    <TooltipProvider>
      <div className="@container/band flex flex-col gap-4">
        <LiveStatusBand board={board} publicCode={publicCode} action={action} />
        <nav aria-label="Tournament timeline" className="px-1">
          {timeline}
        </nav>
      </div>
    </TooltipProvider>
  )
}

function AdvanceStepButton({
  board,
  density,
  onAdvanced,
}: {
  board: PairingsBoard
  density: ProgressBarDensity
  onAdvanced: () => void
}) {
  const notices = useFixedTableNotices()
  const advance = useMutation(api.tournaments.rounds.advance)
  const terminalStatus = useRef<HTMLSpanElement>(null)
  const action = advanceAction(board, density)
  const slot = cn(
    'min-w-0 max-w-full',
    density === 'compact' ? 'w-60' : 'w-[17rem]',
  )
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
    'h-auto w-full whitespace-normal text-balance',
    density === 'expanded'
      ? 'min-h-10 py-2'
      : 'min-h-8 py-1.5 disabled:text-muted-foreground max-[29rem]:min-h-13 max-[24rem]:px-2',
    density === 'compact' &&
      !step.ready &&
      step.kind !== 'completeRound' &&
      'py-0.5 text-xs/3.5',
  )
  const size = density === 'expanded' ? 'lg' : 'default'
  const content = (
    <>
      <StepIcon
        className={density === 'compact' ? 'max-[24rem]:hidden' : undefined}
      />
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
              size={size}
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
        size={size}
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

function PhaseSection({
  phaseBoard,
  phaseName,
  previousPhaseName,
  publicCode,
  activeProgress,
  opening,
  openingIsNext,
  betweenRoundSlotIndex,
}: {
  phaseBoard: PhaseBoard
  phaseName: string
  previousPhaseName: string | null
  publicCode: string
  activeProgress: ActiveRoundProgress | null
  opening: PhaseOpening | null
  openingIsNext: boolean
  betweenRoundSlotIndex: number | null
}) {
  const { phase } = phaseBoard
  const slots = phaseSlots(phaseBoard)
  if (slots.length === 0 && !opening) {
    return null
  }

  const upcoming = phase.phaseStatus === 'upcoming'

  return (
    <div className="flex shrink-0 flex-col gap-1.5">
      <span
        className={cn(
          'text-xs font-medium',
          upcoming ? 'text-muted-foreground' : 'text-foreground',
        )}
      >
        {phaseName}
      </span>
      <ol className="flex items-center">
        {opening ? (
          <li className="flex items-center">
            <OpeningNode
              phaseOrder={phase.phaseOrder}
              phaseName={phaseName}
              publicCode={publicCode}
              opening={opening}
              isNext={openingIsNext}
            />
          </li>
        ) : null}
        {slots.map((slot, index) => {
          const previous = index > 0 ? slots[index - 1] : undefined
          const isBetweenRoundTarget = index === betweenRoundSlotIndex
          const filled =
            (previous?.kind === 'round' &&
              previous.round.roundStatus === 'completed') ||
            (index === 0 && opening?.state === 'done')
          return (
            <li
              // A timeline position keeps its identity when a planned round
              // becomes real, allowing its connector fill to transition.
              key={`slot-${index}`}
              className="flex items-center"
            >
              {previous || opening ? (
                <span
                  aria-hidden
                  className="h-0.5 w-3 overflow-hidden bg-border sm:w-5"
                >
                  <span
                    className={cn(
                      'block h-full bg-primary transition-[width] duration-(--motion-slow) ease-out motion-reduce:transition-none',
                      isBetweenRoundTarget
                        ? 'w-1/2'
                        : filled
                          ? 'w-full'
                          : 'w-0',
                    )}
                  />
                </span>
              ) : null}
              <RoundNode
                slot={slot}
                phaseOrder={phase.phaseOrder}
                phaseName={phaseName}
                previousPhaseName={previousPhaseName}
                publicCode={publicCode}
                activeStep={
                  slot.kind === 'round' &&
                  activeProgress?.roundId === slot.round._id
                    ? activeProgress.step
                    : null
                }
                isBetweenRounds={isBetweenRoundTarget}
              />
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const nodeClassName =
  'flex h-6 min-w-6 items-center justify-center rounded-full border text-[11px] font-medium tabular-nums transition-[color,background-color,border-color,box-shadow,transform] duration-(--motion-slow) ease-out motion-reduce:transition-none'

const nodeEntranceClassName =
  'animate-in fade-in-0 zoom-in-95 motion-reduce:animate-none'

// Node states, each readable without color: completed is filled, the round in
// play is the accent, upcoming is a solid outline with full-contrast text,
// unresolved is dashed.
const completedNodeClassName =
  'border-foreground bg-foreground text-background hover:bg-foreground/85'
const upcomingNodeClassName =
  'border-muted-foreground/50 bg-card text-foreground'
function OpeningNode({
  phaseOrder,
  phaseName,
  publicCode,
  opening,
  isNext,
}: {
  phaseOrder: number
  phaseName: string
  publicCode: string
  opening: PhaseOpening
  isNext: boolean
}) {
  // A meeting or draft is a step but not a round, so it is a pill with its name
  // rather than a numbered circle. ("PM" was an abbreviation nobody reads,
  // and any shorter form collides with the game.)
  const { label, name, state, status } = opening
  if (state === 'pending') {
    return (
      <InertNode
        label={label}
        pill
        tooltip={
          isNext
            ? `${phaseName} · ${name} is next`
            : `${phaseName} · ${name} · ${status}`
        }
        isBetweenRounds={isNext}
      />
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/admin/tournaments/$tournamentId/pairings"
          params={{ tournamentId: publicCode }}
          search={{ phase: phaseOrder, meeting: true }}
          aria-label={`${phaseName}, ${name.toLowerCase()}: ${status.toLowerCase()}; view seating`}
          className={cn(
            nodeClassName,
            nodeEntranceClassName,
            'px-2 focus-visible:z-10 focus-visible:focus-ring-outset',
            state === 'done'
              ? completedNodeClassName
              : 'border-accent-brand bg-accent-brand/10 text-iris-11 hover:text-iris-12 ring-2 ring-accent-brand/20 hover:bg-accent-brand/20',
          )}
        >
          {label}
        </Link>
      </TooltipTrigger>
      <TooltipContent>
        {phaseName} · {name} · {status} — view seating
      </TooltipContent>
    </Tooltip>
  )
}

function RoundNode({
  slot,
  phaseOrder,
  phaseName,
  previousPhaseName,
  publicCode,
  activeStep,
  isBetweenRounds,
}: {
  slot: RoundSlot
  phaseOrder: number
  phaseName: string
  previousPhaseName: string | null
  publicCode: string
  activeStep: ActiveRoundStep | null
  isBetweenRounds: boolean
}) {
  if (slot.kind !== 'round') {
    if (slot.kind === 'unknown') {
      // A phase whose length is not decided yet says so in words instead of
      // making uncertainty a node. Its round count resolves once the phase
      // before it ends (a cut sizes the bracket; a dynamic phase sizes
      // itself to its field).
      return (
        <span className="flex items-center gap-2">
          <InertNode
            label=""
            dashed
            tooltip={
              isBetweenRounds
                ? `${phaseName} · Between rounds · Next round is not generated yet`
                : `${phaseName} · Rounds are set once ${previousPhaseName ?? 'the phase before'} ends`
            }
            isBetweenRounds={isBetweenRounds}
          />
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {isBetweenRounds
              ? 'next round not generated yet'
              : `rounds set after ${previousPhaseName ?? 'the phase before'}`}
          </span>
        </span>
      )
    }
    return (
      <InertNode
        label={slot.roundNumber === null ? '' : String(slot.roundNumber)}
        dashed={slot.roundNumber === null}
        tooltip={
          isBetweenRounds
            ? `${phaseName} · Between rounds · Round ${slot.roundNumber ?? 'pending'} is next`
            : slot.roundNumber === null
              ? `${phaseName} · Not started`
              : `${phaseName} · Round ${slot.roundNumber} · Not started`
        }
        isBetweenRounds={isBetweenRounds}
      />
    )
  }

  const { round } = slot
  // Completed rounds jump to that round's standings; the in-progress round
  // jumps to its pairings. Anything else (upcoming, cancelled) isn't a
  // destination yet.
  const view =
    round.roundStatus === 'completed'
      ? 'standings'
      : round.roundStatus === 'in_progress'
        ? 'pairings'
        : null

  if (!view) {
    return (
      <InertNode
        label={String(round.roundNumber)}
        tooltip={`${phaseName} · ${round.roundName} · ${
          round.roundStatus === 'cancelled' ? 'Cancelled' : 'Not started'
        }`}
      />
    )
  }

  const completed = view === 'standings'
  const progress = activeStep ? activeRoundStepPresentation[activeStep] : null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={
            completed
              ? '/admin/tournaments/$tournamentId/standings'
              : '/admin/tournaments/$tournamentId/pairings'
          }
          params={{ tournamentId: publicCode }}
          search={{ phase: phaseOrder, round: round.roundNumber }}
          aria-label={`${phaseName}, ${round.roundName}: ${progress?.label ?? (completed ? 'completed' : 'in progress')}; view ${view}`}
          className={cn(
            nodeClassName,
            nodeEntranceClassName,
            'focus-visible:z-10 focus-visible:focus-ring-outset',
            completed
              ? completedNodeClassName
              : (progress?.className ??
                  activeRoundStepPresentation.playing.className),
          )}
        >
          {round.roundNumber}
        </Link>
      </TooltipTrigger>
      <TooltipContent>
        {phaseName} · {round.roundName} ·{' '}
        {completed
          ? 'Completed — view standings'
          : `${progress?.tooltip ?? 'In progress'} — view pairings`}
      </TooltipContent>
    </Tooltip>
  )
}

function InertNode({
  label,
  tooltip,
  dashed = false,
  pill = false,
  isBetweenRounds = false,
}: {
  label: string
  tooltip: string
  dashed?: boolean
  pill?: boolean
  isBetweenRounds?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-current={isBetweenRounds ? 'step' : undefined}
          className={cn(
            nodeClassName,
            upcomingNodeClassName,
            dashed && 'border-dashed',
            pill && 'px-2',
            'relative',
          )}
        >
          <span aria-hidden>{label}</span>
          <span className="sr-only">{tooltip.replaceAll(' · ', ', ')}</span>
          {isBetweenRounds ? (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-round-between ring-2 ring-background duration-(--motion-panel) ease-out animate-in fade-in-0 zoom-in-50 motion-reduce:animate-none"
            />
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
