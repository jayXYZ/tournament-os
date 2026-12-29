import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import { VenueFields } from './venue-fields'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type { VenueValue } from './venue-fields'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'

import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

export type TournamentBasicsValue = VenueValue & {
  name: string
  playerCapacity: string
  startDateTime: string
  // No start time: play begins when confirmed players fill the capacity.
  onDemand: boolean
  // On demand only: the date players register and play, YYYY-MM-DD.
  day: string
  // On demand only: open another event each time one fills or starts.
  onDemandRepeat: boolean
}

export function TournamentBasicsFields({
  organizationId,
  allowOnDemand,
  current,
  competition,
  className,
  disabled,
  idPrefix,
  onChange,
  value,
}: {
  organizationId: Id<'organizations'> | null | undefined
  allowOnDemand: boolean
  competition?: {
    format: CompetitiveFormat
    onChange: (format: CompetitiveFormat) => void
  }
  current?: Doc<'venues'>['address']
  className?: string
  disabled: boolean
  idPrefix: string
  onChange: (value: TournamentBasicsValue) => void
  value: TournamentBasicsValue
}) {
  const onDemand = allowOnDemand && value.onDemand
  return (
    <FieldGroup
      className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2', className)}
    >
      <Field data-disabled={disabled || undefined}>
        <FieldLabel htmlFor={`${idPrefix}-name`}>Name</FieldLabel>
        <Input
          id={`${idPrefix}-name`}
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          placeholder="Store Championship"
          disabled={disabled}
          required
        />
      </Field>
      <Field data-disabled={disabled || undefined}>
        <FieldLabel htmlFor={`${idPrefix}-capacity`}>
          {onDemand ? 'Players needed to start' : 'Capacity'}
        </FieldLabel>
        <Input
          id={`${idPrefix}-capacity`}
          value={value.playerCapacity}
          onChange={(event) =>
            onChange({ ...value, playerCapacity: event.target.value })
          }
          type="number"
          min={2}
          max={2048}
          disabled={disabled}
          required
        />
      </Field>
      {onDemand ? (
        <Field
          className={cn(!competition && 'col-span-full')}
          data-disabled={disabled || undefined}
        >
          <FieldLabel htmlFor={`${idPrefix}-day`}>Day</FieldLabel>
          <Input
            id={`${idPrefix}-day`}
            value={value.day}
            onChange={(event) =>
              onChange({ ...value, day: event.target.value })
            }
            type="date"
            max="9999-12-31"
            disabled={disabled}
            required
          />
        </Field>
      ) : (
        <Field
          className={cn(!competition && 'col-span-full')}
          data-disabled={disabled || undefined}
        >
          <FieldLabel htmlFor={`${idPrefix}-start`}>
            Start date and time
          </FieldLabel>
          <Input
            id={`${idPrefix}-start`}
            value={value.startDateTime}
            onChange={(event) =>
              onChange({ ...value, startDateTime: event.target.value })
            }
            type="datetime-local"
            disabled={disabled}
            required
          />
        </Field>
      )}
      {competition && (
        <Field data-disabled={disabled}>
          <FieldLabel htmlFor={idPrefix + '-format'}>Format</FieldLabel>
          <Select
            value={competition.format}
            disabled={disabled}
            onValueChange={(format) =>
              competition.onChange(format as CompetitiveFormat)
            }
          >
            <SelectTrigger
              id={idPrefix + '-format'}
              className="w-full capitalize"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {competitiveFormats.map((option) => (
                  <SelectItem
                    key={option}
                    value={option}
                    className="capitalize"
                  >
                    {option}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      )}
      <VenueFields
        organizationId={organizationId}
        current={current}
        value={value}
        disabled={disabled}
        idPrefix={idPrefix}
        onChange={(next) => onChange({ ...value, ...next })}
      />
      {allowOnDemand && (
        <Field
          orientation="horizontal"
          data-disabled={disabled || undefined}
          className="col-span-full"
        >
          <Checkbox
            id={`${idPrefix}-on-demand`}
            checked={value.onDemand}
            onCheckedChange={(checked) =>
              onChange({
                ...value,
                onDemand: checked === true,
                day: value.day || value.startDateTime.slice(0, 10),
              })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${idPrefix}-on-demand`}>On demand</FieldLabel>
            <FieldDescription>
              No start time. Players register on the day only. Once enough are
              confirmed, registration closes and round one is paired
              automatically. A player meeting or unfinished check-in holds the
              start for you. An event that hasn’t filled by the end of the day
              is cancelled.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
      {onDemand && (
        <Field
          orientation="horizontal"
          data-disabled={disabled || undefined}
          className="col-span-full"
        >
          <Checkbox
            id={`${idPrefix}-on-demand-repeat`}
            checked={value.onDemandRepeat}
            onCheckedChange={(checked) =>
              onChange({ ...value, onDemandRepeat: checked === true })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${idPrefix}-on-demand-repeat`}>
              Keep running
            </FieldLabel>
            <FieldDescription>
              When this event fills or starts, open another with the same
              settings, so the next player is first in the next one. Every one
              uses the same starting table number. It stops at the end of the
              day, or when you turn this off or cancel the event that is open.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </FieldGroup>
  )
}

export type RoundConfigurationValue = {
  roundMode: Doc<'tournamentPhases'>['phaseRoundMode']
  totalRounds: string
}

export function RoundConfigurationFields({
  className,
  disabled,
  idPrefix,
  onChange,
  showDynamicDescription = false,
  value,
}: {
  className?: string
  disabled: boolean
  idPrefix: string
  onChange: (value: RoundConfigurationValue) => void
  showDynamicDescription?: boolean
  value: RoundConfigurationValue
}) {
  return (
    <FieldGroup
      className={cn(
        'grid grid-cols-1 gap-3',
        value.roundMode === 'fixed' && '@sm/phase:grid-cols-[1fr_110px]',
        className,
      )}
    >
      <Field data-disabled={disabled || undefined}>
        <FieldLabel htmlFor={`${idPrefix}-round-mode`}>Rounds</FieldLabel>
        <Select
          value={value.roundMode}
          onValueChange={(roundMode) =>
            onChange({
              ...value,
              roundMode: roundMode as Doc<'tournamentPhases'>['phaseRoundMode'],
            })
          }
          disabled={disabled}
        >
          <SelectTrigger id={`${idPrefix}-round-mode`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="dynamic">Dynamic rounds</SelectItem>
              <SelectItem value="fixed">Fixed rounds</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        {showDynamicDescription && value.roundMode === 'dynamic' ? (
          <FieldDescription>
            The active player count sets the number of rounds at the start of
            this phase.
          </FieldDescription>
        ) : null}
      </Field>
      {value.roundMode === 'fixed' && (
        <Field data-disabled={disabled}>
          <FieldLabel htmlFor={`${idPrefix}-total-rounds`}>
            Total rounds
          </FieldLabel>
          <Input
            id={`${idPrefix}-total-rounds`}
            value={value.totalRounds}
            onChange={(event) =>
              onChange({ ...value, totalRounds: event.target.value })
            }
            type="number"
            min={1}
            max={16}
            disabled={disabled}
            required
          />
        </Field>
      )}
    </FieldGroup>
  )
}
