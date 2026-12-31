import { useState } from 'react'
import { usePaginatedQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { formatVenue } from '@paper-pairings/shared'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input, fieldClassName } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

type Address = Doc<'venues'>['address']
export type VenueValue = {
  timeZone: string
  venue: Id<'venues'> | Address | null
}

export function initialVenue(
  event?: Pick<Doc<'conventions'>, 'timeZone' | 'venueId'>,
): VenueValue {
  return {
    venue: event?.venueId ?? null,
    timeZone:
      event?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}

export const conventionZoneLock = 'the convention’s time zone'

const zones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])
const fields = [
  ['name', 'Venue name'],
  ['street', 'Street address'],
  ['city', 'City'],
  ['region', 'State or region (optional)'],
  ['postalCode', 'Postal code (optional)'],
  ['country', 'Country'],
] as const
const selectClass = cn(fieldClassName, 'h-8 w-full min-w-0 px-2')

export function VenueFields({
  organizationId,
  value,
  current,
  defaultTimeZone,
  zoneLock,
  onChange,
  disabled,
  idPrefix,
}: {
  organizationId: Id<'organizations'> | null | undefined
  value: VenueValue
  current?: Address
  // The form's own zone, before any venue was picked.
  defaultTimeZone: string
  zoneLock?: string
  onChange: (value: VenueValue) => void
  disabled: boolean
  idPrefix: string
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.venues.list,
    organizationId ? { organizationId } : 'skip',
    { initialNumItems: 25 },
  )
  const { venue, timeZone } = value
  const draft = typeof venue === 'object' ? venue : null
  const selected = typeof venue === 'string' ? venue : draft ? 'new' : ''
  const address =
    results.find((row) => row._id === selected)?.address ?? current
  return (
    <>
      <Field data-disabled={disabled || undefined}>
        <FieldLabel htmlFor={idPrefix + '-venue'}>Venue</FieldLabel>
        <select
          id={idPrefix + '-venue'}
          className={selectClass}
          disabled={disabled}
          value={selected}
          onChange={(event) => {
            const id = event.target.value
            const saved = results.find((row) => row._id === id)
            if (saved) onChange({ venue: saved._id, timeZone: saved.timeZone })
            else
              onChange({
                venue:
                  id === 'new'
                    ? {
                        name: '',
                        street: '',
                        city: '',
                        region: '',
                        postalCode: '',
                        country: '',
                      }
                    : null,
                // A saved venue's zone belongs to that venue alone.
                timeZone:
                  typeof venue === 'string' ? defaultTimeZone : timeZone,
              })
          }}
        >
          <option value="">No venue</option>
          <option value="new">Add a new venue</option>
          {typeof venue === 'string' &&
            !results.some((row) => row._id === venue) && (
              <option value={venue}>{current?.name ?? 'Selected venue'}</option>
            )}
          {results.map((row) => (
            <option
              key={row._id}
              value={row._id}
              disabled={Boolean(zoneLock) && row.timeZone !== defaultTimeZone}
            >
              {formatVenue(row.address)} ({row.timeZone})
            </option>
          ))}
        </select>
        {status === 'CanLoadMore' && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => loadMore(25)}
          >
            Load more venues
          </Button>
        )}
        {typeof venue === 'string' && address && (
          <FieldDescription>{formatVenue(address)}</FieldDescription>
        )}
        {zoneLock &&
          results.some((row) => row.timeZone !== defaultTimeZone) && (
            <FieldDescription>
              Only venues in {defaultTimeZone} are available.
            </FieldDescription>
          )}
      </Field>
      {draft && (
        <>
          <FieldDescription className="col-span-full">
            Saving this event adds the venue to your organization. Anyone who
            can view the event can see its address.
          </FieldDescription>
          {fields.map(([key, label]) => (
            <Field key={key}>
              <FieldLabel htmlFor={idPrefix + '-venue-' + key}>
                {label}
              </FieldLabel>
              <Input
                id={idPrefix + '-venue-' + key}
                value={draft[key]}
                required={key !== 'region' && key !== 'postalCode'}
                maxLength={120}
                disabled={disabled}
                onChange={(event) =>
                  onChange({
                    timeZone,
                    venue: { ...draft, [key]: event.target.value },
                  })
                }
              />
            </Field>
          ))}
          {!zoneLock && (
            <Field data-disabled={disabled || undefined}>
              <FieldLabel htmlFor={idPrefix + '-zone'}>Time zone</FieldLabel>
              <ZoneSelect
                id={idPrefix + '-zone'}
                value={timeZone}
                disabled={disabled}
                onChange={(zone) => onChange({ venue, timeZone: zone })}
              />
              <FieldDescription>
                Saved with the venue. Check that it matches the address.
              </FieldDescription>
            </Field>
          )}
        </>
      )}
    </>
  )
}

function ZoneSelect({
  value,
  onChange,
  ...props
}: {
  id: string
  value: string
  disabled: boolean
  autoFocus?: boolean
  onChange: (zone: string) => void
}) {
  return (
    <select
      {...props}
      className={selectClass}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {!zones.has(value) && <option>{value}</option>}
      {[...zones].map((zone) => (
        <option key={zone}>{zone}</option>
      ))}
    </select>
  )
}

type EventTimeZoneProps = {
  value: VenueValue
  // Why the zone can't change, completing "Times are in <zone>, ...".
  zoneLock?: string
  onChange: (value: VenueValue) => void
  disabled: boolean
  idPrefix: string
}

// Sits with the date inputs, which it describes by id. The venue decides the zone, so it is only
// editable here for an event without one.
export function EventTimeZone(props: EventTimeZoneProps) {
  const { venue, timeZone } = props.value
  if (venue === null && !props.zoneLock) return <ZoneOverride {...props} />
  return (
    <FieldDescription id={props.idPrefix + '-zone-note'}>
      Times are in {timeZone}, {props.zoneLock ?? 'the venue’s time zone'}.
    </FieldDescription>
  )
}

function ZoneOverride({
  value: { venue, timeZone },
  onChange,
  disabled,
  idPrefix,
}: EventTimeZoneProps) {
  const [open, setOpen] = useState(false)
  const note = (
    <span id={idPrefix + '-zone-note'} className={cn(open && 'sr-only')}>
      Times are in {timeZone}.
    </span>
  )
  if (!open)
    return (
      <FieldDescription>
        {note}{' '}
        <Button
          type="button"
          variant="link"
          className="h-auto px-0 underline"
          aria-label="Change time zone"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          Change
        </Button>
      </FieldDescription>
    )
  return (
    <Field data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={idPrefix + '-zone'}>Time zone</FieldLabel>
      <ZoneSelect
        id={idPrefix + '-zone'}
        value={timeZone}
        disabled={disabled}
        // The button that opened this is gone, so take over its focus.
        autoFocus
        onChange={(zone) => onChange({ venue, timeZone: zone })}
      />
      {note}
    </Field>
  )
}
