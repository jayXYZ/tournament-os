import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import { EventTimeZone, VenueFields } from './venue-fields'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type { VenueValue } from './venue-fields'
import type { VenueHours } from '@/lib/venue-time'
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
import { hoursWallTimes } from '@/lib/venue-time'

export type TournamentBasicsValue = VenueValue &
  VenueHours & {
    name: string
    playerCapacity: string
    startDateTime: string
    // No start time: play begins when confirmed players fill the capacity. Its
    // hours apply instead of the start.
    onDemand: boolean
  }

export function KeepRunningDescription() {
  return (
    <FieldDescription>
      When a session fills or starts, open another with the same settings, so
      the next player is first in line. Every session keeps the same starting
      table setting. It stops after the last start, when you turn this off, when
      you cancel or delete the only open session, or when you undo the newest
      one’s start.
    </FieldDescription>
  )
}

// When an on-demand event takes players and can start. The form shows its time
// zone in an element with the id `${idPrefix}-zone-note`.
export function OnDemandHoursFields({
  disabled,
  idPrefix,
  onChange,
  value,
}: {
  disabled: boolean
  idPrefix: string
  onChange: (value: VenueHours) => void
  value: VenueHours
}) {
  const note = `${idPrefix}-hours-note`
  const wall = hoursWallTimes(value)
  const input = (key: keyof VenueHours, label: string) => (
    <Field data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={`${idPrefix}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${idPrefix}-${key}`}
        value={value[key]}
        onChange={(event) =>
          onChange({
            day: value.day,
            opens: value.opens,
            lastStart: value.lastStart,
            [key]: event.target.value,
          })
        }
        {...(key === 'day'
          ? // The last start can fall on the day after.
            { type: 'date', max: '9999-12-30' }
          : { type: 'time' })}
        aria-describedby={`${note} ${idPrefix}-zone-note`}
        disabled={disabled}
        required
      />
    </Field>
  )
  return (
    <div className="flex flex-col gap-3">
      {input('day', 'Day')}
      <div className="grid grid-cols-2 gap-3">
        {input('opens', 'Opens')}
        {input('lastStart', 'Last start')}
      </div>
      <FieldDescription id={note}>
        <span role="status">
          {wall?.overnight &&
            `The last start is the next day, ${formatWallDay(wall.closesAt.slice(0, 10))}. `}
        </span>
        Games under way at the last start play on, so leave time for them before
        the venue closes.
      </FieldDescription>
    </div>
  )
}

// When a scheduled event stops taking players. Blank, as by default, leaves
// registration open until play starts. Like the hours, it is read in the zone
// shown in `${idPrefix}-zone-note`.
export function RegistrationClosesField({
  closed,
  disabled,
  idPrefix,
  max,
  onChange,
  timeZone,
  value,
}: {
  // Registration is closed on a published event.
  closed?: boolean
  disabled: boolean
  idPrefix: string
  // The start, in the same wall time.
  max?: string
  onChange: (value: string) => void
  // Named in the label where the zone note is out of sight.
  timeZone?: string
  value: string
}) {
  const id = `${idPrefix}-registration-closes`
  return (
    <Field data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={id}>
        Registration closes ({timeZone ? `${timeZone}, ` : ''}optional)
      </FieldLabel>
      <Input
        id={id}
        type="datetime-local"
        value={value}
        max={max || undefined}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-note ${idPrefix}-zone-note`}
        disabled={disabled}
      />
      <FieldDescription id={`${id}-note`}>
        Closes registration for you at this time. You can still add players, and
        reopen it until play starts. Leave blank to keep it open until play
        starts or you close it.
        {closed &&
          ' Registration is closed now, and changing this won’t open it.'}
      </FieldDescription>
    </Field>
  )
}

function formatWallDay(day: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(day))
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
  // An event is on demand or scheduled from its creation.
  creating?: boolean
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
        <FieldLabel htmlFor={`${idPrefix}-capacity`}>
          {value.onDemand ? 'Players needed to start' : 'Capacity'}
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
  creating = false,
  current,
  defaultTimeZone,
  zoneLock,
  disabled,
  idPrefix,
  onChange,
  value,
}: ScheduleProps) {
  const { onDemand } = value
  return (
    <>
      <div className="flex flex-col gap-2">
        {onDemand ? (
          <OnDemandHoursFields
            disabled={disabled}
            idPrefix={idPrefix}
            value={value}
            onChange={(hours) => onChange({ ...value, ...hours })}
          />
        ) : (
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
          </Field>
        )}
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
      {creating && (
        <Field
          orientation="horizontal"
          data-disabled={disabled || undefined}
          className="col-span-full"
        >
          <Checkbox
            id={`${idPrefix}-on-demand`}
            checked={value.onDemand}
            onCheckedChange={(checked) =>
              onChange({ ...value, onDemand: checked === true })
            }
            disabled={disabled}
          />
          <FieldContent>
            <FieldLabel htmlFor={`${idPrefix}-on-demand`}>On demand</FieldLabel>
            <FieldDescription>
              No start time. Players register within the hours you set. Once
              enough are confirmed, registration closes and round one is paired
              automatically, or the pods are seated in a draft event. A player
              meeting or unfinished check-in holds the start for you. An event
              that hasn’t filled by its last start is cancelled. You can’t
              change this after you create the event.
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
