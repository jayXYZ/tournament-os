import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  competitiveFormats,
  createDefaultTournamentCreationPhase,
  toTournamentCreationPhasePayload,
} from '@paper-pairings/shared/tournament-creation-utils'
import { DecklistPolicyField } from './decklist-policy'
import { useOrganization } from './organization-context'
import type {
  CompetitiveFormat,
  TournamentCreationPhaseForm,
} from '@paper-pairings/shared/tournament-creation-utils'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FormEvent } from 'react'
import type { TournamentBasicsValue } from '@/components/tournaments'
import { initialVenue } from '@/components/tournaments/venue-fields'
import { TournamentBasicsFields } from '@/components/tournaments'
import { TournamentPhaseEditor } from '@/components/tournaments/tournament-phase-editor'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { editedTimestamp, venueInput } from '@/lib/venue-time'
import { useBusyAction } from '@/hooks/use-busy-action'

// With a `conventionId`, the dialog creates the tournament as a child of
// that convention (api.conventions.events.createTournamentForConvention):
// the organization comes from the convention, and the test-event flag
// follows the convention's own, so the checkbox is hidden.
export function CreateTournamentDialog({
  convention,
}: {
  convention?: Doc<'conventions'>
}) {
  const conventionId = convention?._id
  const defaults: TournamentBasicsValue = {
    name: '',
    playerCapacity: '32',
    ...initialVenue(convention),
    startDateTime: convention
      ? venueInput(convention.startDate, convention.timeZone)
      : '',
  }
  const { selectedOrganizationId } = useOrganization()
  const createTournament = useMutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
  )
  const createRegistrationEvent = useMutation(
    api.tournaments.lifecycle.createRegistrationEvent,
  )
  const createForConvention = useMutation(
    api.conventions.events.createTournamentForConvention,
  )

  const [open, setOpen] = useState(false)
  const { busy, run } = useBusyAction()
  const [draft, setDraft] = useState<
    Partial<TournamentBasicsValue> & { address?: Doc<'venues'>['address'] }
  >({})
  const { address, ...edits } = draft
  const basics = { ...defaults, ...edits }
  const current =
    basics.venue === convention?.venueId ? convention.venue : address

  // A live convention reschedule should refresh an untouched start without
  // closing the dialog or replacing an organizer's override.
  function changeBasics(next: TournamentBasicsValue) {
    const { startDateTime, venue, timeZone, ...fields } = next
    // Record edits as they happen. A later parent update can happen to
    // match the draft without making the child inherit again.
    const changedStart = startDateTime !== basics.startDateTime
    setDraft({
      ...draft,
      ...fields,
      ...(changedStart && { startDateTime }),
      ...((changedStart ||
        venue !== basics.venue ||
        timeZone !== basics.timeZone) && {
        venue,
        timeZone,
        // Keep the fallback label for an inherited venue outside the
        // loaded page only while the same venue is selected.
        address: venue === basics.venue ? current : undefined,
      }),
    })
  }

  const [format, setFormat] = useState<CompetitiveFormat>('standard')
  const [registrationOnly, setRegistrationOnly] = useState(false)
  const [enforce, setEnforce] = useState(true)
  const [decklistRequired, setDecklistRequired] = useState(false)
  const [isTestEvent, setIsTestEvent] = useState(false)
  const [phases, setPhases] = useState<Array<TournamentCreationPhaseForm>>([
    createDefaultTournamentCreationPhase('phase-1'),
  ])

  const disabled =
    (conventionId === undefined && !selectedOrganizationId) || busy

  function resetForm() {
    setDraft({})
    setRegistrationOnly(false)
    setFormat('standard')
    setDecklistRequired(false)
    setEnforce(true)
    setIsTestEvent(false)
    setPhases([createDefaultTournamentCreationPhase('phase-1')])
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (conventionId === undefined && !selectedOrganizationId) {
      return
    }

    const failureMessage = registrationOnly
      ? 'Could not create registration event.'
      : 'Could not create tournament.'
    await run(async () => {
      const details = {
        name: basics.name,
        startDate: editedTimestamp(
          basics.startDateTime,
          basics.timeZone,
          draft.startDateTime === undefined ? convention?.startDate : undefined,
          convention?.timeZone,
        ),
        timeZone: basics.timeZone,
        venue: basics.venue,
        playerCapacity: Number.parseInt(basics.playerCapacity, 10),
      }
      if (!conventionId && registrationOnly) {
        await createRegistrationEvent({
          organizationId: selectedOrganizationId!,
          ...details,
        })
      } else {
        const shared = {
          ...details,
          format,
          decklistRequired,
          enforceDecklistLegality: decklistRequired ? enforce : true,
          phases: toTournamentCreationPhasePayload(phases),
        }
        if (conventionId !== undefined) {
          await createForConvention({ conventionId, ...shared })
        } else {
          await createTournament({
            organizationId: selectedOrganizationId!,
            isTestEvent,
            ...shared,
          })
        }
      }
      resetForm()
      setOpen(false)
      toast.success(
        registrationOnly
          ? 'Registration event created.'
          : 'Tournament created.',
      )
    }, failureMessage)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          disabled={conventionId === undefined && !selectedOrganizationId}
        >
          <Plus data-icon="inline-start" />
          {conventionId !== undefined
            ? 'Create event'
            : 'Create new tournament'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              {registrationOnly
                ? 'Create registration event'
                : 'Create tournament'}
            </DialogTitle>
            <DialogDescription>
              {convention
                ? 'The venue and start come from the convention. You can change either for this event.'
                : registrationOnly
                  ? 'Collect a standalone roster. Publish when you’re ready to accept registrations.'
                  : 'Add the tournament details, Swiss rounds, and an optional single-elimination playoff.'}
            </DialogDescription>
          </DialogHeader>

          <FieldGroup>
            {!conventionId && (
              <Field orientation="horizontal" data-disabled={disabled}>
                <Checkbox
                  id="registration-only"
                  checked={registrationOnly}
                  onCheckedChange={(checked) =>
                    setRegistrationOnly(checked === true)
                  }
                  disabled={disabled}
                />
                <FieldContent>
                  <FieldLabel htmlFor="registration-only">
                    Registration only
                  </FieldLabel>
                  <FieldDescription>
                    Free sign-up with a downloadable roster. No rounds or
                    standings. You can’t change this choice later.
                  </FieldDescription>
                </FieldContent>
              </Field>
            )}
            <TournamentBasicsFields
              organizationId={
                convention?.organizationId ?? selectedOrganizationId
              }
              current={current}
              disabled={disabled}
              idPrefix="tournament"
              value={basics}
              onChange={changeBasics}
            />

            {!registrationOnly && (
              <>
                <Field>
                  <FieldLabel htmlFor="tournament-format">Format</FieldLabel>
                  <Select
                    value={format}
                    onValueChange={(value) =>
                      setFormat(value as CompetitiveFormat)
                    }
                    disabled={disabled}
                  >
                    <SelectTrigger
                      id="tournament-format"
                      className="w-full capitalize"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {competitiveFormats.map((tournamentFormat) => (
                          <SelectItem
                            key={tournamentFormat}
                            value={tournamentFormat}
                            className="capitalize"
                          >
                            {tournamentFormat}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field orientation="horizontal" data-disabled={disabled}>
                  <Checkbox
                    id="tournament-decklist-required"
                    checked={decklistRequired}
                    onCheckedChange={(checked) =>
                      setDecklistRequired(checked === true)
                    }
                    disabled={disabled}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="tournament-decklist-required">
                      Collect decklists
                    </FieldLabel>
                    <FieldDescription>
                      Missing lists never block play. Submissions close when
                      play starts. By default, event page visitors can see lists
                      at tournament completion. Change sharing or set an earlier
                      deadline in tournament settings.
                    </FieldDescription>
                  </FieldContent>
                </Field>

                {decklistRequired ? (
                  <DecklistPolicyField
                    format={format}
                    checked={enforce}
                    disabled={disabled}
                    onChange={setEnforce}
                  />
                ) : null}
                {conventionId === undefined ? (
                  <Field orientation="horizontal" data-disabled={disabled}>
                    <Checkbox
                      id="tournament-test-event"
                      checked={isTestEvent}
                      onCheckedChange={(checked) =>
                        setIsTestEvent(checked === true)
                      }
                      disabled={disabled}
                    />
                    <FieldContent>
                      <FieldLabel htmlFor="tournament-test-event">
                        Mark as test event
                      </FieldLabel>
                      <FieldDescription>
                        Use this for practice or setup testing.
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                ) : null}

                <TournamentPhaseEditor
                  disabled={disabled}
                  phases={phases}
                  onChange={setPhases}
                />
              </>
            )}

            {conventionId === undefined && !selectedOrganizationId && (
              <FieldDescription>
                Create or select an organization before creating tournaments.
              </FieldDescription>
            )}
          </FieldGroup>

          <DialogFooter>
            <Button type="submit" disabled={disabled}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
