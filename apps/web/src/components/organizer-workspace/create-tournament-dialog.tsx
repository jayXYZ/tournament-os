import { useState } from 'react'
import { useMutation } from 'convex/react'
import { ChevronDown, ListTree, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { phaseDrafts } from '@paper-pairings/shared/draft'
import {
  createDefaultTournamentCreationPhase,
  toTournamentCreationPhasePayload,
} from '@paper-pairings/shared/tournament-creation-utils'
import { DecklistPolicyField } from './decklist-policy'
import { CreationForm } from './creation-form'
import { useOrganization } from './organization-context'
import type {
  CompetitiveFormat,
  TournamentCreationPhaseForm,
} from '@paper-pairings/shared/tournament-creation-utils'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FormEvent } from 'react'
import type { TournamentBasicsValue } from '@/components/tournaments'
import { initialVenue } from '@/components/tournaments/venue-fields'
import {
  KeepRunningDescription,
  TournamentBasicsFields,
} from '@/components/tournaments'
import { TournamentPhaseEditor } from '@/components/tournaments/tournament-phase-editor'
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  editedTimestamp,
  venueDay,
  venueDayTimestamp,
  venueInput,
} from '@/lib/venue-time'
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
    onDemand: false,
    day: convention ? venueDay(convention.startDate, convention.timeZone) : '',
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
    const { startDateTime, day, venue, timeZone, ...fields } = next
    // Record edits as they happen. A later parent update can happen to
    // match the draft without making the child inherit again.
    const changedStart = startDateTime !== basics.startDateTime
    const changedDay = day !== basics.day
    setDraft({
      ...draft,
      ...fields,
      ...(changedStart && { startDateTime }),
      ...(changedDay && { day }),
      ...((changedStart ||
        changedDay ||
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
  const [repeats, setRepeats] = useState(true)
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
    setRepeats(true)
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
    const onDemand = basics.onDemand && !registrationOnly
    await run(async () => {
      const details = {
        name: basics.name,
        startDate: onDemand
          ? venueDayTimestamp(basics.day, basics.timeZone)
          : editedTimestamp(
              basics.startDateTime,
              basics.timeZone,
              draft.startDateTime === undefined
                ? convention?.startDate
                : undefined,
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
          ...(onDemand && { onDemand, repeats }),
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
          disabled={conventionId === undefined && !selectedOrganizationId}
        >
          <Plus data-icon="inline-start" />
          {conventionId !== undefined
            ? 'Create event'
            : 'Create new tournament'}
        </Button>
      </DialogTrigger>
      <CreationForm
        title={
          registrationOnly ? 'Create registration event' : 'Create tournament'
        }
        description={
          convention
            ? 'The start and venue follow the convention until you change them.'
            : 'Save a draft now. Publish from Settings when you’re ready.'
        }
        busy={busy}
        disabled={disabled}
        onSubmit={handleSubmit}
      >
        <FieldGroup className="gap-5">
          {!conventionId && (
            <RadioGroup
              aria-label="Event type"
              value={registrationOnly ? 'roster' : 'competition'}
              onValueChange={(value) => setRegistrationOnly(value === 'roster')}
              disabled={disabled}
              className="grid-cols-1 min-[520px]:grid-cols-2"
            >
              <FieldLabel htmlFor="tournament-competition">
                <Field orientation="horizontal">
                  <RadioGroupItem
                    id="tournament-competition"
                    aria-label="Tournament"
                    aria-describedby="competition-description"
                    value="competition"
                  />
                  <FieldContent>
                    Tournament
                    <FieldDescription id="competition-description">
                      Pairings, results and standings
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
              <FieldLabel htmlFor="registration-only">
                <Field orientation="horizontal">
                  <RadioGroupItem
                    id="registration-only"
                    aria-label="Registration only"
                    aria-describedby="roster-description"
                    value="roster"
                  />
                  <FieldContent>
                    Registration only
                    <FieldDescription id="roster-description">
                      Free sign-up and roster download
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            </RadioGroup>
          )}
          {registrationOnly && (
            <FieldDescription role="status">
              You can’t add rounds or standings after creating a
              registration-only event.
            </FieldDescription>
          )}
          <TournamentBasicsFields
            organizationId={
              convention?.organizationId ?? selectedOrganizationId
            }
            allowOnDemand={!registrationOnly}
            current={current}
            disabled={disabled}
            idPrefix="tournament"
            competition={
              registrationOnly ? undefined : { format, onChange: setFormat }
            }
            value={basics}
            onChange={changeBasics}
          />
          {!registrationOnly && basics.onDemand && (
            <Field orientation="horizontal" data-disabled={disabled}>
              <Checkbox
                id="tournament-keep-running"
                checked={repeats}
                onCheckedChange={(checked) => setRepeats(checked === true)}
                disabled={disabled}
              />
              <FieldContent>
                <FieldLabel htmlFor="tournament-keep-running">
                  Keep running
                </FieldLabel>
                <KeepRunningDescription />
              </FieldContent>
            </Field>
          )}

          {!registrationOnly && (
            <>
              <details
                className="group/phases rounded-lg border"
                onInvalidCapture={(event) => {
                  event.currentTarget.open = true
                }}
              >
                <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3 hover:bg-muted/50 focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
                  <ListTree
                    className="size-5 shrink-0 text-iris-11"
                    aria-hidden
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium">Rounds and playoffs</span>
                    <span className="text-muted-foreground">
                      {phases
                        .map((phase, index) =>
                          phaseSummary(phase, index, phases, format),
                        )
                        .join(' → ')}
                    </span>
                  </span>
                  <ChevronDown
                    className="size-4 shrink-0 group-open/phases:rotate-180"
                    aria-hidden
                  />
                </summary>
                <div className="px-3 pb-3">
                  <TournamentPhaseEditor
                    disabled={disabled}
                    format={format}
                    phases={phases}
                    onChange={setPhases}
                  />
                </div>
              </details>
              <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                  </FieldContent>
                </Field>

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
                    </FieldContent>
                  </Field>
                ) : null}
              </FieldGroup>
              {decklistRequired && (
                <FieldDescription>
                  Missing lists won’t block play. Submissions close at the start
                  of play. Visitors can see lists after the event. Change
                  sharing and deadlines in Settings.
                </FieldDescription>
              )}
              {decklistRequired ? (
                <DecklistPolicyField
                  format={format}
                  checked={enforce}
                  disabled={disabled}
                  onChange={setEnforce}
                />
              ) : null}
            </>
          )}

          {conventionId === undefined && !selectedOrganizationId && (
            <FieldDescription>
              Create or select an organization before creating tournaments.
            </FieldDescription>
          )}
        </FieldGroup>
      </CreationForm>
    </Dialog>
  )
}

function phaseSummary(
  phase: TournamentCreationPhaseForm,
  index: number,
  phases: Array<TournamentCreationPhaseForm>,
  format: CompetitiveFormat,
) {
  const match = `Best of ${phase.bestOf}`
  const drafts = phaseDrafts(
    { format },
    { phaseOrder: index + 1, keepDecks: phase.keepDecks },
  )
  const draft = drafts ? 'Draft · ' : ''
  if (phase.phaseType === 'single_elimination')
    return `${draft}Single elimination · ${match}`

  const rounds =
    phase.phaseRoundMode === 'dynamic'
      ? 'Dynamic rounds'
      : `${phase.phaseTotalRounds} ${phase.phaseTotalRounds === '1' ? 'round' : 'rounds'}`
  const parts = [`${draft}Swiss`, rounds, match]
  if (phase.playerMeeting && !drafts) parts.push('Player meeting')
  if (index < phases.length - 1) {
    if (phase.phaseCutoffKind === 'top_X_players')
      parts.push(`Top ${phase.phaseCutoffValue}`)
    if (phase.phaseCutoffKind === 'X_points_or_more')
      parts.push(`${phase.phaseCutoffValue}+ points`)
  }
  return parts.join(' · ')
}
