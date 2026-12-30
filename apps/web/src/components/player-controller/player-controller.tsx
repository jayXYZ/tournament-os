import { formatVenue } from '@paper-pairings/shared'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useConvexConnectionState } from 'convex/react'
import { Link, Navigate } from '@tanstack/react-router'
import {
  describeHeaderBadge,
  myMatchTimeExtension,
  useMatchDuringReconnect,
  useMyCurrentMatch,
  useMyDecklist,
  usePairingAlert,
  useRoundTimer,
} from '@paper-pairings/core'
import {
  ChevronRight,
  ListOrdered,
  Menu,
  ScrollText,
  Swords,
} from 'lucide-react'
import { CurrentMatchCard } from './current-match-card'
import { MoreTab } from './more-tab'
import { PlayerAccessShell } from './player-access-shell'
import { StandingsList } from './standings-list'
import { usePlayerTournamentAccess } from './use-player-tournament-access'
import type { ReactNode } from 'react'
import type { MyCurrentMatch, RoundTimer } from '@paper-pairings/core'
import type { MatchTimeExtension } from '@paper-pairings/shared/timer-utils'
import type { PlayerTournamentEvent } from './use-player-tournament-access'
import { SuspendedEventNotice } from '@/components/suspended-event-notice'
import { ScheduleWarning } from '@/components/tournaments/schedule-warning'
import { formatTournamentDateLong } from '@/components/tournaments/tournament-display'
import { PublicDecklists } from '@/components/public-decklists'
import { RoundTimerPill } from '@/components/shared/round-timer-indicator'
import { SectionStack } from '@/components/shared/section-stack'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { decklistWindow } from '@/components/shared/decklist-window'
import { useClientClock } from '@/hooks/use-client-clock'
import { useLiveConvention } from '@/hooks/use-live-convention'
import { useIsDesktop } from '@/hooks/use-desktop'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

type ControllerTab = 'match' | 'standings' | 'more'

export function PlayerController({ publicCode }: { publicCode: string }) {
  const access = usePlayerTournamentAccess(publicCode)
  if (
    access.state !== 'notFound' &&
    access.event?.tournament.format === 'registration only'
  )
    return (
      <Navigate
        to="/tournaments/$tournamentId"
        params={{ tournamentId: publicCode }}
        replace
      />
    )

  // publicCode comes synchronously from the route, so the header's
  // event-page link can render from the very first paint instead of popping
  // in once queries resolve. Every state passes it except notFound: there is
  // no event page for a code that resolved to nothing, so the link shows
  // while the outcome is unknown and drops out only once not-found is
  // certain — a pop-out on that error path, never a pop-in on the happy path.
  const eventPageAction = (
    <SiteShellBackLink
      to="/tournaments/$tournamentId"
      params={{ tournamentId: publicCode }}
    >
      Event page
    </SiteShellBackLink>
  )

  if (access.state !== 'ready') {
    return (
      <SiteShell
        subtitle="Player controller"
        actions={access.state === 'notFound' ? undefined : eventPageAction}
        appBar
        toaster
      >
        <PlayerAccessShell
          access={access}
          publicCode={publicCode}
          signIn={{
            title: 'Sign in to play',
            description:
              'Sign in to see your pairings and report match results.',
          }}
          notRegistered={{
            icon: Swords,
            description:
              'Only players with a confirmed registration can use the player controller for this event.',
          }}
        />
      </SiteShell>
    )
  }

  return (
    <ControllerReady
      key={access.registration._id}
      registrationId={access.registration._id}
      publicCode={publicCode}
      event={access.event}
      eventPageAction={eventPageAction}
    />
  )
}

