import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import { EventTimeZone, VenueFields } from './venue-fields'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type { VenueValue } from './venue-fields'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'

import {
  Field,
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
}

type BasicsProps = {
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
        <FieldLabel htmlFor={`${idPrefix}-capacity`}>Capacity</FieldLabel>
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
  current,
  defaultTimeZone,
  zoneLock,
  disabled,
  idPrefix,
  onChange,
  value,
}: ScheduleProps) {
  return (
    <>
      <Field data-disabled={disabled || undefined}>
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
          aria-describedby={`${idPrefix}-zone-note`}
          disabled={disabled}
          required
        />
        <EventTimeZone
          value={value}
          zoneLock={zoneLock}
          disabled={disabled}
          idPrefix={idPrefix}
          onChange={(next) => onChange({ ...value, ...next })}
        />
      </Field>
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
