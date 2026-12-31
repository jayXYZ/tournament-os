import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import { EventTimeZone, VenueFields } from './venue-fields'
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
}

export function KeepRunningDescription() {
  return (
    <FieldDescription>
      When a session fills or starts, open another with the same settings, so
      the next player is first in line. Every session keeps the same starting
      table setting. It stops when the day ends, when you turn this off, when
      you cancel or delete the only open session, or when the newest one gets a
      set start.
    </FieldDescription>
  )
}

type BasicsProps = {
  allowOnDemand: boolean
  disabled: boolean
  idPrefix: string
  onChange: (value: TournamentBasicsValue) => void
  value: TournamentBasicsValue
}
type DetailsProps = BasicsProps & {
  capacityDisabled?: boolean
  competition?: {
    format: CompetitiveFormat
    options?: ReadonlyArray<CompetitiveFormat>
    disabled?: boolean
    onChange: (format: CompetitiveFormat) => void
  }
}
type ScheduleProps = BasicsProps & {
  organizationId: Id<'organizations'> | null | undefined
  current?: Doc<'venues'>['address']
  defaultTimeZone: string
  zoneLock?: string
  // The start already happened, so only it is fixed.
  startDisabled?: boolean
}

export function TournamentBasicsFields(props: DetailsProps & ScheduleProps) {
  return (
    <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <TournamentDetailsFields {...props} />
      <TournamentScheduleFields {...props} />
    </FieldGroup>
  )
}

// These render bare fields so the page's own grid can place them.
export function TournamentDetailsFields({
  allowOnDemand,
  capacityDisabled,
  competition,
  disabled,
  idPrefix,
  onChange,
  value,
}: DetailsProps) {
  return (
    <>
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
      <Field data-disabled={disabled || capacityDisabled || undefined}>
        <FieldLabel htmlFor={`${idPrefix}-capacity`}>
          {allowOnDemand && value.onDemand
            ? 'Players needed to start'
            : 'Capacity'}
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
          disabled={disabled || capacityDisabled}
          required
        />
      </Field>
      {competition && (
        <Field data-disabled={disabled || competition.disabled}>
          <FieldLabel htmlFor={idPrefix + '-format'}>Format</FieldLabel>
          <Select
            value={competition.format}
            disabled={disabled || competition.disabled}
            onValueChange={(format) => {
              // Radix reports '' when the value and the options change
              // together, before it registers the new options.
              if (format) competition.onChange(format as CompetitiveFormat)
            }}
          >
            <SelectTrigger
              id={idPrefix + '-format'}
              className="w-full capitalize"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {(competition.options ?? competitiveFormats).map((option) => (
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
    </>
  )
}

export function TournamentScheduleFields({
  organizationId,
  allowOnDemand,
  current,
  defaultTimeZone,
  zoneLock,
  disabled,
  startDisabled,
  idPrefix,
  onChange,
  value,
}: ScheduleProps) {
  const onDemand = allowOnDemand && value.onDemand
  const dateDisabled = disabled || (!onDemand && startDisabled)
  return (
    <>
      <div className="flex flex-col gap-2">
        <Field data-disabled={dateDisabled || undefined}>
          <FieldLabel htmlFor={`${idPrefix}-${onDemand ? 'day' : 'start'}`}>
            {onDemand ? 'Day' : 'Start date and time'}
          </FieldLabel>
          {onDemand ? (
            <Input
              key="day"
              id={`${idPrefix}-day`}
              value={value.day}
              onChange={(event) =>
                onChange({ ...value, day: event.target.value })
              }
              type="date"
              max="9999-12-31"
              aria-describedby={`${idPrefix}-zone-note`}
              disabled={dateDisabled}
              required
            />
          ) : (
            <Input
              key="start"
              id={`${idPrefix}-start`}
              value={value.startDateTime}
              onChange={(event) =>
                onChange({ ...value, startDateTime: event.target.value })
              }
              type="datetime-local"
              aria-describedby={`${idPrefix}-zone-note`}
              disabled={dateDisabled}
              required
            />
          )}
        </Field>
        {/* Outside the field, so a fixed start doesn't dim the zone. */}
        <EventTimeZone
          value={value}
          zoneLock={zoneLock}
          disabled={disabled}
          idPrefix={idPrefix}
          onChange={(next) => onChange({ ...value, ...next })}
        />
      </div>
      <VenueFields
        organizationId={organizationId}
        current={current}
        defaultTimeZone={defaultTimeZone}
        zoneLock={zoneLock}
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
              automatically, or the pods are seated in a draft event. A player
              meeting or unfinished check-in holds the start for you. An event
              that hasn’t filled by the end of the day is cancelled.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </>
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
