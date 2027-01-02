import { useRef, useState } from 'react'
import { useMutation } from 'convex/react'
import { UserRoundPlus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useStableQuery } from '@paper-pairings/core'
import type { FormEvent } from 'react'
import type { ManagedConvention } from '@/components/organizer-workspace/managed-event'
import { formatAdmissionWindow } from '@/components/conventions/convention-display'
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
  convention: ManagedConvention | undefined
}) {
  const addGuestBadge = useMutation(api.conventions.registrations.addGuestBadge)
  const [open, setOpen] = useState(false)
  const [displayName, setDisplayName] = useState('')
  // The ticket as the organizer chose it, price included. If it goes
  // unavailable or its price changes, it has to be chosen again, so nobody is
  // added on a ticket or fee that changed while a name was being typed.
  const [chosen, setChosen] = useState<
    { id: string; priceCents: number } | 'none' | null
  >(null)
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
  // Null until the tickets first load, when a sole ticket is chosen for them.
  if (available && chosen === null) {
    setChosen(
      available.length === 1
        ? { id: available[0]._id, priceCents: available[0].priceCents }
        : 'none',
    )
  }
  const selected =
    chosen === null || chosen === 'none'
      ? undefined
      : available?.find(
          (type) =>
            type._id === chosen.id && type.priceCents === chosen.priceCents,
        )

  // Checked again at submit: the convention can fill or end while the form is
  // open.
  const closed =
    convention?.lifecycle !== 'registration'
      ? 'This convention is not open for registration.'
      : convention.confirmedRegistrationCount >= convention.playerCapacity
        ? 'This convention is sold out.'
        : null

  // Quiet from submission until the dialog has faded out: the guest being
  // added may be the one taking the last place.
  const problem =
    busy || !open
      ? null
      : (closed ??
        (available?.length === 0
          ? 'No ticket is on sale with room left. Check sale dates and capacity in Settings.'
          : available && chosen !== 'none' && !selected
            ? 'That ticket changed or is no longer available. Choose a ticket again.'
            : null))

  function choose(id: string) {
    const type = available?.find((candidate) => candidate._id === id)
    if (type) setChosen({ id, priceCents: type.priceCents })
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!convention || closed || !selected || submitting.current) {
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
      setChosen(null)
      setOpen(false)
    }, 'Could not add guest.')
    submitting.current = false
  }

  return (
    <EnrollmentDialog
      open={open}
      onOpenChange={(next) => {
        setChosen(null)
        setOpen(next)
      }}
      trigger={
        <Button type="button" variant="outline" disabled={closed !== null}>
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
            {!convention || ticketTypes === undefined ? (
              <Skeleton className="h-10" />
            ) : (
              <RadioGroup
                aria-label="Ticket"
                value={selected?._id ?? ''}
                onValueChange={choose}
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
                      className="flex-col items-start gap-0.5 font-normal"
                    >
                      <span>
                        {type.name} ·{' '}
                        {type.priceCents > 0
                          ? formatCents(type.priceCents)
                          : 'Free'}
                        {type.unavailable ? ` · ${type.unavailable}` : ''}
                      </span>
                      <span
                        className={
                          type.unavailable ? undefined : 'text-muted-foreground'
                        }
                      >
                        {type.description ? (
                          <span className="block">{type.description}</span>
                        ) : null}
                        Admission ·{' '}
                        {formatAdmissionWindow(
                          type.admissionStartDate,
                          type.admissionEndDate,
                          convention.timeZone,
                        )}
                      </span>
                    </FieldLabel>
                  </Field>
                ))}
              </RadioGroup>
            )}
            {problem ? (
              <p role="status" className="text-sm">
                {problem}
              </p>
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
      submitDisabled={closed !== null || !selected}
      busy={busy}
      onSubmit={handleSubmit}
    />
  )
}
