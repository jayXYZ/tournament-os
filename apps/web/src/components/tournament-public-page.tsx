import {
  awaitsOnDemandStart,
  entryLimit,
  formatOpening,
  formatVenue,
  hasOpenSeat,
  onDemandHours,
  registrationClosing,
} from '@paper-pairings/shared'
import { Link, useHydrated } from '@tanstack/react-router'
import { Suspense, useDeferredValue, useState } from 'react'
import {
  decklistSharingLabel,
  deriveRegistrationAction,
  lineCardHold,
  mutationErrorMessage,
  useCancelMyRegistration,
  useFeePreview,
  useMissedCheckIn,
  useMyRefundFlag,
  useMyRegistration,
  useMySeat,
  useRegisterSelf,
  useSeriesPage,
  useViewerAuthGate,
} from '@paper-pairings/core'
import { useAction, useQuery } from 'convex/react'
import {
  Building2,
  CalendarDays,
  ClipboardList,
  LogIn,
  Swords,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { Sessions, useSessionGroups } from './series-sessions'
import { LineStatus } from './on-demand/line-status'
import { MissedCheckIn } from './on-demand/missed-check-in'
import { SeatCard } from './on-demand/seat-card'
import {
  MyRegistrationDetails,
  useRegistrationInputs,
} from './registration-fields'
import type { DecklistSelection } from '@/components/public-decklists'
import type {
  BadgeGate,
  PlayerTournamentEvent,
  ViewerAuthGate,
} from '@paper-pairings/core'
import type { PrefetchedEvent } from '@/lib/server-prefetch'
import { SuspendedEventNotice } from '@/components/suspended-event-notice'
import { DetailLine } from '@/components/shared/detail-line'
import { LazyMarkdownContent } from '@/components/shared/lazy-markdown-content'
import { LoadingCard } from '@/components/shared/loading-card'
import { OpenInApp } from '@/components/shared/open-in-app'
import { PageNotFound } from '@/components/shared/page-not-found'
import { SignInToViewEvent } from '@/components/shared/sign-in-to-view'
import {
  CancelRegistrationButton,
  RepeatCancellationNote,
} from '@/components/shared/payment-return'
import { RoundTimerIndicator } from '@/components/shared/round-timer-indicator'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { PublicDecklists } from '@/components/public-decklists'
import { TournamentPublicResults } from '@/components/tournament-public-results'
import {
  TournamentStatusBadge,
  formatTournamentDateLong,
  formatTournamentStartLong,
} from '@/components/tournaments'
import { ScheduleWarning } from '@/components/tournaments/schedule-warning'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'
import { useLiveConvention } from '@/hooks/use-live-convention'
import { useMyEntryOrder } from '@/hooks/use-my-order'
import { useAppAuth } from '@/lib/use-app-auth'
import {
  UNVERIFIED_VIEWER_DESCRIPTION,
  UnverifiedViewerActions,
  UnverifiedViewerEmpty,
} from '@/components/shared/viewer-unverified'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { formatCents } from '@/lib/money'

type Tournament = PlayerTournamentEvent['tournament']

export function TournamentPublicPage({
  publicCode,
  joinCode,
  inviteCode,
  decklist,
  prefetched,
}: {
  decklist?: DecklistSelection
  publicCode: string
  joinCode?: string
  inviteCode?: string
  // What the server read for the first render (server-prefetch.ts).
  prefetched?: PrefetchedEvent
}) {
  return (
    <SiteShell
      subtitle="Tournament details"
      readingColumn
      actions={<SiteShellBackLink to="/">All tournaments</SiteShellBackLink>}
    >
      <TournamentPublicPageContent
        publicCode={publicCode}
        joinCode={joinCode}
        inviteCode={inviteCode}
        decklist={decklist}
        prefetched={prefetched}
      />
    </SiteShell>
  )
}

function LoadingEvent() {
  return (
    <LoadingCard
      title="Loading tournament"
      description="Fetching event details."
    />
  )
}

// The public event card without the page chrome. The optional invite code
// (from a /join link's ?invite param) opens a private event's page and rides
// along on the register call. Only the server can decide whether it grants
// admission.
// The owning convention's summary shipped alongside the tournament (see
// getPublicTournament): enough for the "part of" link and the badge-gate
// notice without another query. Derived from the server's return type so
// the two can never drift.
type ConventionSummary = NonNullable<PlayerTournamentEvent['convention']>

export function TournamentPublicPageContent({
  publicCode,
  joinCode,
  inviteCode,
  invitation,
  decklist,
  prefetched,
}: {
  decklist?: DecklistSelection
  prefetched?: PrefetchedEvent
  publicCode: string
  joinCode?: string
  inviteCode?: string
  invitation?: { reference: string; event: PlayerTournamentEvent }
}) {
  const standardEvent = useQuery(
    api.tournaments.lifecycle.getPublicTournament,
    invitation
      ? 'skip'
      : {
          publicCode,
          inviteCode,
        },
  )
  // Only until the live query answers, whatever it answers.
  const event =
    invitation?.event ??
    (standardEvent === undefined ? prefetched?.event : standardEvent)
  // A private event answers null to a viewer it doesn't admit, and to its
  // own players until Convex has verified them, so a null waits on the auth
  // gate (as the player access ladder does): a signed-out viewer is offered
  // sign-in rather than told the event doesn't exist, and a viewer Convex
  // could not verify is offered the gate's recovery, since a restarted
  // handshake may still turn the null into the event (useJoinCode reads the
  // same null the same way). The native app's "Complete payment" hand-off
  // lands here without a session.
  const { user, userId, loading } = useAppAuth()
  const viewer = useViewerAuthGate({ user, loading })

  return event === undefined || (event === null && viewer === 'pending') ? (
    <LoadingEvent />
  ) : event === null && viewer === 'signedOut' ? (
    <SignInToViewEvent className="min-h-80 border bg-card" />
  ) : event === null && viewer === 'unverified' ? (
    <UnverifiedViewerEmpty className="min-h-80 border bg-card" />
  ) : event === null ? (
    <PageNotFound
      title="Tournament not found"
      description="This event does not exist or is not open to the public."
    />
  ) : (
    // The details may wait for the Markdown renderer. Hold the whole page for
    // it: a description arriving later would push down everything below it.
    <Suspense fallback={<LoadingEvent />}>
      <TournamentDetails
        key={
          event.tournament.registrationFields
            ? JSON.stringify([event.tournament._id, viewer, userId])
            : undefined
        }
        tournament={event.tournament}
        joinCode={joinCode}
        publication={event.publication}
        organizationName={event.organizationName}
        organizerReviewed={event.organizerReviewed}
        suspended={event.suspended}
        registeredCount={event.registeredCount}
        convention={event.convention}
        series={event.series}
        badgeGate={event.badgeGate}
        joinAccess={event.joinAccess}
        inviteCode={inviteCode}
        personalInvitation={invitation?.reference}
        decklist={decklist}
        viewer={viewer}
        servedAt={prefetched?.now}
      />
    </Suspense>
  )
}

function TournamentDetails({
  joinCode,
  publication,
  tournament,
  organizationName,
  organizerReviewed,
  suspended,
  registeredCount,
  convention: summary,
  series,
  badgeGate,
  joinAccess,
  inviteCode,
  personalInvitation,
  decklist,
  viewer,
  servedAt,
}: {
  decklist?: DecklistSelection
  publication: PlayerTournamentEvent['publication']
  tournament: Tournament
  joinCode?: string
  organizationName: string | null
  organizerReviewed: boolean
  suspended: boolean
  registeredCount: number
  // Null for a standalone event, and for a convention the viewer may not
  // open (getPublicTournament): its name and code must not leak here.
  convention: ConventionSummary | null
  // Set when the event has other sessions to choose from.
  series: PlayerTournamentEvent['series']
  // The server's badge-gate verdict, independent of whether the convention
  // summary is shown. The notice and the registration panel both read it,
  // except when the viewer can claim an already admitted seat.
  badgeGate: BadgeGate
  joinAccess: PlayerTournamentEvent['joinAccess']
  inviteCode?: string
  personalInvitation?: string
  // The viewer auth gate the notice waits on (below) and the panel reads.
  viewer: ViewerAuthGate
  // The clock the server rendered with.
  servedAt?: number
}) {
  // The browser's first render has to match the server's.
  const hydrated = useHydrated()
  const firstNow = hydrated ? undefined : servedAt
  // A description added while the page is open waits for its renderer without
  // hiding a registration form someone is filling in.
  const details = useDeferredValue(tournament.detailsMarkdown)
  const convention = useLiveConvention(
    tournament.format === 'registration only' ? null : summary,
    viewer,
  )
  const spotsLeft = Math.max(entryLimit(tournament) - registeredCount, 0)
  const closesAt = registrationClosing(tournament)
  // Where players wait for a session. It never plays itself.
  const line = tournament.onDemand !== undefined
  // Once they have a seat, checking in comes before how the line is doing.
  const seat = useMySeat(line ? tournament._id : null)
  const clock = useClientClock({ enabled: line })
  const now = firstNow ?? clock
  const missed = useMissedCheckIn(
    line || tournament.forming ? tournament._id : null,
  )
  const liveLine = line && series && tournament.lifecycle === 'upcoming' && (
    <LiveLine series={series} />
  )

  return (
    <article className="flex flex-col gap-4">
      <header>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            {tournament.name}
          </h1>
          <TournamentStatusBadge
            tournament={tournament}
            suspended={suspended}
            now={firstNow}
          />
          {hydrated && viewer !== 'pending' && (
            <RoundTimerIndicator timer={tournament.roundTimer} />
          )}
        </div>
        <p className="text-xs/relaxed text-muted-foreground">
          {tournament.isTestEvent
            ? 'Test event'
            : tournament.visibility === 'private'
              ? 'Private event'
              : 'Public event'}
          {organizationName ? ` hosted by ${organizationName}` : ''}
          {organizerReviewed ? '' : ' · Unreviewed organizer'}
          {convention ? (
            <>
              {' · part of '}
              <Link
                to="/conventions/$conventionId"
                params={{ conventionId: convention.publicCode }}
                className="underline underline-offset-4"
              >
                {convention.name}
              </Link>
            </>
          ) : null}
        </p>
        <SuspendedEventNotice
          suspended={suspended}
          lifecycle={tournament.lifecycle}
        />
        {series && !line && (
          <Link
            to="/series/$code"
            params={{ code: series.publicCode }}
            search={{ invite: series.inviteCode }}
            className="text-sm underline underline-offset-4"
          >
            {tournament.forming
              ? 'See the line and other sessions of this event'
              : 'See all sessions of this event'}
          </Link>
        )}
        {joinCode && (
          <OpenInApp
            code={joinCode}
            // A line opens from its series' code as well as its own.
            publicCode={
              line && series && joinCode === (inviteCode ?? series.publicCode)
                ? series.publicCode
                : tournament.publicCode
            }
            inviteCode={inviteCode}
          />
        )}
      </header>
      <Separator />
      <div className="grid gap-4">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <DetailLine
            icon={CalendarDays}
            label="Starts"
            value={formatTournamentStartLong(tournament)}
          />
          {closesAt !== null && (
            <DetailLine
              label="Registration closes"
              icon={CalendarDays}
              value={formatTournamentDateLong(closesAt, tournament.timeZone)}
            />
          )}
          {tournament.venue && (
            <DetailLine
              label="Venue"
              icon={Building2}
              value={formatVenue(tournament.venue)}
            />
          )}
          {tournament.refundDeadline !== undefined && (
            <DetailLine
              label="Full-refund deadline"
              icon={CalendarDays}
              value={formatTournamentDateLong(
                tournament.refundDeadline,
                tournament.timeZone,
              )}
            />
          )}
          {tournament.decklistRequired &&
            tournament.decklistDeadline !== undefined && (
              <DetailLine
                label="Decklist deadline"
                icon={CalendarDays}
                value={formatTournamentDateLong(
                  tournament.decklistDeadline,
                  tournament.timeZone,
                )}
              />
            )}
          <DetailLine
            icon={
              tournament.format === 'registration only' ? ClipboardList : Swords
            }
            label="Format"
            value={tournament.format}
            capitalize
          />
          <DetailLine
            icon={Users}
            label={
              line
                ? 'Players per session'
                : tournament.format === 'registration only'
                  ? 'Participants'
                  : 'Players'
            }
            value={
              line
                ? String(tournament.playerCapacity)
                : `${registeredCount} of ${tournament.playerCapacity} registered`
            }
          />
          {organizationName ? (
            <DetailLine
              icon={Building2}
              label="Organizer"
              value={organizationName}
            />
          ) : null}
        </div>
        <Separator />
        {/* Until Convex has verified the viewer, the server reads them as
            anonymous and the gate says "missing", so a badge holder would
            see the notice flash while the gate settles — and a viewer the
            gate could not verify would see it above the recovery. The
            notice waits for a settled gate, as the panel does. */}
        {badgeGate !== null &&
        !joinAccess.canClaim &&
        tournament.lifecycle === 'upcoming' &&
        (viewer === 'ready' || viewer === 'signedOut') ? (
          <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            {convention === null ? (
              // A parent the viewer may not open: say what stands in the
              // way without naming or linking it.
              badgeGate === 'missing' ? (
                'This event requires a confirmed convention badge.'
              ) : (
                "Your convention badge does not cover this event's date. Contact the organizer for help."
              )
            ) : badgeGate === 'missing' ? (
              <>
                This event requires a confirmed {convention.name} badge —{' '}
                <Link
                  to="/conventions/$conventionId"
                  params={{ conventionId: convention.publicCode }}
                  className="underline underline-offset-4"
                >
                  register for the convention
                </Link>{' '}
                first.
              </>
            ) : (
              <>
                Your {convention.name} badge does not cover this event&apos;s
                date.{' '}
                <Link
                  to="/conventions/$conventionId"
                  params={{ conventionId: convention.publicCode }}
                  className="underline underline-offset-4"
                >
                  Review the convention
                </Link>{' '}
                or contact the organizer.
              </>
            )}
          </p>
        ) : null}
        {publication.decklists && (
          <p className="text-sm text-muted-foreground">
            {decklistSharingLabel(publication.decklists, tournament.lifecycle)}
          </p>
        )}
        {publication.decklists && viewer !== 'pending' && (
          <EventDecklists
            key={JSON.stringify([tournament.publicCode, inviteCode, viewer])}
            publicCode={tournament.publicCode}
            inviteCode={inviteCode}
            selection={decklist}
            policy={publication.decklists}
            lifecycle={tournament.lifecycle}
            viewer={viewer}
          />
        )}
        {viewer === 'ready' && <ScheduleWarning convention={convention} />}
        {!seat && liveLine}
        {missed && (
          <MissedCheckIn
            missed={missed}
            canRejoin={line && hasOpenSeat(tournament, registeredCount, now)}
          />
        )}
        <RegistrationPanel
          tournament={tournament}
          spotsLeft={spotsLeft}
          inviteCode={inviteCode}
          personalInvitation={personalInvitation}
          suspended={suspended}
          badgeGate={badgeGate}
          joinAccess={joinAccess}
          viewer={viewer}
          firstNow={firstNow}
        />
        {seat && liveLine}
        {details ? (
          <>
            <Separator />
            <LazyMarkdownContent markdown={details} />
          </>
        ) : null}
        {line && series && (
          <LineSessions series={series} lifecycle={tournament.lifecycle} />
        )}
      </div>
      {line ? null : tournament.format === 'registration only' ? (
        <p className="text-sm text-muted-foreground">
          {tournament.lifecycle === 'cancelled'
            ? 'This event was cancelled.'
            : tournament.lifecycle === 'completed'
              ? 'Registration is closed. The confirmed roster is final.'
              : 'Registration only. Organizers can download confirmed display names.'}
        </p>
      ) : (
        <>
          <Separator />
          {tournament.lifecycle === 'cancelled' ? (
            <p className="text-xs text-muted-foreground">
              This event was cancelled. Pairings and standings stop where play
              stopped.
            </p>
          ) : null}
          {viewer === 'pending' ? (
            <Skeleton className="h-56" aria-label="Checking results access" />
          ) : (
            <TournamentPublicResults
              key={JSON.stringify([
                tournament.publicCode,
                inviteCode,
                viewer,
                publication.pairings,
                publication.standings,
              ])}
              publication={publication}
              publicCode={tournament.publicCode}
              inviteCode={inviteCode}
              lifecycle={tournament.lifecycle}
            />
          )}
        </>
      )}
    </article>
  )
}

type SeriesLink = NonNullable<PlayerTournamentEvent['series']>

// The line's page under its series: the count, the viewer's place and the
// sessions it created. One subscription, however many parts of the page read it.
function useLinePage({ publicCode, inviteCode }: SeriesLink) {
  const { user, loading } = useAppAuth()
  const read = useSeriesPage(publicCode, inviteCode, { user, loading })
  return read.state === 'ready' ? read.page : null
}

function LiveLine({ series }: { series: SeriesLink }) {
  const line = useLinePage(series)?.line
  return line ? (
    <LineStatus line={line} />
  ) : (
    <Skeleton className="h-28" aria-label="Loading the line" />
  )
}

function LineSessions({
  series,
  lifecycle,
}: {
  series: SeriesLink
  lifecycle: Tournament['lifecycle']
}) {
  const page = useLinePage(series)
  const { mine, open, others } = useSessionGroups({
    sessions: page?.sessions ?? [],
    suspended: page?.suspended ?? false,
  })
  const rest = [...open, ...others]
  return (
    <>
      {lifecycle === 'cancelled' && (
        <p className="text-sm text-muted-foreground">
          This event no longer takes players. Sessions it already created carry
          on.
        </p>
      )}
      {mine.length > 0 && (
        <Sessions
          title="Your sessions"
          rows={mine}
          inviteCode={series.inviteCode}
        />
      )}
      {rest.length > 0 && (
        <Sessions
          title={mine.length > 0 ? 'Other sessions' : 'Sessions'}
          rows={rest}
          inviteCode={series.inviteCode}
        />
      )}
    </>
  )
}

function EventDecklists({
  publicCode,
  inviteCode,
  selection,
  policy,
  lifecycle,
  viewer,
}: {
  publicCode: string
  inviteCode?: string
  selection?: DecklistSelection
  policy: NonNullable<PlayerTournamentEvent['publication']['decklists']>
  lifecycle: Tournament['lifecycle']
  viewer: Exclude<ViewerAuthGate, 'pending'>
}) {
  const { refreshAuth } = useAppAuth()
  if (viewer !== 'unverified' && policy.canView) {
    return (
      <PublicDecklists
        publicCode={publicCode}
        inviteCode={inviteCode}
        selection={selection}
      />
    )
  }
  if (!selection?.code) return null
  // RegistrationPanel already provides sign-in during registration and
  // handshake recovery whenever the signed-in session is unverified.
  if (
    viewer === 'signedOut' &&
    policy.audience === 'registered' &&
    policy.timing !== 'private' &&
    (lifecycle === 'completed' ||
      (policy.timing === 'start' &&
        (lifecycle === 'in_progress' || lifecycle === 'cancelled')))
  ) {
    return (
      <Button
        type="button"
        className="w-fit"
        onClick={() => void refreshAuth({ ensureSignedIn: true })}
      >
        <LogIn data-icon="inline-start" />
        Sign in to check this decklist
      </Button>
    )
  }
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {viewer === 'unverified'
        ? 'Verify your account below to check this decklist.'
        : 'This decklist is unavailable to you.'}
    </p>
  )
}

