import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CreationForm } from './creation-form'
import { useOrganization } from './organization-context'
import type { FormEvent } from 'react'
import { venueTimestamp } from '@/lib/venue-time'
import {
  EventTimeZone,
  VenueFields,
  initialVenue,
} from '@/components/tournaments/venue-fields'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

export function CreateConventionDialog() {
  const { selectedOrganizationId } = useOrganization()
  const createConvention = useMutation(
    api.conventions.lifecycle.createConvention,
  )
  const navigate = useNavigate()

  const [open, setOpen] = useState(false)
  const { busy, run } = useBusyAction()
  const [place, setPlace] = useState(() => initialVenue())
  const [name, setName] = useState('')
  const [startDateTime, setStartDateTime] = useState('')
  const [endDateTime, setEndDateTime] = useState('')
  const [capacity, setCapacity] = useState('200')
  const [isTestEvent, setIsTestEvent] = useState(false)

  const disabled = !selectedOrganizationId || busy

  function resetForm() {
    setPlace(initialVenue())
    setName('')
    setStartDateTime('')
    setEndDateTime('')
    setCapacity('200')
    setIsTestEvent(false)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedOrganizationId) {
      return
    }
    await run(async () => {
      const startDate = venueTimestamp(startDateTime, place.timeZone)
      const endDate = venueTimestamp(endDateTime, place.timeZone)
      await createConvention({
        organizationId: selectedOrganizationId,
        name,
        ...place,
        startDate,
        endDate,
        playerCapacity: Number.parseInt(capacity, 10),
        isTestEvent,
      })
      resetForm()
      setOpen(false)
      toast.success('Convention created.')
      try {
        await navigate({ to: '/admin/conventions' })
      } catch {
        // The convention exists; the list will show it on next visit.
      }
    }, 'Could not create convention.')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="brand"
          type="button"
          disabled={!selectedOrganizationId}
        >
          <Plus data-icon="inline-start" />
          Create new convention
        </Button>
      </DialogTrigger>
      <CreationForm
        title="Create convention"
        description="Set the dates and badge capacity. Add tournaments after you create the convention."
        busy={busy}
        disabled={disabled}
        onSubmit={handleSubmit}
      >
        <FieldGroup>
          <FieldGroup className="grid grid-cols-1 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="convention-name">Name</FieldLabel>
              <Input
                id="convention-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Winter Gathering 2027"
                disabled={disabled}
                required
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="convention-capacity">
                Badge capacity
              </FieldLabel>
              <Input
                id="convention-capacity"
                type="number"
                inputMode="numeric"
                min="1"
                value={capacity}
                onChange={(event) => setCapacity(event.target.value)}
                disabled={disabled}
                required
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="convention-start">Starts</FieldLabel>
              <Input
                id="convention-start"
                aria-describedby="convention-zone-note"
                type="datetime-local"
                value={startDateTime}
                onChange={(event) => setStartDateTime(event.target.value)}
                disabled={disabled}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="convention-end">Ends</FieldLabel>
              <Input
                id="convention-end"
                aria-describedby="convention-zone-note"
                type="datetime-local"
                value={endDateTime}
                onChange={(event) => setEndDateTime(event.target.value)}
                disabled={disabled}
                required
              />
            </Field>
            <div className="col-span-full">
              <EventTimeZone
                value={place}
                onChange={setPlace}
                disabled={disabled}
                idPrefix="convention"
              />
            </div>
            <VenueFields
              organizationId={selectedOrganizationId}
              defaultTimeZone={initialVenue().timeZone}
              value={place}
              onChange={setPlace}
              disabled={disabled}
              idPrefix="convention"
            />
          </FieldGroup>
          <Field orientation="horizontal" data-disabled={disabled}>
            <Checkbox
              id="convention-test-event"
              checked={isTestEvent}
              onCheckedChange={(checked) => setIsTestEvent(checked === true)}
              disabled={disabled}
            />
            <FieldContent>
              <FieldLabel htmlFor="convention-test-event">
                Mark as test convention
              </FieldLabel>
              <FieldDescription>
                Use this for practice or setup testing. Child events created
                from it are test events too, and it cannot charge a badge fee.
              </FieldDescription>
            </FieldContent>
          </Field>

          {!selectedOrganizationId && (
            <FieldDescription>
              Create or select an organization before creating conventions.
            </FieldDescription>
          )}
        </FieldGroup>
      </CreationForm>
    </Dialog>
  )
}
