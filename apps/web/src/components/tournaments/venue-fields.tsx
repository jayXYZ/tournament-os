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
  onChange,
  disabled,
  idPrefix,
}: {
  organizationId: Id<'organizations'> | null | undefined
  value: VenueValue
  current?: Address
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
                timeZone,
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
            <option key={row._id} value={row._id}>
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
      </Field>
      <Field>
        <FieldLabel htmlFor={idPrefix + '-zone'}>Venue time zone</FieldLabel>
        <select
          id={idPrefix + '-zone'}
          className={selectClass}
          disabled={disabled || typeof venue === 'string'}
          value={timeZone}
          onChange={(event) =>
            onChange({ venue, timeZone: event.target.value })
          }
        >
          {!zones.has(timeZone) && <option>{timeZone}</option>}
          {[...zones].map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
        <FieldDescription>
          Enter dates and times in this time zone.
        </FieldDescription>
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
        </>
      )}
    </>
  )
}
