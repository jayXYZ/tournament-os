import { useRef, useState } from 'react'
import { useMutation } from 'convex/react'
import { UserRoundPlus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useStableQuery } from '@paper-pairings/core'
import type { FormEvent } from 'react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  ENROLLMENT_NAME_MAX_LENGTH,
  EnrollmentDialog,
} from '@/components/organizer-workspace/tournament-manager/enrollment-dialogs'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'
import { formatCents } from '@/lib/money'

// "Add guest" for a convention (CONTEXT.md "Enrollment"): a badge by name
// alone, on one ticket type. The app never bills a guest, so a paid ticket
// states the fee the organizer has to settle, and sends that same price back
// for the server to hold them to.
export function AddGuestBadgeDialog({
  convention,
}: {
  convention: Doc<'conventions'> | undefined
}) {
  const addGuestBadge = useMutation(api.conventions.registrations.addGuestBadge)
  const [open, setOpen] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [chosenId, setChosenId] = useState('')
  const { busy, run } = useBusyAction()
  // Every submission adds another person, so a second submit that lands
  // before the busy state renders must not go out.
  const submitting = useRef(false)
  const now = useClientClock()
  const ticketTypes = useStableQuery(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    open && convention ? { conventionId: convention._id, now } : 'skip',
  )?.map((ticketType) => ({
    ...ticketType,
    unavailable: !ticketType.onSale
      ? 'Not on sale'
      : ticketType.capacity !== undefined &&
          ticketType.confirmedCount >= ticketType.capacity
        ? 'Sold out'
        : null,
  }))
  const available = ticketTypes?.filter((type) => type.unavailable === null)
  const selected =
    available?.find((type) => type._id === chosenId) ??
    (available?.length === 1 && chosenId === '' ? available[0] : undefined)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!convention || !selected || submitting.current) {
      return
    }
    submitting.current = true
    await run(async () => {
      await addGuestBadge({
        conventionId: convention._id,
        ticketTypeId: selected._id,
        displayName,
        expectedFeeCents: selected.priceCents,
      })
      toast.success(`${displayName.trim()} has been added as a guest.`)
      setDisplayName('')
      setChosenId('')
      setOpen(false)
    }, 'Could not add guest.')
    submitting.current = false
  }

  return (
    <EnrollmentDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          type="button"
          variant="outline"
          disabled={
            convention?.lifecycle !== 'registration' ||
            convention.confirmedRegistrationCount >= convention.playerCapacity
          }
        >
          <UserRoundPlus data-icon="inline-start" />
          Add guest
        </Button>
      }
      title="Add a guest"
      description="Give someone a badge by name alone. It is confirmed right away and needs no email or account."
      input={
        <>
          <Field>
            <FieldLabel htmlFor="add-guest-badge-name">Name</FieldLabel>
            <Input
              id="add-guest-badge-name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Jordan Lee"
              maxLength={ENROLLMENT_NAME_MAX_LENGTH}
              autoComplete="off"
              disabled={busy}
              required
            />
            <FieldDescription>
              Each guest you add is a new person, even with the same name. This
              doesn&apos;t enter them in any event.
            </FieldDescription>
          </Field>
          <FieldSet>
            <FieldLegend variant="label">Ticket</FieldLegend>
            {ticketTypes === undefined ? (
              <Skeleton className="h-10" />
            ) : (
              <RadioGroup
                aria-label="Ticket"
                value={selected?._id ?? ''}
                onValueChange={setChosenId}
                disabled={busy}
                aria-required
              >
                {ticketTypes.map((type) => (
                  <Field
                    key={type._id}
                    orientation="horizontal"
                    data-disabled={type.unavailable !== null}
                  >
                    <RadioGroupItem
                      id={`guest-ticket-${type._id}`}
                      value={type._id}
                      disabled={type.unavailable !== null}
                    />
                    <FieldLabel
                      htmlFor={`guest-ticket-${type._id}`}
                      className="font-normal"
                    >
                      {type.name} ·{' '}
                      {type.priceCents > 0
                        ? formatCents(type.priceCents)
                        : 'Free'}
                      {type.unavailable ? ` · ${type.unavailable}` : ''}
                    </FieldLabel>
                  </Field>
                ))}
              </RadioGroup>
            )}
            {available?.length === 0 ? (
              <FieldDescription>
                No ticket is on sale with room left. Check sale dates and
                capacity in Settings.
              </FieldDescription>
            ) : null}
            {selected && selected.priceCents > 0 ? (
              <p role="status" className="text-sm">
                {formatCents(selected.priceCents)} is yours to settle with this
                guest. The app won&apos;t charge them or include it in your
                payout.
              </p>
            ) : null}
          </FieldSet>
        </>
      }
      submitLabel="Add guest"
      submitDisabled={!selected}
      busy={busy}
      onSubmit={handleSubmit}
    />
  )
}
