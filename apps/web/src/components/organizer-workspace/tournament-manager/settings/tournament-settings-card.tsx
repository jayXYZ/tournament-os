import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import { DecklistPolicyField } from '../../decklist-policy'
import { isPreStartLocked } from './is-pre-start-locked'
import { PublicationFields } from './publication-fields'
import { PublishTournamentButton } from './publish-tournament-button'
import { VisibilitySelect } from './visibility-select'
import type { PublicationDraft } from './publication-fields'
import type { FormEvent } from 'react'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { TournamentBasicsValue } from '@/components/tournaments'
import { SectionHeader } from '@/components/shared/section-header'
import { TournamentBasicsFields } from '@/components/tournaments'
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
import { editedTimestamp, venueInput, venueTimestamp } from '@/lib/venue-time'
import { useBusyAction } from '@/hooks/use-busy-action'

export function TournamentSettingsCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  // Starting play elsewhere closes this draft. A rewind must reopen the
  // saved settings, including the actual collection and sharing choices.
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
  tournament: Doc<'tournaments'>
  locked: boolean
}) {
  const updateTournamentSetup = useMutation(
    api.tournaments.lifecycle.updateTournamentSetup,
  )

  // A wall time and its zone are one edit. Untouched fields follow the
  // subscription and never overwrite another organizer's changes on save.
  const [draft, setDraft] = useState<Partial<TournamentBasicsValue>>({})
  const saved = {
    name: tournament.name,
    playerCapacity: String(tournament.playerCapacity),
    startDateTime: venueInput(tournament.startDate, tournament.timeZone),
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
        next.startDateTime !== saved.startDateTime) && {
        timeZone: next.timeZone,
        startDateTime: next.startDateTime,
      }),
    })
  }
  const [nextFormat, setFormat] = useState<CompetitiveFormat>()
  const format = nextFormat ?? tournament.format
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
  const [inviteOnly, setInviteOnly] = useState<boolean>()
  const [automaticWaitlist, setAutomaticWaitlist] = useState<boolean>()
  const [registrationRequiresApproval, setRegistrationRequiresApproval] =
    useState<boolean>()
  const { busy, run } = useBusyAction()

  const registrationOnly = tournament.format === 'registration only'
  type Fields = NonNullable<Doc<'tournaments'>['registrationFields']>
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
          startDate: editedTimestamp(
            basics.startDateTime,
            basics.timeZone,
            tournament.startDate,
            tournament.timeZone,
          ),
        }),
        playerCapacity:
          draft.playerCapacity === undefined
            ? undefined
            : Number.parseInt(draft.playerCapacity, 10),
        format: nextFormat,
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
        registrationRequiresApproval,
        inviteOnly,
        automaticWaitlist,
        registrationFields: editable ? change : undefined,
      })
      setDraft({})
      setChange(undefined)
      setRegistrationRequiresApproval(undefined)
      setInviteOnly(undefined)
      setAutomaticWaitlist(undefined)
      setFormat(undefined)
      setEnforce(undefined)
      setPublication({})
      setCollect(undefined)
      setDeadline(undefined)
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
              ? 'Core settings are locked after tournament play begins.'
              : 'Update these details any time before tournament play begins.'
        }
        actions={
          <div className="flex items-center gap-2">
            <VisibilitySelect tournament={tournament} />
            {editable && change ? (
              <p role="status" className="text-sm text-muted-foreground">
                Save registration fields before publishing.
              </p>
            ) : (
              <PublishTournamentButton tournament={tournament} />
            )}
          </div>
        }
      />
      <div>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <TournamentBasicsFields
              organizationId={tournament.organizationId}
              current={tournament.venue}
              disabled={disabled}
              idPrefix="settings"
              value={basics}
              onChange={editBasics}
            />
            {!registrationOnly && (
              <>
                {basics.timeZone !== tournament.timeZone && (
                  <FieldDescription role="status">
                    The start stays at the time shown in the new zone. Saved
                    decklist and refund deadlines keep their original instants
                    unless you edit them.
                  </FieldDescription>
                )}

                <Field>
                  <FieldLabel htmlFor="settings-format">Format</FieldLabel>
                  <Select
                    value={format}
                    onValueChange={(value) =>
                      setFormat(value as CompetitiveFormat)
                    }
                    disabled={disabled}
                  >
                    <SelectTrigger
                      id="settings-format"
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
                      or when play starts, whichever comes first. Leave blank to
                      close at the start of play. Rewinding round one reopens
                      submissions unless the deadline has passed.
                    </FieldDescription>
                  </Field>
                ) : null}
              </>
            )}
            <Field orientation="horizontal" data-disabled={disabled}>
              <FieldContent>
                <FieldLabel htmlFor="settings-registration-approval">
                  Require registration approval
                </FieldLabel>
                <FieldDescription>
                  New registrations arrive as pending applications you approve,
                  waitlist, or reject from the Registrations tab. Turning this
                  off admits new registrations directly but leaves already-filed
                  applications awaiting your review.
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
                  Require a personal email link for self-registration, including
                  re-entry. Shared links still show the event. Set before the
                  first entry.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="invite-only"
                checked={inviteOnly ?? tournament.inviteOnly ?? false}
                disabled={disabled}
                onCheckedChange={setInviteOnly}
              />
            </Field>
            <Field orientation="horizontal" data-disabled={disabled}>
              <FieldContent>
                <FieldLabel htmlFor="automatic-waitlist">
                  Automatic waitlist
                </FieldLabel>
                <FieldDescription>
                  At capacity, queue direct entries in order. With approval on,
                  moving an application to the waitlist approves it for
                  automatic promotion. No status emails. Set before the first
                  entry.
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
            <FieldSet>
              <FieldLegend>Registration fields</FieldLegend>
              <FieldDescription>
                Set these before publishing or adding players. List eligibility
                rules in event details. Sharing with organization owners is the
                player’s choice. Answers expire at event close or within a year,
                with earlier cleanup for overdue events.
              </FieldDescription>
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
                      <SelectItem value="off">Off</SelectItem>
                      <SelectItem value="optional">Optional</SelectItem>
                      <SelectItem value="required">Required</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              ))}
            </FieldSet>

            {!registrationOnly && (
              <>
                <PublicationFields
                  settings={{ ...tournament, ...publication }}
                  collects={decklistRequired}
                  disabled={disabled}
                  change={(patch) =>
                    setPublication((current) => ({ ...current, ...patch }))
                  }
                />

                <FieldSet>
                  <FieldLegend>Coming soon</FieldLegend>
                  <FieldDescription>
                    These settings are not available yet.
                  </FieldDescription>
                  <Field className="max-w-sm">
                    <FieldLabel htmlFor="settings-registration-deadline">
                      Registration deadline
                    </FieldLabel>
                    <Input
                      id="settings-registration-deadline"
                      type="datetime-local"
                      disabled
                    />
                  </Field>
                </FieldSet>
              </>
            )}

            <div className="flex justify-end">
              <Button type="submit" disabled={disabled}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                Save settings
              </Button>
            </div>
          </FieldGroup>
        </form>
      </div>
    </section>
  )
}
