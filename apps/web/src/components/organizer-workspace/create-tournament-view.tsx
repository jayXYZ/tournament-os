import { useEffect, useState } from 'react'
import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  createDefaultTournamentCreationPhase,
  toTournamentCreationPhasePayload,
} from '@paper-pairings/shared/tournament-creation-utils'
import { DecklistPolicyField } from './decklist-policy'
import { useManagedConvention } from './convention-manager/convention-manager-context'
import { useOrganization } from './organization-context'
import { OrganizationEventsPlaceholder } from './organization-events-placeholder'
import type {
  CompetitiveFormat,
  TournamentCreationPhaseForm,
} from '@paper-pairings/shared/tournament-creation-utils'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FormEvent, ReactNode } from 'react'
import type { TournamentBasicsValue } from '@/components/tournaments'
import { readingColumnClasses } from '@/components/shared/page-column'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import {
  TournamentDetailsFields,
  TournamentScheduleFields,
} from '@/components/tournaments'
import { TournamentPhaseEditor } from '@/components/tournaments/tournament-phase-editor'
import { initialVenue } from '@/components/tournaments/venue-fields'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import { cn } from '@/lib/utils'
import { editedTimestamp, venueInput } from '@/lib/venue-time'

const initialSettings = {
  format: 'standard' as CompetitiveFormat,
  decklistRequired: false,
  enforce: true,
  isTestEvent: false,
  phases: [
    createDefaultTournamentCreationPhase('phase-1'),
  ] as Array<TournamentCreationPhaseForm>,
}

export function CreateTournamentView() {
  const { organizations, selectedOrganization } = useOrganization()
  if (!selectedOrganization) {
    return (
      <OrganizationEventsPlaceholder
        title="Create tournament"
        loading={organizations === undefined}
      />
    )
  }
  // A draft's venue belongs to one organization, so switching starts over.
  const organizationId = selectedOrganization.organization._id
  return (
    <CreateTournamentForm
      key={organizationId}
      organizationId={organizationId}
    />
  )
}

// Creates the tournament as a child of the convention. The organization and
// the test-event flag come from the convention.
export function CreateConventionEventView() {
  const { conventionId, publicCode } = useManagedConvention()
  const managed = useQuery(api.conventions.lifecycle.getManagedConvention, {
    publicCode,
  })
  // The manager layout handles a convention that is missing or off limits.
  if (!managed) return <Skeleton className="h-72" />
  return (
    <CreateTournamentForm
      key={conventionId}
      organizationId={managed.convention.organizationId}
      convention={managed.convention}
    />
  )
}