function RegistrationPanel({
  tournament,
  spotsLeft,
  inviteCode,
  personalInvitation,
  badgeGate,
  joinAccess,
  suspended,
  viewer,
  firstNow,
}: {
  // Replaces the clock for the first render of a page the server rendered.
  firstNow?: number
  tournament: Tournament
  spotsLeft: number
  suspended: boolean
  inviteCode?: string
  personalInvitation?: string
  // Applies to new admissions. A Claim only links an existing seat.
  badgeGate: BadgeGate
  joinAccess: PlayerTournamentEvent['joinAccess']
  // The one viewer auth gate the page resolves (TournamentDetails), shared
  // with the badge-gate notice so the two can never disagree for a frame.
  viewer: ViewerAuthGate
}) {
  const { refreshAuth } = useAppAuth()
  // Held at `undefined` until Convex auth settles (see useMyRegistration), so
  // an already-registered player never sees a flash of the register button.
  // The order and refund flag wait the same way.
  const registration = useMyRegistration(tournament._id)
  const registerSelf = useRegisterSelf()
  const cancelRegistration = useCancelMyRegistration()
  const createEntryCheckout = useAction(
    api.payments.checkout.createEntryCheckout,
  )
  const isPaid = (tournament.entryFeeCents ?? 0) > 0
  // Skipped on a free event (a null or zero fee), as the order is.
  const feePreview = useFeePreview(tournament.entryFeeCents ?? null)
  const myOrder = useMyEntryOrder(isPaid ? tournament._id : null)
  const refundFlag = useMyRefundFlag(isPaid ? tournament._id : null)
  const { busy, run } = useBusyAction()
  // Checkout leaves the page for Stripe, so its pending flag deliberately
  // stays set through the redirect (useBusyAction's run would clear it).
  const [checkoutPending, setCheckoutPending] = useState(false)
  const pending = busy || checkoutPending

  // Registration for an on-demand event opens and closes with its hours.
  const waiting = awaitsOnDemandStart(tournament)
  const clock = useClientClock({ enabled: waiting })
  const now = firstNow ?? clock
  const line = tournament.onDemand !== undefined
  // A seat in one of the line's sessions stands in for a place in the line.
  const seated = useMySeat(line || tournament.forming ? tournament._id : null)

  // The one decision of what to offer, shared with the native join screen
  // (@paper-pairings/core deriveRegistrationAction). This component only
  // renders it.
  const checkingSeat = viewer === 'ready' && line && seated === undefined
  const action = checkingSeat
    ? { kind: 'loading' as const }
    : deriveRegistrationAction({
        personalInvitation,
        tournament,
        now,
        viewer,
        registration,
        order: myOrder,
        refundFlag,
        badgeGate,
        joinAccess,
        spotsLeft,
        suspended,
      })

  const fresh = !registration || registration.entryStatus === 'cancelled'
  // Guest enrollment can replace an open form with Claim while the player
  // is typing. Discard the draft when the form stops accepting a new entry.
  const entering =
    fresh &&
    (action.kind === 'register' ||
      action.kind === 'joinQueue' ||
      action.kind === 'requestToRegister' ||
      action.kind === 'pay')
  const expectedCancelledFiling =
    registration === null && tournament.registrationFields
      ? joinAccess.cancelledGuestFiling
      : undefined
  const { inputs, answers } = useRegistrationInputs(
    entering ? tournament.registrationFields : undefined,
    pending,
    false,
    registration?.admissionRevision ?? expectedCancelledFiling,
  )
  const details =
    tournament.registrationFields &&
    registration &&
    viewer === 'ready' &&
    !fresh ? (
      <MyRegistrationDetails
        key={registration._id}
        registrationId={registration._id}
      />
    ) : null
  const runAction = (work: () => Promise<unknown>, successMessage: string) =>
    run(async () => {
      await work()
      toast.success(successMessage)
    }, 'Something went wrong')

  const closedNote = (
    <p className="text-sm text-muted-foreground">
      {line
        ? 'The line is closed.'
        : tournament.forming
          ? 'This session takes its players from the event’s line.'
          : 'Registration is closed for this event.'}
    </p>
  )
  const signInButton = (label: string) => (
    <Button
      type="button"
      onClick={() => void refreshAuth({ ensureSignedIn: true })}
    >
      <LogIn data-icon="inline-start" />
      {label}
    </Button>
  )
  const badgeGateButton = (reason: Exclude<BadgeGate, null>) => (
    <Button type="button" variant="outline" disabled className="w-fit">
      {reason === 'wrong_day'
        ? 'Your badge does not cover this date'
        : 'Convention badge required'}
    </Button>
  )
  const fullButton = (
    <Button type="button" variant="outline" disabled className="w-fit">
      {line
        ? 'The line is full'
        : tournament.format === 'registration only'
          ? 'Event is full'
          : 'Tournament is full'}
    </Button>
  )
  // A line has room for far more than anyone needs to know about.
  const spotsLeftText = line
    ? null
    : spotsLeft === 1
      ? '1 spot left'
      : `${spotsLeft} spots left`
  const spotsLeftNote = spotsLeftText && (
    <p className="text-sm text-muted-foreground">{spotsLeftText}</p>
  )
  const withdrawButton = (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() =>
        void runAction(
          () =>
            cancelRegistration({
              tournamentId: tournament._id,
              expectedRevision: registration?.admissionRevision,
            }),
          'Your registration has been withdrawn.',
        )
      }
    >
      {pending ? <Spinner /> : null}
      Withdraw registration
    </Button>
  )

  const startCheckout = async () => {
    setCheckoutPending(true)
    try {
      const outcome = await createEntryCheckout({
        expectedCancelledFiling,
        expectedRevision: registration?.admissionRevision,
        expectedHoldDay: onDemandHours(tournament)?.opensAt ?? null,
        tournamentId: tournament._id,
        inviteCode,
        personalInvitation,
        answers,
      })
      if (outcome.kind === 'registered') {
        // The organizer had enrolled this player, and the Claim handed them
        // the seat. There is nothing to pay, and the panel above
        // re-renders registered from the live registration query.
        toast.success(
          line
            ? "You're already in line — there's nothing to pay."
            : "You're already registered for this event — there's nothing to pay.",
        )
        setCheckoutPending(false)
        return
      }
      window.location.assign(outcome.url)
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not start checkout.'))
      setCheckoutPending(false)
    }
  }

  const cardHoldNote = waiting ? (
    <p className="w-full text-sm text-muted-foreground">{lineCardHold}</p>
  ) : null

  const totalPrice = feePreview ? formatCents(feePreview.totalCents) : null

  if (line && seated) return <SeatCard seat={seated} />

  switch (action.kind) {
    case 'loading':
      return (
        <Button type="button" variant="outline" disabled className="w-fit">
          <Spinner />
          Checking your registration
        </Button>
      )

    // Clerk has a user Convex could not verify (see ViewerAuthGate). The
    // viewer may well be registered, and only a verified identity can show
    // them that.
    case 'unverified':
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {UNVERIFIED_VIEWER_DESCRIPTION}
          </p>
          <UnverifiedViewerActions />
        </div>
      )

    case 'signInToCheck':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {closedNote}
          {signInButton('Sign in to check your registration')}
        </div>
      )

    case 'signIn':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {signInButton(
            line ? 'Sign in to join the line' : 'Sign in to register',
          )}
          {spotsLeftNote}
        </div>
      )

    // A confirmed seat, whatever the player's participation since: a
    // dropped or disqualified player still holds it, and an eliminated one
    // is out of contention but keeps it too.
    case 'registered': {
      const { participation, next } = action
      return (
        <div className="flex flex-wrap items-center gap-3">
          {seated && (
            <div className="w-full">
              <SeatCard seat={seated} here />
            </div>
          )}
          {details}
          {participation === 'active' ? (
            seated ? null : (
              <Badge>{line ? 'You’re in line' : "You're registered"}</Badge>
            )
          ) : (
            <Badge variant="secondary">
              {participation === 'disqualified'
                ? 'You were disqualified from this event'
                : participation === 'dropped'
                  ? 'You dropped from this event'
                  : "You've been eliminated from this event"}
            </Badge>
          )}
          {next.kind === 'cancel' ? (
            <CancelRegistrationButton
              order={isPaid ? myOrder : null}
              pending={pending}
              entryOnlyNote="Cancelling refunds the entry cost only — fees are not refunded on a repeat drop."
              successMessage={
                line
                  ? 'You’ve left the line.'
                  : seated
                    ? 'You’ve given up your seat.'
                    : 'Your registration has been cancelled.'
              }
              label={
                line ? 'Leave the line' : seated ? 'Give up my seat' : undefined
              }
              onCancel={(expectedCancellation) =>
                cancelRegistration({
                  expectedRevision: registration?.admissionRevision,
                  tournamentId: tournament._id,
                  expectedCancellation,
                })
              }
            />
          ) : next.kind === 'openPlayerView' ? (
            <>
              <Button asChild type="button">
                <Link
                  to="/tournaments/$tournamentId/play"
                  params={{ tournamentId: tournament.publicCode }}
                >
                  <Swords data-icon="inline-start" />
                  Open my player view
                </Link>
              </Button>
              {participation === 'active' ? null : (
                <p className="text-sm text-muted-foreground">
                  You can still follow standings and your match history.
                </p>
              )}
            </>
          ) : (
            // Locked for one of three reasons: the event is over, it was
            // cancelled, or the seat is out of contention (disqualified or
            // eliminated) while registration is still open, where only the
            // organizer can change it.
            <p className="text-sm text-muted-foreground">
              {tournament.lifecycle === 'completed'
                ? tournament.format === 'registration only'
                  ? 'Your place is confirmed.'
                  : 'The event has finished, so registration is closed.'
                : tournament.lifecycle === 'cancelled'
                  ? 'The event was cancelled, so registration is closed.'
                  : 'Changes to this seat are up to the organizer.'}
            </p>
          )}
        </div>
      )
    }

    // A pending entry with a payable order is past review: an approved
    // application awaiting its payment, or the player's own unfinished
    // direct checkout. Payment takes the seat. While something blocks the
    // payment (PaymentBlock), the entry stays withdrawable until the
    // event starts.
    case 'completePayment':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {myOrder?.offerExpiresAt ? (
            <p>
              Pay by {new Date(myOrder.offerExpiresAt).toLocaleString()}. A seat
              is confirmed only after payment.
            </p>
          ) : null}
          {details}
          <Badge variant="outline">
            {action.purpose === 'post_approval'
              ? 'Application approved — payment required'
              : 'Payment required to finish registering'}
          </Badge>
          {action.blocked === null ? (
            <Button
              type="button"
              disabled={pending}
              onClick={() => void startCheckout()}
            >
              {pending ? <Spinner /> : null}
              {totalPrice
                ? `Complete payment — ${totalPrice}`
                : 'Complete payment'}
            </Button>
          ) : action.blocked === 'closed' ? null : action.blocked === 'full' ? (
            fullButton
          ) : (
            badgeGateButton(action.blocked)
          )}
          {action.blocked === 'closed' ? closedNote : withdrawButton}
          {action.blocked === null
            ? (cardHoldNote ?? (
                <p className="w-full text-sm text-muted-foreground">
                  Your card is charged when you pay.
                </p>
              ))
            : null}
          {action.blocked === null && refundFlag?.repeatDropFeesKept ? (
            <RepeatCancellationNote cost="entry" />
          ) : null}
        </div>
      )

    case 'suspended':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {details}
          {action.canWithdraw ? withdrawButton : closedNote}
        </div>
      )

    // An application under organizer review, or a waitlisted entry, holds
    // no seat yet, so the only self-service action is withdrawing it.
    case 'pendingReview':
    case 'waitlisted':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {details}
          <Badge variant="outline">
            {action.kind === 'waitlisted'
              ? "You're on the waitlist"
              : 'Registration pending organizer approval'}
          </Badge>
          {action.kind === 'waitlisted' && registration?.waitlistTicket ? (
            <p className="text-sm text-muted-foreground">
              Ticket {registration.waitlistTicket}. Check back here for
              promotion. No email is sent.
            </p>
          ) : null}
          {action.canWithdraw ? withdrawButton : closedNote}
        </div>
      )

    // An organizer decision; the way back is organizer approval, never
    // self-service, so no action is offered.
    case 'rejected':
      return <Badge variant="destructive">Your registration was declined</Badge>

    case 'inviteRequired':
      return (
        <p className="text-sm text-muted-foreground">
          Invite required to register for this private event.
        </p>
      )

    case 'claim':
      return (
        <Button
          type="button"
          className="w-fit"
          disabled={pending}
          onClick={() =>
            void runAction(
              () =>
                registerSelf({
                  tournamentId: tournament._id,
                  inviteCode,
                  personalInvitation,
                  claimOnly: true,
                }),
              "You're registered. Your seat is linked to your account.",
            )
          }
        >
          {pending ? <Spinner /> : null}
          Claim your seat
        </Button>
      )
    case 'closed':
      return closedNote

    case 'opensLater':
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {line ? 'The line opens' : 'Registration opens'}{' '}
            {formatOpening(action.opensAt, tournament.timeZone)}.
          </p>
          {action.canWithdraw ? withdrawButton : null}
          {action.signIn
            ? signInButton('Sign in to check your registration')
            : null}
        </div>
      )

    case 'personalInvitationRequired':
      return (
        <p>
          Invite only. Open your personal invitation email and sign in with the
          verified address it was sent to.
        </p>
      )

    case 'full':
      return fullButton

    // The notice above the panel says what to do, linking the convention
    // page when the viewer may open it.
    case 'badgeBlocked':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {badgeGateButton(action.reason)}
          {spotsLeftNote}
        </div>
      )

    // Paid direct registration goes through Stripe Checkout: the seat is
    // taken by the payment webhook, never by a mutation from this page.
    case 'pay':
      return (
        <div className="flex flex-wrap items-center gap-3">
          {inputs}
          {details}
          <Button
            className="h-auto min-h-8 max-w-full whitespace-normal"
            type="button"
            disabled={pending}
            onClick={() => void startCheckout()}
          >
            {pending ? <Spinner /> : null}
            {personalInvitation
              ? `Accept invitation and pay${totalPrice ? ` — ${totalPrice}` : ''}`
              : totalPrice
                ? `${line ? 'Join the line' : 'Register'} — ${totalPrice}`
                : line
                  ? 'Join the line'
                  : 'Register for this event'}
          </Button>
          <p className="text-sm text-muted-foreground">
            {[
              spotsLeftText,
              feePreview &&
                `${formatCents(feePreview.entryFeeCents)} entry + ${formatCents(
                  feePreview.platformFeeCents + feePreview.processingFeeCents,
                )} fees`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {cardHoldNote}
          {action.repeatDropFeesKept ? (
            <RepeatCancellationNote cost="entry" />
          ) : null}
        </div>
      )

    // registerSelf takes the seat, or files the application in approval
    // mode; a paid application is asked for payment once approved.
    case 'register':
    case 'joinQueue':
    case 'requestToRegister': {
      const application = action.kind === 'requestToRegister'
      const queue = action.kind === 'joinQueue'
      const label = application
        ? line
          ? 'Request to join the line'
          : 'Request to register'
        : queue && action.waiting
          ? 'Join waitlist'
          : queue && action.payable
            ? 'Request payment offer'
            : line
              ? 'Join the line'
              : 'Register for this event'

      return (
        <div className="flex flex-wrap items-center gap-3">
          {inputs}
          {details}
          <Button
            className="h-auto min-h-8 max-w-full whitespace-normal"
            type="button"
            disabled={pending}
            onClick={() =>
              void runAction(
                () =>
                  registerSelf({
                    expectedCancelledFiling,
                    expectedRevision: registration?.admissionRevision,
                    tournamentId: tournament._id,
                    inviteCode,
                    personalInvitation,
                    answers,
                  }),
                application
                  ? 'Registration submitted for organizer approval.'
                  : queue
                    ? 'Entry submitted. Check your status here.'
                    : line
                      ? 'You’re in line.'
                      : "You're registered. See you at the event!",
              )
            }
          >
            {pending ? <Spinner /> : null}
            {personalInvitation ? 'Accept invitation · ' : null}
            {label}
          </Button>
          <p className="text-sm text-muted-foreground">
            {[
              queue && action.waiting ? 'Waitlist open' : spotsLeftText,
              isPaid &&
                feePreview &&
                `${formatCents(feePreview.totalCents)} due ${queue ? 'when offered' : 'after approval'}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {tournament.automaticWaitlist ? (
            <p className="text-sm text-muted-foreground">
              When full, eligible entries wait in order. Check back here for
              promotion
              {isPaid ? ' and pay within 24 hours of an offer' : ''}. No email
              is sent.
            </p>
          ) : null}
          {queue && action.payable && refundFlag?.repeatDropFeesKept ? (
            <RepeatCancellationNote cost="entry" />
          ) : null}
        </div>
      )
    }

    default:
      throw new Error(
        `Unhandled registration action: ${JSON.stringify(action satisfies never)}`,
      )
  }
}
