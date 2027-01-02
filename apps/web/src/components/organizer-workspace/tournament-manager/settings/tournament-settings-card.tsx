import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  DEFAULT_CHECK_IN_MINUTES,
  unstartedOnDemandHours,
} from '@paper-pairings/shared/event-start'
import { DecklistPolicyField } from '../../decklist-policy'
import { isPreStartLocked } from './is-pre-start-locked'
import { PublicationFields } from './publication-fields'
import { PublishTournamentButton } from './publish-tournament-button'
import { VisibilitySelect } from './visibility-select'
import type { PublicationDraft } from './publication-fields'
import type { FormEvent } from 'react'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type { TournamentBasicsValue } from '@/components/tournaments'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { SectionHeader } from '@/components/shared/section-header'
import {
  RegistrationClosesField,
  TournamentBasicsFields,
} from '@/components/tournaments'
import { conventionZoneLock } from '@/components/tournaments/venue-fields'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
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
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import {
  editedHours,
  editedTimestamp,
  venueHours,
  venueInput,
  venueTimestamp,
} from '@/lib/venue-time'
import { useBusyAction } from '@/hooks/use-busy-action'

export function TournamentSettingsCard({
  tournament,
}: {
  tournament: ManagedTournament
}) {
  // Starting play elsewhere closes this form's draft. A
  // rewind must reopen the saved settings, including the actual collection and
  // sharing choices.
  const locked = isPreStartLocked(tournament)
  return (
    <SettingsForm
      key={`${tournament._id}-${locked}`}
      tournament={tournament}
      locked={locked}
    />
  )
}

