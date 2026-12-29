import { useState } from 'react'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useStableQuery } from '@paper-pairings/core'
import { isConventionLocked } from './is-convention-locked'
import type { FormEvent } from 'react'
import type { FunctionReturnType } from 'convex/server'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  formatAdmissionWindow,
  formatSaleWindow,
} from '@/components/conventions/convention-display'
import {
  FeePreviewPanel,
  StripeOnboardingNotice,
  useFeePreview,
} from '@/components/organizer-workspace/paid-event/fee-preview'
import {
  parseDollarsToCents,
  toDollarsValue,
} from '@/components/organizer-workspace/paid-event/money'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { editedTimestamp, venueInput } from '@/lib/venue-time'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'
import { formatCents } from '@/lib/money'

type OrganizerTicketType = FunctionReturnType<
  typeof api.conventions.ticketTypes.listTicketTypesForOrganizer
>[number]

// The convention's passes (ADR 0004): each ticket type composes a price, a
// per-type capacity, an admission window, a sale window, and the child
// events it comps. This card lists them and hosts the add/edit dialog.
export function TicketTypesCard({
  convention,
}: {
  convention: Doc<'conventions'>
}) {
  const locked = isConventionLocked(convention)
  // New types are only mintable before the convention starts
  // (createTicketType, ADR 0004); editing existing ones — sale windows
  // included — stays open for the whole live run, so only the add button
  // goes away. The server stays authoritative; this keeps the card from
  // offering a dialog whose submit it would refuse.
  const now = useClientClock()
  const started = now >= convention.startDate
  const ticketTypes = useStableQuery(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId: convention._id, now },
  )
  const deleteTicketType = useMutation(
    api.conventions.ticketTypes.deleteTicketType,
  )
  const [editing, setEditing] = useState<OrganizerTicketType | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tickets</CardTitle>
        <CardDescription>
          {locked
            ? 'Ticket settings are locked once the convention is over.'
            : 'Set the price, capacity, admission times and included events for each pass. Sales close at the admission end time or, if unset, the convention end time. You can set an earlier sales cutoff.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {ticketTypes === undefined ? (
          <Skeleton className="h-24" />
        ) : (
          ticketTypes.map((ticketType) => (
            <div
              key={ticketType._id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{ticketType.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {ticketType.priceCents > 0
                      ? formatCents(ticketType.priceCents)
                      : 'Free'}
                  </span>
                  {ticketType.onSale ? (
                    <Badge variant="outline">On sale</Badge>
                  ) : (
                    <Badge variant="secondary">Not on sale</Badge>
                  )}
                  {ticketType.priceLocked ? (
                    <Badge variant="secondary">Price locked</Badge>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {ticketType.confirmedCount}
                  {ticketType.capacity !== undefined
                    ? ` / ${ticketType.capacity}`
                    : ''}{' '}
                  registered
                  {ticketType.includedTournamentIds.length > 0
                    ? ` · includes ${ticketType.includedTournamentIds.length} ${
                        ticketType.includedTournamentIds.length === 1
                          ? 'event'
                          : 'events'
                      }`
                    : ''}
                </p>
                <p className="text-sm text-muted-foreground">
                  Admission ·{' '}
                  {formatAdmissionWindow(
                    ticketType.admissionStartDate,
                    ticketType.admissionEndDate,
                    convention.timeZone,
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  Sales ·{' '}
                  {formatSaleWindow(
                    ticketType.saleStartDate,
                    ticketType.saleEndDate ??
                      ticketType.admissionEndDate ??
                      convention.endDate,
                    convention.timeZone,
                  )}
                </p>
              </div>
              {locked ? null : (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditing(ticketType)
                      setDialogOpen(true)
                    }}
                  >
                    <Pencil data-icon="inline-start" />
                    Edit
                  </Button>
                  <ConfirmActionDialog
                    trigger={
                      <Button type="button" variant="outline" size="sm">
                        <Trash2 data-icon="inline-start" />
                        Delete
                      </Button>
                    }
                    icon={<Trash2 />}
                    title={`Delete ${ticketType.name}?`}
                    description="A ticket type can only be deleted while nothing references it — once anyone has registered or paid, end its sale instead."
                    actionLabel="Delete"
                    failureMessage="Could not delete ticket type."
                    onConfirm={async () => {
                      await deleteTicketType({ ticketTypeId: ticketType._id })
                      toast.success('Ticket type deleted.')
                    }}
                  />
                </div>
              )}
            </div>
          ))
        )}
        {locked ? null : started ? (
          <p className="text-sm text-muted-foreground">
            New ticket types can’t be added once the convention has started.
            Existing tickets stay editable.
          </p>
        ) : (
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
            >
              <Plus data-icon="inline-start" />
              Add ticket type
            </Button>
          </div>
        )}
        {dialogOpen ? (
          <TicketTypeDialog
            key={editing?._id ?? 'new'}
            convention={convention}
            ticketType={editing}
            onClose={() => setDialogOpen(false)}
          />
        ) : null}
      </CardContent>
    </Card>
  )
}

function TicketTypeDialog({
  convention,
  ticketType,
  onClose,
}: {
  convention: Doc<'conventions'>
  ticketType: OrganizerTicketType | null
  onClose: () => void
}) {
  const createTicketType = useMutation(
    api.conventions.ticketTypes.createTicketType,
  )
  const updateTicketType = useMutation(
    api.conventions.ticketTypes.updateTicketType,
  )
  const paymentSettings = useQuery(
    api.payments.connect.getOrganizationPaymentSettings,
    { organizationId: convention.organizationId },
  )
  const { results: childEvents } = usePaginatedQuery(
    api.conventions.events.listChildEvents,
    { conventionId: convention._id },
    { initialNumItems: 100 },
  )
  const { busy, run } = useBusyAction()

  const [name, setName] = useState(ticketType?.name ?? '')
  const [description, setDescription] = useState(ticketType?.description ?? '')
  const [price, setPrice] = useState(toDollarsValue(ticketType?.priceCents))
  const [capacity, setCapacity] = useState(
    ticketType?.capacity !== undefined ? String(ticketType.capacity) : '',
  )
  const [admissionStart, setAdmissionStart] = useState(
    ticketType?.admissionStartDate !== undefined
      ? venueInput(ticketType.admissionStartDate, convention.timeZone)
      : '',
  )
  const [admissionEnd, setAdmissionEnd] = useState(
    ticketType?.admissionEndDate !== undefined
      ? venueInput(ticketType.admissionEndDate, convention.timeZone)
      : '',
  )
  const [saleStart, setSaleStart] = useState(
    ticketType?.saleStartDate !== undefined
      ? venueInput(ticketType.saleStartDate, convention.timeZone)
      : '',
  )
  const [saleEnd, setSaleEnd] = useState(
    ticketType?.saleEndDate !== undefined
      ? venueInput(ticketType.saleEndDate, convention.timeZone)
      : '',
  )
  const [includedIds, setIncludedIds] = useState<Set<Id<'tournaments'>>>(
    () => new Set(ticketType?.includedTournamentIds ?? []),
  )

  const payoutsReady = paymentSettings?.connection?.payoutsReady ?? false
  const priceLocked = ticketType?.priceLocked ?? false
  const draftCents = parseDollarsToCents(price)
  const preview = useFeePreview(draftCents)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      if (Number.isNaN(draftCents)) {
        throw new Error('Enter a valid ticket price.')
      }
      const inputs = {
        name,
        description: description === '' ? undefined : description,
        priceCents: draftCents,
        capacity: capacity === '' ? undefined : Number.parseInt(capacity, 10),
        admissionStartDate: admissionStart
          ? editedTimestamp(
              admissionStart,
              convention.timeZone,
              ticketType?.admissionStartDate,
            )
          : undefined,
        admissionEndDate: admissionEnd
          ? editedTimestamp(
              admissionEnd,
              convention.timeZone,
              ticketType?.admissionEndDate,
            )
          : undefined,
        saleStartDate: saleStart
          ? editedTimestamp(
              saleStart,
              convention.timeZone,
              ticketType?.saleStartDate,
            )
          : undefined,
        saleEndDate: saleEnd
          ? editedTimestamp(
              saleEnd,
              convention.timeZone,
              ticketType?.saleEndDate,
            )
          : undefined,
        includedTournamentIds: [...includedIds],
      }
      if (ticketType) {
        await updateTicketType({ ticketTypeId: ticketType._id, ...inputs })
      } else {
        await createTicketType({ conventionId: convention._id, ...inputs })
      }
      toast.success(ticketType ? 'Ticket type saved.' : 'Ticket type added.')
      onClose()
    }, 'Could not save the ticket type.')
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {ticketType ? `Edit ${ticketType.name}` : 'Add ticket type'}
          </DialogTitle>
          <DialogDescription>
            A pass covers events that start within its admission window. Leave
            both bounds blank for all event dates. Unless you set an earlier
            cutoff, sales close at the admission end time or, if unset, the
            convention end time.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ticket-type-name">Name</FieldLabel>
                <Input
                  id="ticket-type-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ticket-type-price">Price (USD)</FieldLabel>
                <Input
                  id="ticket-type-price"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  disabled={priceLocked}
                />
                <FieldDescription>
                  {priceLocked
                    ? 'Locked — someone has already paid for this ticket.'
                    : 'Leave empty for a free ticket.'}
                </FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="ticket-type-description">
                Description
              </FieldLabel>
              <Input
                id="ticket-type-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Optional"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ticket-type-capacity">Capacity</FieldLabel>
                <Input
                  id="ticket-type-capacity"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  value={capacity}
                  onChange={(event) => setCapacity(event.target.value)}
                  placeholder="No limit"
                />
                <FieldDescription>
                  Within the convention’s overall badge capacity.
                </FieldDescription>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ticket-type-admission-start">
                  Admits from ({convention.timeZone})
                </FieldLabel>
                <Input
                  id="ticket-type-admission-start"
                  type="datetime-local"
                  value={admissionStart}
                  onChange={(event) => setAdmissionStart(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="ticket-type-admission-end">
                  Admits until ({convention.timeZone})
                </FieldLabel>
                <Input
                  id="ticket-type-admission-end"
                  type="datetime-local"
                  value={admissionEnd}
                  onChange={(event) => setAdmissionEnd(event.target.value)}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ticket-type-sale-start">
                  Sale starts ({convention.timeZone})
                </FieldLabel>
                <Input
                  id="ticket-type-sale-start"
                  type="datetime-local"
                  value={saleStart}
                  onChange={(event) => setSaleStart(event.target.value)}
                />
                <FieldDescription>
                  Leave blank to start sales at publication.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ticket-type-sale-end">
                  Sale ends ({convention.timeZone})
                </FieldLabel>
                <Input
                  id="ticket-type-sale-end"
                  type="datetime-local"
                  value={saleEnd}
                  onChange={(event) => setSaleEnd(event.target.value)}
                />
                <FieldDescription>
                  Leave blank to close sales at the exact admission end time. If
                  admission has no end time, sales close when the convention
                  ends.
                </FieldDescription>
              </Field>
            </div>
            {childEvents.length > 0 ? (
              <Field>
                <FieldLabel>Included events</FieldLabel>
                <FieldDescription>
                  Holders of this ticket register for these events free. An
                  on-demand event that keeps running also includes every event
                  it opens after it.
                </FieldDescription>
                <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-md border p-3">
                  {childEvents.map((child) => (
                    <label
                      key={child._id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={includedIds.has(child._id)}
                        onCheckedChange={(checked) => {
                          setIncludedIds((current) => {
                            const next = new Set(current)
                            if (checked === true) {
                              next.add(child._id)
                            } else {
                              next.delete(child._id)
                            }
                            return next
                          })
                        }}
                      />
                      {child.name}
                    </label>
                  ))}
                </div>
              </Field>
            ) : null}

            {paymentSettings !== undefined &&
            !payoutsReady &&
            draftCents > 0 &&
            !priceLocked ? (
              <StripeOnboardingNotice
                organizationId={convention.organizationId}
                canManage={paymentSettings.canManage}
                hasConnection={Boolean(paymentSettings.connection)}
                chargingPhrase="for tickets"
              />
            ) : null}

            <FeePreviewPanel
              preview={preview}
              payersLabel="Attendees"
              paidOutLabel="ticket"
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                {ticketType ? 'Save ticket type' : 'Add ticket type'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  )
}
