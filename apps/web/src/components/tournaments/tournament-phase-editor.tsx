import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'

import { isConstructed } from '@paper-pairings/shared/decklist-coverage'
import { phaseDrafts } from '@paper-pairings/shared/draft'
import { bestOfOptions } from '@paper-pairings/shared/match-structure'
import {
  MAX_TOURNAMENT_PHASES,
  addTournamentCreationPhase,
  canConfigureTournamentCreationPhaseCutoff,
  canMoveTournamentCreationPhase,
  canRemoveTournamentCreationPhase,
  moveTournamentCreationPhase,
  removeTournamentCreationPhase,
  setTournamentCreationPhaseType,
  tournamentCreationPhaseCutoffFeedsPlayoff,
} from '@paper-pairings/shared/tournament-creation-utils'
import { RoundConfigurationFields } from './tournament-fields'
import type {
  TournamentCreationPhaseForm,
  TournamentFormat,
} from '@paper-pairings/shared/tournament-creation-utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function TournamentPhaseEditor({
  disabled,
  format,
  phases,
  onChange,
}: {
  disabled: boolean
  format: TournamentFormat
  phases: Array<TournamentCreationPhaseForm>
  onChange: (phases: Array<TournamentCreationPhaseForm>) => void
}) {
  function addPhase(playoff: boolean) {
    const id = 'phase-local-' + crypto.randomUUID()
    const next = addTournamentCreationPhase(phases, id)
    onChange(
      playoff
        ? setTournamentCreationPhaseType(next, id, 'single_elimination')
        : next,
    )
  }

  return (
    <FieldSet>
      <FieldLegend className="sr-only">Tournament phases</FieldLegend>
      <FieldGroup>
        {phases.map((phase, index) => (
          <TournamentPhaseField
            key={phase.id}
            disabled={disabled}
            format={format}
            index={index}
            onPhasesChange={onChange}
            phase={phase}
            phases={phases}
          />
        ))}
      </FieldGroup>
      {phases.length < MAX_TOURNAMENT_PHASES && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => addPhase(false)}
            disabled={disabled}
          >
            <Plus data-icon="inline-start" /> Add Swiss phase
          </Button>
          {phases.at(-1)?.phaseType !== 'single_elimination' && (
            <Button
              type="button"
              variant="outline"
              onClick={() => addPhase(true)}
              disabled={disabled}
            >
              <Plus data-icon="inline-start" /> Add playoff
            </Button>
          )}
        </div>
      )}
    </FieldSet>
  )
}