function SettingsForm({
  tournament,
  locked,
}: {
  tournament: ManagedTournament
  locked: boolean
}) {
  const updateTournamentSetup = useMutation(
    api.tournaments.lifecycle.updateTournamentSetup,
  )

  // A wall time and its zone are one edit. Untouched fields follow the
  // subscription and never overwrite another organizer's changes on save.
  const [draft, setDraft] = useState<Partial<TournamentBasicsValue>>({})
  const waiting = unstartedOnDemandHours(tournament)
  const saved = {
    name: tournament.name,
    playerCapacity: String(tournament.playerCapacity),
    startDateTime: waiting
      ? ''
      : venueInput(tournament.startDate, tournament.timeZone),
    onDemand: waiting !== null,
    ...(waiting
      ? venueHours(waiting, tournament.timeZone)
      : { day: '', opens: '', lastStart: '' }),
    timeZone: tournament.timeZone,
    venue: tournament.venueId ?? null,
  }
  const basics = { ...saved, ...draft }
  function editBasics(next: TournamentBasicsValue) {
    setDraft({
      ...(next.venue !== saved.venue && {
        venue: next.venue,
        timeZone: next.timeZone,
      }),
      ...(next.name !== saved.name && { name: next.name }),
      ...(next.playerCapacity !== saved.playerCapacity && {
        playerCapacity: next.playerCapacity,
      }),
      ...((next.timeZone !== saved.timeZone ||
        next.startDateTime !== saved.startDateTime ||
        next.day !== saved.day ||
        next.opens !== saved.opens ||
        next.lastStart !== saved.lastStart) && {
        timeZone: next.timeZone,
        startDateTime: next.startDateTime,
        day: next.day,
        opens: next.opens,
        lastStart: next.lastStart,
      }),
    })
  }
  // Someone may attach the event to a convention while this form holds a new
  // zone. The venue came with that zone, so both go back for good. The notice
  // stays until the organizer saves.
  const [dropped, setDropped] = useState(false)
  if (tournament.conventionId && basics.timeZone !== tournament.timeZone) {
    editBasics({ ...basics, venue: saved.venue, timeZone: saved.timeZone })
    setDropped(true)
  }
  const [formatChange, setFormat] = useState<CompetitiveFormat>()
  const format = formatChange ?? tournament.format
  const [enforce, setEnforce] = useState<boolean>()
  // Leave untouched collection settings out of unrelated saves, so another
  // organizer's deadline change survives an open settings form.
  const [publication, setPublication] = useState<PublicationDraft>({})
  const [collect, setCollect] = useState<boolean>()
  const decklistRequired = collect ?? tournament.decklistRequired
  const [deadline, setDeadline] = useState<string>()
  const savedDeadline =
    tournament.decklistDeadline === undefined
      ? ''
      : venueInput(tournament.decklistDeadline, basics.timeZone)
  const [closes, setCloses] = useState<string>()
  const savedCloses =
    tournament.registrationClosesAt === undefined
      ? ''
      : venueInput(tournament.registrationClosesAt, basics.timeZone)
  const [inviteOnly, setInviteOnly] = useState<boolean>()
  const [automaticWaitlist, setAutomaticWaitlist] = useState<boolean>()
  const [checkInMinutes, setCheckInMinutes] = useState<string>()
  const [registrationRequiresApproval, setRegistrationRequiresApproval] =
    useState<boolean>()
  const { busy, run } = useBusyAction()

  const registrationOnly = tournament.format === 'registration only'
  type Fields = NonNullable<ManagedTournament['registrationFields']>
  const [change, setChange] = useState<{
    expected: Fields | null
    next: Fields
  }>()
  const editable =
    tournament.lifecycle === 'setup' &&
    tournament.confirmedRegistrationCount === 0
  const fields = (editable ? change?.next : undefined) ??
    tournament.registrationFields ?? { publisher: 'off', eligibility: 'off' }
  const disabled = locked || busy
  // Publishing uses the saved settings, and these take effect with it.
  const unsaved =
    editable && change
      ? 'registration fields'
      : tournament.lifecycle === 'setup' &&
          (closes ?? savedCloses) !== savedCloses
        ? 'the registration closing time'
        : null

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const failureMessage = registrationOnly
      ? 'Could not save event settings.'
      : 'Could not save tournament settings.'
    await run(async () => {
      await updateTournamentSetup({
        tournamentId: tournament._id,
        name: draft.name,
        // A live change can move the saved zone even when the draft venue
        // originally shared it. Resolve the start the organizer actually sees.
        ...(draft.timeZone !== undefined && {
          venue: draft.venue,
          timeZone: basics.timeZone,
        }),
        ...(draft.timeZone !== undefined &&
          (waiting
            ? // A venue in the same zone leaves the hours out.
              (draft.day !== undefined ||
                basics.timeZone !== tournament.timeZone) && {
                onDemand: editedHours(
                  basics,
                  basics.timeZone,
                  waiting,
                  tournament.timeZone,
                ),
              }
            : {
                startDate: editedTimestamp(
                  basics.startDateTime,
                  basics.timeZone,
                  tournament.startDate,
                  tournament.timeZone,
                ),
              })),
        playerCapacity:
          draft.playerCapacity === undefined
            ? undefined
            : Number.parseInt(draft.playerCapacity, 10),
        format: formatChange,
        enforceDecklistLegality: decklistRequired ? enforce : undefined,
        decklistRequired: collect,
        pairingsAudience: publication.pairingsAudience,
        standingsAudience: publication.standingsAudience,
        reviewStandings: publication.reviewStandings,
        decklistPublication: decklistRequired
          ? publication.decklistPublication
          : undefined,
        decklistAudience:
          decklistRequired && publication.decklistPublication !== 'private'
            ? publication.decklistAudience
            : undefined,
        decklistDeadline:
          !decklistRequired || deadline === undefined
            ? undefined
            : deadline
              ? venueTimestamp(deadline, basics.timeZone)
              : null,
        registrationClosesAt:
          closes === undefined
            ? undefined
            : closes
              ? editedTimestamp(
                  closes,
                  basics.timeZone,
                  tournament.registrationClosesAt,
                )
              : null,
        registrationRequiresApproval,
        inviteOnly,
        automaticWaitlist,
        checkInMinutes:
          checkInMinutes === undefined
            ? undefined
            : Number.parseInt(checkInMinutes, 10),
        registrationFields: editable ? change : undefined,
      })
      setDraft({})
      setDropped(false)
      setChange(undefined)
      setRegistrationRequiresApproval(undefined)
      setInviteOnly(undefined)
      setAutomaticWaitlist(undefined)
      setCheckInMinutes(undefined)
      setFormat(undefined)
      setEnforce(undefined)
      setPublication({})
      setCollect(undefined)
      setDeadline(undefined)
      setCloses(undefined)
      toast.success(
        registrationOnly
          ? 'Event settings saved.'
          : 'Tournament settings saved.',
      )
    }, failureMessage)
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={registrationOnly ? 'Event settings' : 'Tournament settings'}
        description={
          registrationOnly
            ? 'Registration only. Core settings lock when registration closes.'
            : locked
              ? undefined
              : 'Update these details any time before tournament play begins.'
        }
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <VisibilitySelect tournament={tournament} />
            {unsaved ? (
              <p role="status" className="text-sm text-muted-foreground">
                Save {unsaved} before publishing.
              </p>
            ) : (
              <PublishTournamentButton tournament={tournament} />
            )}
          </div>
        }
      />
      <details open={!locked} className="group/general rounded-lg border">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg bg-muted/50 px-4 py-3 text-sm font-medium focus-visible:focus-ring [&::-webkit-details-marker]:hidden">
          {locked ? 'View locked settings' : 'Event setup and registration'}
          <ChevronDown
            className="size-4 group-open/general:rotate-180"
            aria-hidden
          />
        </summary>
        <form className="p-4 sm:p-5" onSubmit={handleSubmit}>
          <FieldGroup>
            <TournamentBasicsFields
              organizationId={tournament.organizationId}
              current={tournament.venue}
              defaultTimeZone={tournament.timeZone}
              zoneLock={tournament.conventionId && conventionZoneLock}
              disabled={disabled}
              idPrefix="settings"
              competition={
                format === 'registration only'
                  ? undefined
                  : {
                      format,
                      disabled,
                      onChange: setFormat,
                    }
              }
              value={basics}
              onChange={editBasics}
            />
            {dropped && (
              <FieldDescription role="status">
                This event joined a convention, so your venue and time zone
                changes were removed. Check that the start and any deadlines are
                right in {tournament.timeZone}.
              </FieldDescription>
            )}
            {!registrationOnly && (
              <>
                {basics.timeZone !== tournament.timeZone && (
                  <FieldDescription role="status">
                    {waiting
                      ? 'The opening time and last start stay at the times shown in the new zone. A saved decklist deadline keeps its original instant unless you edit it.'
                      : 'The start stays at the time shown in the new zone. A saved registration closing time, decklist deadline and refund deadline keep their original instants unless you edit them.'}
                  </FieldDescription>
                )}

                <Field orientation="horizontal" data-disabled={disabled}>
                  <FieldContent>
                    <FieldLabel htmlFor="settings-decklist-required">
                      Collect decklists
                    </FieldLabel>
                    <FieldDescription>
                      Missing lists never block play. Turning collection off
                      freezes existing lists and clears the deadline. Turning it
                      back on restores the saved sharing settings.
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id="settings-decklist-required"
                    checked={decklistRequired}
                    disabled={disabled}
                    onCheckedChange={setCollect}
                    aria-label="Collect decklists"
                  />
                </Field>

                {decklistRequired ? (
                  <DecklistPolicyField
                    format={format}
                    checked={enforce ?? tournament.enforceDecklistLegality}
                    disabled={disabled}
                    onChange={setEnforce}
                  />
                ) : null}
                {decklistRequired ? (
                  <Field>
                    <FieldLabel htmlFor="settings-decklist-deadline">
                      Decklist deadline ({basics.timeZone}, optional)
                    </FieldLabel>
                    <Input
                      id="settings-decklist-deadline"
                      type="datetime-local"
                      disabled={disabled}
                      value={deadline ?? savedDeadline}
                      onChange={(event) => setDeadline(event.target.value)}
                    />
                    <FieldDescription>
                      Use the venue time. Player submissions close at this time
                      or when round one is paired, whichever comes first. Leave
                      blank to close when round one is paired. Rewinding round
                      one reopens submissions unless the deadline has passed.
                    </FieldDescription>
                  </Field>
                ) : null}
              </>
            )}
            <FieldSet className="border-t pt-3">
              <FieldLegend>Registration</FieldLegend>
              {tournament.onDemand && tournament.checkInEnabled && (
                <Field className="max-w-sm" data-disabled={disabled}>
                  <FieldLabel htmlFor="check-in-minutes">
                    Minutes to check in
                  </FieldLabel>
                  <Input
                    id="check-in-minutes"
                    type="number"
                    min={1}
                    max={60}
                    required
                    disabled={disabled}
                    value={
                      checkInMinutes ??
                      String(
                        tournament.checkInMinutes ?? DEFAULT_CHECK_IN_MINUTES,
                      )
                    }
                    onChange={(event) => setCheckInMinutes(event.target.value)}
                  />
                  <FieldDescription>
                    How long a player has once they get a seat. After that it
                    goes to the next player in line. Applies to new sessions.
                    Turn check-in off in Registrations.
                  </FieldDescription>
                </Field>
              )}
              {!tournament.onDemand && !registrationOnly && (
                <RegistrationClosesField
                  closed={
                    tournament.lifecycle === 'upcoming' &&
                    tournament.registration === 'closed'
                  }
                  timeZone={basics.timeZone}
                  disabled={disabled}
                  idPrefix="settings"
                  value={closes ?? savedCloses}
                  onChange={setCloses}
                />
              )}
              <Field orientation="horizontal" data-disabled={disabled}>
                <FieldContent>
                  <FieldLabel htmlFor="settings-registration-approval">
                    Require registration approval
                  </FieldLabel>
                  <FieldDescription>
                    Review new applications in Registrations. Turning this off
                    admits new players directly. Pending applications still need
                    review.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="settings-registration-approval"
                  checked={
                    registrationRequiresApproval ??
                    tournament.registrationRequiresApproval
                  }
                  disabled={disabled}
                  onCheckedChange={setRegistrationRequiresApproval}
                  aria-label="Require registration approval"
                />
              </Field>

              <Field orientation="horizontal" data-disabled={disabled}>
                <FieldContent>
                  <FieldLabel htmlFor="invite-only">Invite only</FieldLabel>
                  <FieldDescription>
                    Require a personal email link for self-registration,
                    including re-entry. Shared links still show the event. Set
                    before the first entry.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="invite-only"
                  checked={inviteOnly ?? tournament.inviteOnly ?? false}
                  disabled={disabled}
                  onCheckedChange={setInviteOnly}
                />
              </Field>
              {/* A line already takes more players than one session holds. */}
              {!tournament.onDemand && !tournament.formingFrom && (
                <Field orientation="horizontal" data-disabled={disabled}>
                  <FieldContent>
                    <FieldLabel htmlFor="automatic-waitlist">
                      Automatic waitlist
                    </FieldLabel>
                    <FieldDescription>
                      At capacity, queue direct entries in order. With approval
                      on, moving an application to the waitlist approves it for
                      automatic promotion. No status emails. Set before the
                      first entry.
                      {!registrationOnly && ' Payment offers last 24 hours.'}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id="automatic-waitlist"
                    checked={
                      automaticWaitlist ?? tournament.automaticWaitlist ?? false
                    }
                    disabled={disabled}
                    onCheckedChange={setAutomaticWaitlist}
                  />
                </Field>
              )}
            </FieldSet>
            <FieldSet>
              <FieldLegend>Registration fields</FieldLegend>
              <FieldDescription>
                Set these before publishing or adding players. List eligibility
                rules in event details. Sharing with organization owners is the
                player’s choice. Answers expire at event close or within a year,
                with earlier cleanup for overdue events.
              </FieldDescription>
              <FieldGroup className="grid grid-cols-1 sm:grid-cols-2">
                {(['publisher', 'eligibility'] as const).map((key) => (
                  <Field key={key} className="max-w-sm">
                    <FieldLabel htmlFor={'registration-' + key}>
                      {key === 'publisher'
                        ? 'Publisher ID'
                        : 'Eligibility confirmation'}
                    </FieldLabel>
                    <Select
                      disabled={!editable || busy}
                      value={fields[key]}
                      onValueChange={(value) => {
                        if (
                          value === 'off' ||
                          value === 'optional' ||
                          value === 'required'
                        )
                          setChange({
                            expected: change
                              ? change.expected
                              : (tournament.registrationFields ?? null),
                            next: { ...fields, [key]: value },
                          })
                      }}
                    >
                      <SelectTrigger id={'registration-' + key}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="off">Off</SelectItem>
                          <SelectItem value="optional">Optional</SelectItem>
                          <SelectItem value="required">Required</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                ))}
              </FieldGroup>
            </FieldSet>

            {!registrationOnly && (
              <PublicationFields
                settings={{ ...tournament, ...publication }}
                collects={decklistRequired}
                disabled={disabled}
                change={(patch) =>
                  setPublication((current) => ({ ...current, ...patch }))
                }
              />
            )}

            {!locked && (
              <div className="flex justify-end">
                <Button type="submit" variant="brand" disabled={disabled}>
                  {busy ? <Spinner data-icon="inline-start" /> : null}
                  Save settings
                </Button>
              </div>
            )}
          </FieldGroup>
        </form>
      </details>
    </section>
  )
}
