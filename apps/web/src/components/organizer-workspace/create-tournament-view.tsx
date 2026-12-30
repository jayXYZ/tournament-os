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
  KeepRunningDescription,
  TournamentDetailsFields,
  TournamentScheduleFields,
} from '@/components/tournaments'
import { TournamentPhaseEditor } from '@/components/tournaments/tournament-phase-editor'
import {
  conventionZoneLock,
  initialVenue,
} from '@/components/tournaments/venue-fields'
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
import {
  editedTimestamp,
  venueDay,
  venueDayTimestamp,
  venueInput,
} from '@/lib/venue-time'

const initialSettings = {
  format: 'standard' as CompetitiveFormat,
  decklistRequired: false,
  enforce: true,
  isTestEvent: false,
  repeats: true,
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
  const [created, setCreated] = useState(false)
  const disabled = busy || created

  // Only edited fields are recorded. The rest follow a live convention.
  const [draft, setDraft] = useState<Partial<TournamentBasicsValue>>({})
  const defaults: TournamentBasicsValue = {
    name: '',
    playerCapacity: '32',
    ...initialVenue(convention),
    startDateTime: convention
      ? venueInput(convention.startDate, convention.timeZone)
      : '',
    onDemand: false,
    // A start the organizer typed already names the day.
    day:
      draft.startDateTime?.slice(0, 10) ||
      (convention ? venueDay(convention.startDate, convention.timeZone) : ''),
  }
  const basics = { ...defaults, ...draft }
  const current =
    basics.venue === convention?.venueId ? convention.venue : undefined

  function changeBasics(next: TournamentBasicsValue) {
    const edits = Object.entries(next).filter(
      ([key, value]) => value !== basics[key as keyof TournamentBasicsValue],
    )
    setDraft({ ...draft, ...Object.fromEntries(edits) })
  }

  const [settings, setSettings] = useState(initialSettings)
  const change = (patch: Partial<typeof initialSettings>) =>
    setSettings({ ...settings, ...patch })
  const { format, decklistRequired, enforce, isTestEvent, repeats, phases } =
    settings

  const dirty =
    !created && (Object.keys(draft).length > 0 || settings !== initialSettings)
  // Stay until a submission settles, so its outcome is never missed.
  const mayLeave = () =>
    !busy &&
    window.confirm('This event hasn’t been created. Leave and discard it?')
  useBlocker({
    shouldBlockFn: () => !mayLeave(),
    enableBeforeUnload: () => dirty,
    disabled: !dirty,
  })
  const { guardDraft } = useOrganization()
  useEffect(() => {
    if (!dirty) return
    return guardDraft((leaving) => {
      // A convention's organization is fixed, so its form outlives a switch.
      if (leaving === 'organization' && convention) return true
      if (!mayLeave()) return false
      // Signing out ends in a navigation, which must not ask again.
      setDraft({})
      setSettings(initialSettings)
      return true
    })
  })

  const list = convention
    ? ({
        to: '/admin/conventions/$conventionId/events',
        params: { conventionId: convention.publicCode },
      } as const)
    : ({ to: '/admin' } as const)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    await run(async () => {
      const shared = {
        name: basics.name,
        startDate: basics.onDemand
          ? venueDayTimestamp(basics.day, basics.timeZone)
          : editedTimestamp(
              basics.startDateTime,
              basics.timeZone,
              draft.startDateTime === undefined
                ? convention?.startDate
                : undefined,
            ),
        ...(basics.onDemand && { onDemand: true, repeats }),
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
        await createTournament({
          organizationId,
          isTestEvent,
          ...shared,
        })
      }
      // If the redirect fails, this form must not create a second one.
      setCreated(true)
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
      onInvalidCapture={revealFirstInvalid}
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
              allowOnDemand
              disabled={disabled}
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
              allowOnDemand
              organizationId={organizationId}
              current={current}
              defaultTimeZone={defaults.timeZone}
              zoneLock={convention && conventionZoneLock}
              disabled={disabled}
              idPrefix="tournament"
              value={basics}
              onChange={changeBasics}
            />
          </FieldGroup>
          {basics.onDemand && (
            <Field orientation="horizontal" data-disabled={disabled}>
              <Checkbox
                id="tournament-keep-running"
                checked={repeats}
                onCheckedChange={(checked) =>
                  change({ repeats: checked === true })
                }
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
        </FormSection>

        <FormSection
          title="Rounds and playoffs"
          description="Phases run in order. You can change them until play begins."
        >
          <TournamentPhaseEditor
            disabled={disabled}
            format={format}
            phases={phases}
            onChange={(next) => change({ phases: next })}
          />
        </FormSection>

        <FormSection title="Decklists">
          <Field orientation="horizontal" data-disabled={disabled}>
            <Checkbox
              id="tournament-decklist-required"
              checked={decklistRequired}
              onCheckedChange={(checked) =>
                change({ decklistRequired: checked === true })
              }
              disabled={disabled}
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
              disabled={disabled}
              onChange={(next) => change({ enforce: next })}
            />
          )}
        </FormSection>

        {!convention && (
          <FormSection title="Testing">
            <Field orientation="horizontal" data-disabled={disabled}>
              <Checkbox
                id="tournament-test-event"
                checked={isTestEvent}
                onCheckedChange={(checked) =>
                  change({ isTestEvent: checked === true })
                }
                disabled={disabled}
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
        {created && !busy ? (
          <Button asChild variant="brand">
            <Link {...list} ref={focusOnMount}>
              View events
            </Link>
          </Button>
        ) : (
          <>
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
          </>
        )}
      </div>
    </form>
  )
}

// The browser focuses the first invalid field, but WebKit on Linux ignores its
// scroll margin and leaves it behind the action bar.
function revealFirstInvalid(event: FormEvent<HTMLFormElement>) {
  const first = event.currentTarget.querySelector(':is(input,select):invalid')
  if (event.target === first) first.scrollIntoView({ block: 'nearest' })
}

// The Create button this replaces had focus.
function focusOnMount(link: HTMLAnchorElement | null) {
  link?.focus()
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