// Mounted only in the `ready` access state, so its subscriptions exist only
// while the viewer holds a confirmed registration — the player queries
// reject anything less (the server's requireRegisteredPlayer), and losing
// the registration unmounts this subtree on the same client transition.
function ControllerReady({
  registrationId,
  publicCode,
  event,
  eventPageAction,
}: {
  publicCode: string
  event: PlayerTournamentEvent
  registrationId: MyCurrentMatch['myRegistrationId']
  eventPageAction: ReactNode
}) {
  const convention = useLiveConvention(event.convention, 'ready')
  const typedTournamentId = event.tournament._id
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState()
  const view = useMyCurrentMatch(
    typedTournamentId,
    Math.max(1, connectionCount),
  )
  const currentMatch = useMatchDuringReconnect(
    view,
    registrationId,
    connectionCount,
  )
  // The page's only getMyDecklist subscription — it feeds both the phone
  // decklist callout and the More tab's DecklistCard (passed down as a prop),
  // and it is skipped entirely while the event does not collect decklists.
  const myDecklist = useMyDecklist(
    event.tournament.decklistRequired ? typedTournamentId : null,
    // This page shows no legality verdict, so the minute clock is enough.
    useClientClock({ enabled: event.tournament.decklistRequired }),
  )
  const [tab, setTab] = useState<ControllerTab>('match')
  // Tabs the player has opened at least once. Below `lg` a panel mounts only
  // after its tab is first visited, so a phone parked on the Match tab holds
  // no live subscriptions for standings or match history it never looks at;
  // once visited, a panel stays mounted (CSS-hidden) so returning to its tab
  // is instant. From `lg` up all three panels are visible at once and count
  // as visited, so they remain mounted if the viewport later shrinks.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<ControllerTab>>(
    () => new Set(['match']),
  )
  const isDesktop = useIsDesktop()
  const [visible, setVisible] = useState(
    () => typeof document !== 'undefined' && !document.hidden,
  )
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  const matchPanel = useRef<HTMLElement>(null)
  const [inView, setInView] = useState(true)
  useEffect(() => {
    const panel = matchPanel.current
    if (!panel || !isDesktop || typeof IntersectionObserver === 'undefined')
      return
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.intersectionRatio >= 0.5),
      { threshold: 0.5, rootMargin: '-60px 0px 0px 0px' },
    )
    observer.observe(panel)
    return () => observer.disconnect()
  }, [isDesktop])
  const { alert, setFocused, setHovered, dismiss } = usePairingAlert(
    view?.myRegistrationId === registrationId ? view : undefined,
    visible && isWebSocketConnected,
    isDesktop ? inView : tab === 'match',
  )

  useEffect(() => {
    if (!isDesktop) return

    setVisitedTabs((prev) =>
      prev.size === 3
        ? prev
        : new Set<ControllerTab>(['match', 'standings', 'more']),
    )
  }, [isDesktop])

  const selectTab = (next: ControllerTab) => {
    setTab(next)
    setVisitedTabs((prev) => (prev.has(next) ? prev : new Set(prev).add(next)))
  }
  const panelMounted = (panel: ControllerTab) =>
    isDesktop || visitedTabs.has(panel)

  // Rendered twice — in the sticky phone app bar below `lg`, and in the
  // sticky status strip under the desktop heading from `lg` up — so the live
  // round state stays pinned in view at every viewport width. Both copies
  // read the RoundTimerProvider wrapped around the layout below through
  // LiveTimerPill; when the timer is idle and no badge applies this renders
  // nothing at all, which both slots rely on.
  const liveStatus = (
    <>
      <LiveTimerPill
        // A seated player's badge already names this clock.
        label={
          event.tournament.roundTimer?.roundId || currentMatch?.kind === 'draft'
            ? undefined
            : 'Deck building'
        }
      />
      {currentMatch ? <HeaderBadge currentMatch={currentMatch} /> : null}
    </>
  )
  const showDecklistCallout =
    myDecklist !== undefined &&
    myDecklist !== null &&
    myDecklist.decklist === null &&
    myDecklist.submissionOpen

  return (
    // No timer until the match view has loaded: the round's own clock would
    // otherwise show for a moment to a player whose match is extended.
    <RoundTimerProvider
      timer={currentMatch === undefined ? null : event.tournament.roundTimer}
      extension={myMatchTimeExtension(currentMatch)}
    >
      <SiteShell
        subtitle="Player controller"
        actions={eventPageAction}
        toaster
        appBar={
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {event.tournament.name}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Player controller
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">{liveStatus}</div>
          </div>
        }
        bottomBarLgHidden
        bottomBar={
          // -mx-4 bleeds the tab buttons across the bar column's px-4 inset
          // on phones, restoring full-width native-tab-bar tap targets; from
          // `sm` up they realign with the content column like the rest of
          // the bar.
          <nav className="-mx-4 grid grid-cols-3 sm:mx-0">
            <TabButton
              icon={Swords}
              label="Match"
              active={tab === 'match'}
              onClick={() => selectTab('match')}
            />
            <TabButton
              icon={ListOrdered}
              label="Standings"
              active={tab === 'standings'}
              onClick={() => selectTab('standings')}
            />
            <TabButton
              icon={Menu}
              label="More"
              active={tab === 'more'}
              onClick={() => selectTab('more')}
            />
          </nav>
        }
      >
        <div role="status" className="sr-only" aria-atomic="true">
          {alert?.text}
        </div>
        {alert?.toast && (
          <div
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="fixed left-[calc(var(--safe-left)+1rem)] right-[calc(var(--safe-right)+1rem)] bottom-[calc(var(--bottom-clearance)+1rem)] z-20 mx-auto flex max-w-sm flex-wrap items-center justify-between gap-2 rounded-lg border bg-popover px-4 py-2 text-sm font-semibold text-popover-foreground shadow-lg"
          >
            <span aria-hidden="true">{alert.text}</span>
            <Button
              type="button"
              variant="secondary"
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onClick={() => {
                dismiss()
                selectTab('match')
                if (isDesktop)
                  matchPanel.current?.scrollIntoView({ block: 'center' })
              }}
            >
              View match
            </Button>
          </div>
        )}
        <div className="hidden pt-8 lg:block">
          <WorkspacePageHeader title={event.tournament.name} />
        </div>
        <SuspendedEventNotice
          suspended={event.suspended}
          lifecycle={event.tournament.lifecycle}
        />

        {/* Desktop stand-in for the phone app bar: no site chrome is sticky
            at `lg`, so the live round status rides this slim strip, which
            pins to the viewport top while long content (standings) scrolls.
            It must hold nothing but the status pills — the `empty:` variant
            is what collapses the strip (rule and all) whenever the timer is
            idle and there is no badge, the same conditions that blank the app
            bar's status slot on phones. */}
        <div
          data-site-sticky
          className="sticky top-0 z-10 mt-6 hidden items-center justify-end gap-2 border-b border-border bg-background pt-[calc(var(--safe-top)+0.5rem)] pb-2 lg:flex lg:empty:hidden"
        >
          {liveStatus}
        </div>

        {/* One column of cards behind a tab bar on phones; a two-column grid
            with everything visible at once from `lg` up. Sections render only
            where panelMounted says so — see the visitedTabs comment — while
            the class ternaries keep visited-but-inactive sections CSS-hidden
            below `lg`. The column wrappers use `contents` below `lg` so
            hidden or unmounted sections never leave stray grid rows (and
            gaps) behind. */}
        <div className="grid gap-4 pt-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-6 lg:pt-8">
          <div className="contents lg:grid lg:gap-6">
            {showDecklistCallout ? (
              <DecklistCallout
                deadline={myDecklist.deadline}
                timeZone={myDecklist.timeZone}
                publicCode={publicCode}
                className="lg:hidden"
              />
            ) : null}
            {panelMounted('match') ? (
              <section
                ref={matchPanel}
                tabIndex={-1}
                aria-label="Current match"
                className={cn(
                  tab === 'match' ? 'grid gap-4' : 'hidden lg:grid',
                  'lg:gap-6',
                )}
              >
                {event.tournament.lifecycle === 'registration' && (
                  <div className="text-sm text-muted-foreground">
                    <p>
                      Starts ·{' '}
                      {formatTournamentDateLong(
                        event.tournament.startDate,
                        event.tournament.timeZone,
                      )}
                    </p>
                    {event.tournament.venue && (
                      <p>{formatVenue(event.tournament.venue)}</p>
                    )}
                  </div>
                )}
                {view?.myRegistrationId === registrationId && (
                  <ScheduleWarning convention={convention} />
                )}
                <CurrentMatchCard
                  fallbackFocusRef={matchPanel}
                  tournamentId={typedTournamentId}
                  currentMatch={currentMatch}
                  live={isWebSocketConnected && view !== undefined}
                />
              </section>
            ) : null}
            {panelMounted('more') ? (
              <SectionStack
                as="section"
                aria-label="Tournament options"
                className={tab === 'more' ? undefined : 'hidden lg:flex'}
              >
                {event.publication.decklists?.canView && (
                  <div>
                    <PublicDecklists publicCode={publicCode} />
                  </div>
                )}
                <MoreTab
                  tournamentId={typedTournamentId}
                  publicCode={publicCode}
                  collectsDecklists={event.tournament.decklistRequired}
                  currentMatch={currentMatch}
                  myDecklist={myDecklist}
                />
              </SectionStack>
            ) : null}
          </div>
          <div className="contents lg:block">
            {panelMounted('standings') ? (
              <section
                aria-label="Standings"
                className={cn(
                  tab === 'standings' ? 'grid gap-4' : 'hidden lg:grid',
                )}
              >
                <StandingsList tournamentId={typedTournamentId} />
              </section>
            ) : null}
          </div>
        </div>
      </SiteShell>
    </RoundTimerProvider>
  )
}

