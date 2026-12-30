import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { ConventionVisibilitySelect } from './convention-visibility-select'
import { isConventionLocked } from './is-convention-locked'
import type { FormEvent } from 'react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  EventTimeZone,
  VenueFields,
  initialVenue,
} from '@/components/tournaments/venue-fields'
import { editedTimestamp, venueInput } from '@/lib/venue-time'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function ConventionSettingsCard({
  convention,
}: {
  convention: Doc<'conventions'>
}) {
  const updateSetup = useMutation(
    api.conventions.lifecycle.updateConventionSetup,
  )
  const events = useQuery(api.conventions.events.countChildEvents, {
    conventionId: convention._id,
  })
  const zoneLock = events?.count
    ? 'which is fixed while the convention has events'
    : undefined
  const [place, setPlace] = useState(() => initialVenue(convention))
  // Someone may add the first event while this form holds a new zone. The
  // venue came with that zone, so both go back for good. The notice stays
  // until the organizer saves.
  const [dropped, setDropped] = useState(false)
  if (zoneLock && place.timeZone !== convention.timeZone) {
    setPlace(initialVenue(convention))
    setDropped(true)
  }
  const [name, setName] = useState(convention.name)
  const [startDateTime, setStartDateTime] = useState(
    venueInput(convention.startDate, convention.timeZone),
  )
  const [endDateTime, setEndDateTime] = useState(
    venueInput(convention.endDate, convention.timeZone),
  )
  const [capacity, setCapacity] = useState(String(convention.playerCapacity))
  const { busy, run } = useBusyAction()

  const locked = isConventionLocked(convention)
  const disabled = locked || busy

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      const startDate = editedTimestamp(
        startDateTime,
        place.timeZone,
        convention.startDate,
        convention.timeZone,
      )
      const endDate = editedTimestamp(
        endDateTime,
        place.timeZone,
        convention.endDate,
        convention.timeZone,
      )
      await updateSetup({
        conventionId: convention._id,
        name,
        ...place,
        startDate,
        endDate,
        playerCapacity: Number.parseInt(capacity, 10),
      })
      setDropped(false)
      toast.success('Convention settings saved.')
    }, 'Could not save convention settings.')
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Convention settings</CardTitle>
        <CardDescription>
          {locked
            ? 'Core settings are locked once the convention is underway.'
            : 'Update these details any time before the convention begins.'}
        </CardDescription>
        <CardAction>
          <ConventionVisibilitySelect convention={convention} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="convention-settings-name">Name</FieldLabel>
              <Input
                id="convention-settings-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={disabled}
                required
              />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <VenueFields
                organizationId={convention.organizationId}
                current={convention.venue}
                defaultTimeZone={convention.timeZone}
                zoneLock={zoneLock}
                value={place}
                onChange={setPlace}
                disabled={disabled}
                idPrefix="convention-settings"
              />
            </div>
            {dropped && (
              <p role="status">
                This convention now has events, so your venue and time zone
                changes were removed. Check that the start and end are right in{' '}
                {convention.timeZone}.
              </p>
            )}
            {place.timeZone !== convention.timeZone && (
              <p role="status">
                Start and end stay at the times shown in the new zone. Explicit
                deadlines keep their instants. The default refund cutoff follows
                the new start. Sales without a set end follow the admission
                cutoff or, if unset, the new convention end.
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="convention-settings-start">
                  Starts
                </FieldLabel>
                <Input
                  id="convention-settings-start"
                  aria-describedby="convention-settings-zone-note"
                  type="datetime-local"
                  value={startDateTime}
                  onChange={(event) => setStartDateTime(event.target.value)}
                  disabled={disabled}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="convention-settings-end">Ends</FieldLabel>
                <Input
                  id="convention-settings-end"
                  aria-describedby="convention-settings-zone-note"
                  type="datetime-local"
                  value={endDateTime}
                  onChange={(event) => setEndDateTime(event.target.value)}
                  disabled={disabled}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="convention-settings-capacity">
                  Badge capacity
                </FieldLabel>
                <Input
                  id="convention-settings-capacity"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  value={capacity}
                  onChange={(event) => setCapacity(event.target.value)}
                  disabled={disabled}
                  required
                />
              </Field>
            </div>
            <EventTimeZone
              value={place}
              zoneLock={zoneLock}
              onChange={setPlace}
              disabled={disabled}
              idPrefix="convention-settings"
            />
            <div className="flex justify-end">
              <Button type="submit" disabled={disabled}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                Save settings
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
