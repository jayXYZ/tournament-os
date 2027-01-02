import { useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  competitiveFormats,
  toTournamentCreationPhasePayload,
} from '@paper-pairings/shared/tournament-creation-utils'
import {
  matchingTournamentStructure,
  tournamentStructures,
} from '@paper-pairings/shared/tournament-structures'
import { DecklistPolicyField } from './decklist-policy'
import { useManagedConvention } from './convention-manager/convention-manager-context'
import { useOrganization } from './organization-context'
import { OrganizationEventsPlaceholder } from './organization-events-placeholder'
import type { CompetitiveFormat } from '@paper-pairings/shared/tournament-creation-utils'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FormEvent, ReactNode } from 'react'
import type { TournamentStructure } from '@paper-pairings/shared/tournament-structures'
import type { TournamentBasicsValue } from '@/components/tournaments'
import { readingColumnClasses } from '@/components/shared/page-column'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import {
  KeepRunningDescription,
  RegistrationClosesField,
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBusyAction } from '@/hooks/use-busy-action'
import { cn } from '@/lib/utils'
import {
  editedHours,
  editedTimestamp,
  venueInput,
  venueTimestamp,
} from '@/lib/venue-time'

const swissOnly = tournamentStructures.find(({ id }) => id === 'swiss')!
const initialSettings = {
  format: 'standard' as CompetitiveFormat,
  // The structure's suggestion, until the organizer enters their own.
  playerCapacity: swissOnly.playerCapacity,
  decklistRequired: false,
  enforce: true,
  isTestEvent: false,
  phases: swissOnly.phases,
  repeats: true,
}
const constructedOrSealed = competitiveFormats.filter(
  (format) => format !== 'draft',
)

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

  const [settings, setSettings] = useState(initialSettings)
  const change = (patch: Partial<typeof initialSettings>) =>
    setSettings({ ...settings, ...patch })
  const { format, decklistRequired, enforce, isTestEvent, repeats, phases } =
    settings

  // Only edited fields are recorded. The rest follow a live convention.
  const [draft, setDraft] = useState<Partial<TournamentBasicsValue>>({})
  const [closes, setCloses] = useState('')
  const conventionStart = convention
    ? venueInput(convention.startDate, convention.timeZone)
    : ''
  // A start the organizer typed already names the day and opening time.
  const [day, opens = ''] = (draft.startDateTime || conventionStart).split('T')
  const defaults: TournamentBasicsValue = {
    name: '',
    playerCapacity: settings.playerCapacity,
    ...initialVenue(convention),
    startDateTime: conventionStart,
    onDemand: false,
    day,
    opens,
    // Only the organizer knows when it is too late to start another.
    lastStart: '',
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

  // Both modes edit the same settings, so switching between them loses
  // nothing. Advanced can leave Simple with no matching structure.
  const [mode, setMode] = useState('simple')
  const phaseFields = useRef<HTMLDivElement>(null)
  function changeMode(next: string) {
    // Simple has no phase fields, so the browser can't check them there.
    const invalid =
      phaseFields.current?.querySelector<HTMLInputElement>('input:invalid')
    // Wait for the click or key press to finish, or it takes the focus back.
    if (invalid)
      setTimeout(() => {
        // Not always the form's first invalid field (see revealFirstInvalid).
        invalid.scrollIntoView({ block: 'nearest' })
        invalid.reportValidity()
      })
    else setMode(next)
  }
  const simple = mode === 'simple'
  const structure = matchingTournamentStructure({
    format,
    phases,
    playerCapacity: basics.playerCapacity,
  })
  const onePod = simple && structure?.id === 'draft'
  // Someone typing 80 into a custom draft passes through 8.
  const capacityDisabled = onePod && draft.playerCapacity === undefined
  const hiddenChoices = [
    decklistRequired && 'collect decklists',
    isTestEvent && 'mark as test event',
  ].filter(Boolean)

  // Draft fixes the format and capacity. Picking another structure brings
  // back the last ones the organizer chose.
  const [own, setOwn] = useState<{
    format: CompetitiveFormat
    playerCapacity?: string
  }>({ format: initialSettings.format })
  function changeFormat(next: CompetitiveFormat) {
    if (next !== 'draft') setOwn({ ...own, format: next })
    change({ format: next })
  }
  function chooseStructure(next: TournamentStructure) {
    const { playerCapacity: entered = own.playerCapacity, ...rest } = draft
    // A cleared field takes the structure's suggestion.
    const playerCapacity = entered || undefined
    const drafts = next.id === 'draft'
    setOwn({ ...own, playerCapacity })
    setDraft(
      drafts || playerCapacity === undefined
        ? rest
        : { ...rest, playerCapacity },
    )
    change({
      format: drafts ? 'draft' : own.format,
      playerCapacity: next.playerCapacity,
      phases: next.phases,
    })
  }

  const dirty =
    !created &&
    (Object.keys(draft).length > 0 ||
      closes !== '' ||
      settings !== initialSettings)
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
      setCloses('')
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
        ...(basics.onDemand
          ? {
              // Opening with the convention keeps its exact instant, unless
              // the organizer typed a time of their own.
              onDemand: editedHours(basics, basics.timeZone, {
                opensAt:
                  draft.day || draft.opens || draft.startDateTime
                    ? undefined
                    : convention?.startDate,
              }),
              repeats,
            }
          : {
              startDate: editedTimestamp(
                basics.startDateTime,
                basics.timeZone,
                draft.startDateTime === undefined
                  ? convention?.startDate
                  : undefined,
              ),
              registrationClosesAt: closes
                ? venueTimestamp(closes, basics.timeZone)
                : undefined,
            }),
        timeZone: basics.timeZone,
        venue: basics.venue,
        playerCapacity: Number.parseInt(basics.playerCapacity, 10),
        format,
        decklistRequired,
        enforceDecklistLegality: decklistRequired ? enforce : true,
        phases: toTournamentCreationPhasePayload(phases, format),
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
      {/* Manual, so tabbing back to a refused mode doesn't switch to it. */}
      <Tabs
        className="gap-6"
        activationMode="manual"
        value={mode}
        onValueChange={changeMode}
      >
        <div className="flex flex-col gap-2">
          <WorkspacePageHeader
            title={convention ? 'Create event' : 'Create tournament'}
            actions={
              <TabsList aria-label="Setup">
                <TabsTrigger value="simple" disabled={disabled}>
                  Simple
                </TabsTrigger>
                <TabsTrigger value="advanced" disabled={disabled}>
                  Advanced
                </TabsTrigger>
              </TabsList>
            }
          />
          <p className="text-sm text-muted-foreground">
            Save a draft now. Publish from Settings when you’re ready.
          </p>
        </div>

        {/* One panel for both modes, so shared fields keep their state. */}
        <TabsContent value={mode}>
          <SectionStack>
            <FormSection
              title="Details"
              description={
                simple &&
                'The structure sets the rounds and playoffs. Use Advanced to change them.'
              }
            >
              <FieldGroup className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr]">
                {simple && (
                  <StructureField
                    disabled={disabled}
                    format={format}
                    selected={structure}
                    onSelect={chooseStructure}
                  />
                )}
                <TournamentDetailsFields
                  disabled={disabled}
                  capacityDisabled={capacityDisabled}
                  idPrefix="tournament"
                  competition={{
                    format,
                    // Draft fixes the format. The other structures aren't
                    // built around pods.
                    options:
                      simple && format !== 'draft'
                        ? constructedOrSealed
                        : undefined,
                    disabled: onePod,
                    onChange: changeFormat,
                  }}
                  value={basics}
                  onChange={changeBasics}
                />
              </FieldGroup>
              {simple && hiddenChoices.length > 0 && (
                <FieldDescription>
                  Also set in Advanced: {hiddenChoices.join(', ')}.
                </FieldDescription>
              )}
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
                  creating
                  organizationId={organizationId}
                  current={current}
                  defaultTimeZone={defaults.timeZone}
                  zoneLock={convention && conventionZoneLock}
                  disabled={disabled}
                  idPrefix="tournament"
                  value={basics}
                  onChange={changeBasics}
                />
                {!basics.onDemand && (
                  <RegistrationClosesField
                    disabled={disabled}
                    idPrefix="tournament"
                    max={basics.startDateTime}
                    value={closes}
                    onChange={setCloses}
                  />
                )}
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

            {!simple && (
              <>
                <FormSection
                  title="Rounds and playoffs"
                  description="Phases run in order. You can change them until play begins."
                >
                  <div ref={phaseFields}>
                    <TournamentPhaseEditor
                      disabled={disabled}
                      format={format}
                      phases={phases}
                      onChange={(next) => change({ phases: next })}
                    />
                  </div>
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
                          Missing lists won’t block play. Submissions close when
                          round one is paired. Visitors can see lists after the
                          event. Change sharing and deadlines in Settings.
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
                          Use this for practice or setup testing. A test event
                          can’t charge an entry fee.
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  </FormSection>
                )}
              </>
            )}
          </SectionStack>
        </TabsContent>
        {/* The other tab still needs a panel to control. */}
        <TabsContent value={simple ? 'advanced' : 'simple'} />
      </Tabs>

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

function StructureField({
  disabled,
  format,
  selected,
  onSelect,
}: {
  disabled: boolean
  format: CompetitiveFormat
  selected: TournamentStructure | undefined
  onSelect: (structure: TournamentStructure) => void
}) {
  return (
    <Field className="sm:col-span-full" data-disabled={disabled || undefined}>
      <FieldLabel htmlFor="tournament-structure">Structure</FieldLabel>
      <Select
        disabled={disabled}
        value={selected?.id ?? ''}
        onValueChange={(id) => {
          const next = tournamentStructures.find(
            (structure) => structure.id === id,
          )
          if (next) onSelect(next)
        }}
      >
        <SelectTrigger
          id="tournament-structure"
          className="w-full"
          aria-describedby="tournament-structure-note"
        >
          <SelectValue placeholder="Custom" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {tournamentStructures.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <FieldDescription id="tournament-structure-note">
        {selected
          ? selected.description +
            (format !== 'draft' ? ' The last Swiss round is power paired.' : '')
          : 'Uses your setup from Advanced. Choosing a structure replaces its rounds and playoffs.'}
      </FieldDescription>
    </Field>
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