// The page's only ticking round-timer state. Keeping the useRoundTimer call
// (and its 500ms setNow interval) inside this provider instead of
// ControllerReady means a tick re-renders just the provider — and, because
// ControllerReady hands it an unchanged `children` element, React bails out
// of the whole layout subtree and re-renders only the LiveTimerPill context
// consumers in the two status slots. F12's one-interval property still holds:
// this is the /play subtree's single useRoundTimer, mounted once around the
// confirmed-entry layout; the earlier states render no status slot and no
// provider, so no timer state ticks there at all.
const RoundTimerContext = createContext<ReturnType<
  typeof useRoundTimer
> | null>(null)

// The player's own clock: the round timer shifted by their match's time
// extension when staff granted one (shared timer-utils extendRoundTimer).
function RoundTimerProvider({
  timer,
  extension,
  children,
}: {
  timer: RoundTimer | null | undefined
  extension: MatchTimeExtension | null
  children: ReactNode
}) {
  const snapshot = useRoundTimer(timer, extension)
  return (
    <RoundTimerContext.Provider value={snapshot}>
      {children}
    </RoundTimerContext.Provider>
  )
}

// Presentational pill fed from RoundTimerContext, one per status slot. Like
// RoundTimerPill it renders nothing while the timer is idle, so the `:empty`
// collapse of the slots keeps working.
function LiveTimerPill({ label }: { label: string | undefined }) {
  const snapshot = useContext(RoundTimerContext)
  return snapshot ? <RoundTimerPill snapshot={snapshot} label={label} /> : null
}