function TournamentPhaseField({
  disabled,
  format,
  index,
  onPhasesChange,
  phase,
  phases,
}: {
  disabled: boolean
  format: TournamentFormat
  index: number
  onPhasesChange: (phases: Array<TournamentCreationPhaseForm>) => void
  phase: TournamentCreationPhaseForm
  phases: Array<TournamentCreationPhaseForm>
}) {
  const isSingleElimination = phase.phaseType === 'single_elimination'
  const cutoffConfigurable = canConfigureTournamentCreationPhaseCutoff(
    phases,
    index,
  )
  const cutoffFeedsPlayoff = tournamentCreationPhaseCutoffFeedsPlayoff(
    phases,
    index,
  )

  const drafts = phaseDrafts(
    { format },
    { phaseOrder: index + 1, keepDecks: phase.keepDecks },
  )

  const patchPhase = (patch: Partial<TournamentCreationPhaseForm>) =>
    onPhasesChange(
      phases.map((current) =>
        current.id === phase.id ? { ...current, ...patch } : current,
      ),
    )

  return (
    <Field className="@container/phase gap-3 rounded-lg bg-muted/50 p-3 sm:p-4">
      {phases.length > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">
            {isSingleElimination ? 'Playoff' : 'Swiss'}
          </span>
          <div className="flex gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() =>
                onPhasesChange(
                  moveTournamentCreationPhase(phases, phase.id, -1),
                )
              }
              disabled={
                disabled ||
                !canMoveTournamentCreationPhase(phases, phase.id, -1)
              }
              aria-label={`Move phase ${index + 1} up`}
            >
              <ArrowUp data-icon="inline-start" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() =>
                onPhasesChange(moveTournamentCreationPhase(phases, phase.id, 1))
              }
              disabled={
                disabled || !canMoveTournamentCreationPhase(phases, phase.id, 1)
              }
              aria-label={`Move phase ${index + 1} down`}
            >
              <ArrowDown data-icon="inline-start" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() =>
                onPhasesChange(removeTournamentCreationPhase(phases, phase.id))
              }
              disabled={
                disabled || !canRemoveTournamentCreationPhase(phases, phase.id)
              }
              aria-label={`Remove phase ${index + 1}`}
            >
              <Trash2 data-icon="inline-start" />
            </Button>
          </div>
        </div>
      )}
      <FieldGroup className="grid grid-cols-1 gap-3 @sm/phase:grid-cols-2">
        <Field data-disabled={disabled || undefined}>
          <FieldLabel htmlFor={`${phase.id}-type`}>
            Phase {index + 1} pairing system
          </FieldLabel>
          <Select
            value={phase.phaseType}
            onValueChange={(phaseType) =>
              onPhasesChange(
                setTournamentCreationPhaseType(
                  phases,
                  phase.id,
                  phaseType as TournamentCreationPhaseForm['phaseType'],
                ),
              )
            }
            disabled={disabled}
          >
            <SelectTrigger id={`${phase.id}-type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="swiss">Swiss</SelectItem>
                <SelectItem
                  value="single_elimination"
                  disabled={index !== phases.length - 1}
                >
                  Single elimination
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field data-disabled={disabled || undefined}>
          <FieldLabel htmlFor={`${phase.id}-match-structure`}>
            Match structure
          </FieldLabel>
          <Select
            value={phase.bestOf}
            onValueChange={(bestOf) => patchPhase({ bestOf })}
            disabled={disabled}
          >
            <SelectTrigger
              id={`${phase.id}-match-structure`}
              className="w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {bestOfOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    Best of {option}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>
      {!isSingleElimination && (
        <RoundConfigurationFields
          disabled={disabled}
          idPrefix={phase.id}
          value={{
            roundMode: phase.phaseRoundMode,
            totalRounds: phase.phaseTotalRounds,
          }}
          onChange={(value) =>
            patchPhase({
              phaseRoundMode: value.roundMode,
              phaseTotalRounds: value.totalRounds,
            })
          }
          showDynamicDescription
        />
      )}

      {cutoffConfigurable ? (
        <FieldGroup className="grid grid-cols-1 gap-3 @sm/phase:grid-cols-[1fr_110px]">
          <Field data-disabled={disabled || undefined}>
            <FieldLabel htmlFor={`${phase.id}-cutoff-kind`}>
              Cut after this phase
            </FieldLabel>
            <Select
              value={phase.phaseCutoffKind}
              onValueChange={(phaseCutoffKind) =>
                patchPhase({
                  phaseCutoffKind:
                    phaseCutoffKind as TournamentCreationPhaseForm['phaseCutoffKind'],
                })
              }
              disabled={disabled}
            >
              <SelectTrigger id={`${phase.id}-cutoff-kind`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="none">No cut</SelectItem>
                  <SelectItem value="top_X_players">Top players</SelectItem>
                  <SelectItem value="X_points_or_more">
                    Points or more
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            {phase.phaseCutoffKind !== 'none' && (
              <FieldDescription>
                Players below the cut are eliminated at the start of the next
                phase.
              </FieldDescription>
            )}
            {cutoffFeedsPlayoff ? (
              phase.phaseCutoffKind === 'X_points_or_more' ? (
                <FieldDescription className="text-red-11">
                  A points bar makes the playoff field unpredictable — the top
                  seeds get first-round byes when it falls short of a bracket,
                  and if fewer than two players clear the bar the tournament
                  completes without a playoff.
                </FieldDescription>
              ) : phase.phaseCutoffKind === 'none' ? (
                <FieldDescription>
                  With no cut the whole remaining field enters the playoff, with
                  first-round byes for the top seeds when it doesn't fill a
                  bracket.
                </FieldDescription>
              ) : (
                <FieldDescription>
                  Top seeds get first-round byes if the bracket isn’t full.
                </FieldDescription>
              )
            ) : null}
          </Field>
          {phase.phaseCutoffKind !== 'none' && (
            <Field data-disabled={disabled}>
              <FieldLabel htmlFor={`${phase.id}-cutoff-value`}>
                {phase.phaseCutoffKind === 'X_points_or_more'
                  ? 'Points'
                  : 'Players'}
              </FieldLabel>
              <Input
                id={`${phase.id}-cutoff-value`}
                value={phase.phaseCutoffValue}
                onChange={(event) =>
                  patchPhase({ phaseCutoffValue: event.target.value })
                }
                type="number"
                min={phase.phaseCutoffKind === 'X_points_or_more' ? 1 : 2}
                max={
                  phase.phaseCutoffKind === 'X_points_or_more'
                    ? undefined
                    : 2048
                }
                disabled={disabled}
                required
              />
            </Field>
          )}
        </FieldGroup>
      ) : null}

      {!isSingleElimination && isConstructed(format) && (
        <Field orientation="horizontal" data-disabled={disabled}>
          <Checkbox
            id={`${phase.id}-power-pairing`}
            checked={phase.powerPairFinalRound}
            onCheckedChange={(checked) =>
              patchPhase({ powerPairFinalRound: checked === true })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${phase.id}-power-pairing`}>
              Power pair the last round
            </FieldLabel>
            <FieldDescription>
              Players on the same points are paired in standings order instead
              of at random.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}

      {isSingleElimination ? (
        <FieldDescription>
          {drafts
            ? 'A single pod of 2, 4 or 8 plays its bracket by draft seat. Otherwise, '
            : null}
          {index === 0
            ? `${drafts ? 'the' : 'The'} tournament seed determines random bracket positions.`
            : `${drafts ? 'the' : 'The'} previous phase’s final standings determine playoff seeds.`}
        </FieldDescription>
      ) : drafts ? null : (
        <Field orientation="horizontal" data-disabled={disabled}>
          <Checkbox
            id={`${phase.id}-player-meeting`}
            checked={phase.playerMeeting}
            onCheckedChange={(checked) =>
              patchPhase({ playerMeeting: checked === true })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${phase.id}-player-meeting`}>
              Hold a player meeting
            </FieldLabel>
            {phase.playerMeeting && (
              <FieldDescription>
                Seat players alphabetically for attendance and announcements
                before the first round.
              </FieldDescription>
            )}
          </FieldContent>
        </Field>
      )}
      {format !== 'draft' ? null : index === 0 ? (
        <FieldDescription>
          Starts with a draft and timed deck building.
          {isSingleElimination ? null : ' Players are paired within their pod.'}
        </FieldDescription>
      ) : (
        <Field orientation="horizontal" data-disabled={disabled}>
          <Checkbox
            id={`${phase.id}-draft`}
            checked={drafts}
            onCheckedChange={(checked) =>
              patchPhase({ keepDecks: checked !== true })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${phase.id}-draft`}>
              Draft again before this phase
            </FieldLabel>
            <FieldDescription>
              {drafts
                ? 'Players who advance are seated in new pods and build new decks.'
                : 'Players keep their decks. A Swiss phase stays within the last draft’s pods, unless the phase before it has a cut.'}
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </Field>
  )
}