function CreateTournamentForm({
  organizationId,
  convention,
}: {
  organizationId: Id<'organizations'>
  convention?: Doc<'conventions'>
}) {
  const createTournament = useMutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
  )
  const createForConvention = useMutation(
    api.conventions.events.createTournamentForConvention,
  )
  const navigate = useNavigate()
  const { busy, run } = useBusyAction()

  const defaults: TournamentBasicsValue = {
    name: '',
    playerCapacity: '32',
    ...initialVenue(convention),
    startDateTime: convention
      ? venueInput(convention.startDate, convention.timeZone)
      : '',
  }
  const [draft, setDraft] = useState<
    Partial<TournamentBasicsValue> & { address?: Doc<'venues'>['address'] }
  >({})
  const { address, ...edits } = draft
  const basics = { ...defaults, ...edits }
  const current =
    basics.venue === convention?.venueId ? convention.venue : address

  // A live convention reschedule should refresh an untouched start without
  // resetting the form or replacing an organizer's override.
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

  const [settings, setSettings] = useState(initialSettings)
  const change = (patch: Partial<typeof initialSettings>) =>
    setSettings({ ...settings, ...patch })
  const { format, decklistRequired, enforce, isTestEvent, phases } = settings

  const dirty = Object.keys(draft).length > 0 || settings !== initialSettings
  // Stay until a submission settles, so its outcome is never missed.
  const mayLeave = () =>
    !busy &&
    window.confirm('This event hasn’t been created. Leave and discard it?')
  useBlocker({
    shouldBlockFn: () => !mayLeave(),
    enableBeforeUnload: () => dirty,
    disabled: !dirty,
  })
  // A convention's organization is fixed, so only a standalone draft is
  // discarded by switching.
  const { guardOrganizationSwitch } = useOrganization()
  useEffect(() => {
    if (dirty && !convention) return guardOrganizationSwitch(mayLeave)
  })

  const list = convention
    ? ({
        to: '/admin/conventions/$conventionId/events',
        params: { conventionId: convention.publicCode },
      } as const)
    : ({ to: '/admin' } as const)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      const shared = {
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
        format,
        decklistRequired,
        enforceDecklistLegality: decklistRequired ? enforce : true,
        phases: toTournamentCreationPhasePayload(phases),
      }
      if (convention) {
        await createForConvention({ conventionId: convention._id, ...shared })
      } else {
        await createTournament({ organizationId, isTestEvent, ...shared })
      }
      toast.success('Tournament created.')
      try {
        await navigate({ ...list, ignoreBlocker: true })
      } catch {
        toast.error('Open the new draft from your event list.')
      }
    }, 'Could not create tournament.')
  }

  return (
    <form
      onSubmit={handleSubmit}
      // Focused controls scroll clear of the action bar.
      className={cn(
        readingColumnClasses,
        'flex flex-col gap-6 [&_:is(button,input,select)]:scroll-mb-20',
      )}
    >
      <div className="flex flex-col gap-1">
        <WorkspacePageHeader
          title={convention ? 'Create event' : 'Create tournament'}
        />
        <p className="text-sm text-muted-foreground">
          Save a draft now. Publish from Settings when you’re ready.
        </p>
      </div>

      <SectionStack>
        <FormSection title="Details">
          <FieldGroup className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr]">
            <TournamentDetailsFields
              disabled={busy}
              idPrefix="tournament"
              competition={{
                format,
                onChange: (next) => change({ format: next }),
              }}
              value={basics}
              onChange={changeBasics}
            />
          </FieldGroup>
        </FormSection>

        <FormSection
          title="Schedule and venue"
          description={
            convention &&
            'The start and venue follow the convention until you change them.'
          }
        >
          <FieldGroup className="grid grid-cols-1 sm:grid-cols-2">
            <TournamentScheduleFields
              organizationId={organizationId}
              current={current}
              defaultTimeZone={defaults.timeZone}
              disabled={busy}
              idPrefix="tournament"
              value={basics}
              onChange={changeBasics}
            />
          </FieldGroup>
        </FormSection>

        <FormSection
          title="Rounds and playoffs"
          description="Phases run in order. You can change them until play begins."
        >
          <TournamentPhaseEditor
            disabled={busy}
            format={format}
            phases={phases}
            onChange={(next) => change({ phases: next })}
          />
        </FormSection>

        <FormSection title="Decklists">
          <Field orientation="horizontal" data-disabled={busy}>
            <Checkbox
              id="tournament-decklist-required"
              checked={decklistRequired}
              onCheckedChange={(checked) =>
                change({ decklistRequired: checked === true })
              }
              disabled={busy}
            />
            <FieldContent>
              <FieldLabel htmlFor="tournament-decklist-required">
                Collect decklists
              </FieldLabel>
              {decklistRequired && (
                <FieldDescription>
                  Missing lists won’t block play. Submissions close at the start
                  of play. Visitors can see lists after the event. Change
                  sharing and deadlines in Settings.
                </FieldDescription>
              )}
            </FieldContent>
          </Field>
          {decklistRequired && (
            <DecklistPolicyField
              format={format}
              checked={enforce}
              disabled={busy}
              onChange={(next) => change({ enforce: next })}
            />
          )}
        </FormSection>

        {!convention && (
          <FormSection title="Testing">
            <Field orientation="horizontal" data-disabled={busy}>
              <Checkbox
                id="tournament-test-event"
                checked={isTestEvent}
                onCheckedChange={(checked) =>
                  change({ isTestEvent: checked === true })
                }
                disabled={busy}
              />
              <FieldContent>
                <FieldLabel htmlFor="tournament-test-event">
                  Mark as test event
                </FieldLabel>
                <FieldDescription>
                  Use this for practice or setup testing. A test event can’t
                  charge an entry fee.
                </FieldDescription>
              </FieldContent>
            </Field>
          </FormSection>
        )}
      </SectionStack>

      <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t bg-background py-3">
        {busy ? (
          <Button type="button" variant="ghost" disabled>
            Cancel
          </Button>
        ) : (
          <Button asChild variant="ghost">
            <Link {...list}>Cancel</Link>
          </Button>
        )}
        <Button type="submit" variant="brand" disabled={busy}>
          {busy && <Spinner data-icon="inline-start" />}
          Create
        </Button>
      </div>
    </form>
  )
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <SectionHeader title={title} description={description} />
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  )
}