// One-tap path to the decklist page while a list is still missing
// and submission is open; disappears on its own once the list is in (or the
// window closes), so it never nags mid-event. Phone-only: the desktop grid
// always shows the decklist card with its submit button, so a second prompt
// would be noise.
function DecklistCallout({
  deadline,
  timeZone,
  publicCode,
  className,
}: {
  publicCode: string
  deadline?: number
  timeZone: string
  className?: string
}) {
  return (
    <Link
      to="/tournaments/$tournamentId/decklist"
      params={{ tournamentId: publicCode }}
      className={cn(
        'flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5 transition-colors hover:bg-primary/10',
        className,
      )}
    >
      <ScrollText className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">Submit your decklist</span>
        <span className="block text-xs text-muted-foreground">
          {decklistWindow(deadline, timeZone)}
        </span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    </Link>
  )
}

function HeaderBadge({ currentMatch }: { currentMatch: MyCurrentMatch }) {
  const badge = describeHeaderBadge(currentMatch)
  return badge ? <Badge variant={badge.tone}>{badge.label}</Badge> : null
}

function TabButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Swords
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex flex-col items-center gap-1 py-2.5 text-xs transition-colors',
        active ? 'text-foreground' : 'text-muted-foreground',
      )}
    >
      <Icon className="size-5" aria-hidden="true" />
      {label}
    </button>
  )
}
