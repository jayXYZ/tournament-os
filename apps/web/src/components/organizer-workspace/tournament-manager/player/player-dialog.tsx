import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName, formatRecord } from '@paper-pairings/core'
import { effectiveRegistrationStatus } from '@paper-pairings/shared/registration-status'
import { useManagedTournament } from '../tournament-manager-context'
import { PlayerDecklist } from './player-decklist'
import { useRegistrationActions } from './registration-actions'
import { registrationStatusTone } from './registration-status'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { paymentStatusPresentation } from '@/components/organizer-workspace/paid-event/roster-badges'
import { decklistExceptionText } from '@/components/shared/decklist-window'
import { StatusDot } from '@/components/shared/status-dot'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DataList,
  DataListItem,
  DataListLabel,
  DataListValue,
} from '@/components/ui/data-list'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

type RegistrationId = Id<'tournamentRegistrations'>

type PlayerDetail = NonNullable<
  FunctionReturnType<typeof api.tournaments.registrations.getRegistrationDetail>
>

const registeredFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const PlayerDialogContext = createContext<
  ((registrationId: RegistrationId, opener: HTMLElement) => void) | null
>(null)

// One player dialog for the whole tournament manager. Every organizer list
// that names a player (roster, pairings, standings, seatings) opens it by
// registration id through PlayerNameButton, so the dialog fetches its own
// live row instead of trusting whatever the list happened to hold.
export function PlayerDialogProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [registrationId, setRegistrationId] = useState<RegistrationId | null>(
    null,
  )
  const opener = useRef<HTMLElement>(null)
  // Stable, so opening the dialog doesn't re-render every name in the list.
  const open = useCallback((id: RegistrationId, from: HTMLElement) => {
    opener.current = from
    setRegistrationId(id)
  }, [])
  return (
    <PlayerDialogContext.Provider value={open}>
      {children}
      {registrationId !== null ? (
        <PlayerDialog
          // Keyed so switching players never carries one player's expanded
          // decklist or pending confirmation over to the next.
          key={registrationId}
          registrationId={registrationId}
          onClose={() => setRegistrationId(null)}
          restoreFocus={() => {
            if (opener.current?.isConnected) {
              opener.current.focus()
              return
            }
            // The change made here can take the name off its list, such as a
            // player approved from a filtered roster. Stay on the page.
            // The page's scroller takes focus only for this: left focusable,
            // it would take every click on blank space and send Tab to the top.
            const view = document.querySelector<HTMLElement>(
              '[data-slot=admin-view]',
            )
            if (!view) return
            view.tabIndex = -1
            view.addEventListener(
              'blur',
              () => view.removeAttribute('tabindex'),
              { once: true },
            )
            view.focus({ preventScroll: true })
          }}
        />
      ) : null}
    </PlayerDialogContext.Provider>
  )
}

// A player's name as the way into their dialog. It keeps the weight and
// color of the plain name it replaces, so tables read as before, and only
// the hover underline says it can be pressed. Outside a PlayerDialogProvider
// it is just the name.
export function PlayerNameButton({
  registrationId,
  name,
  disabled,
  className,
}: {
  registrationId: RegistrationId
  // The label as the list already shows it (displayPlayerName applied).
  name: string
  // True while the row may be a stale search result, so nobody acts on a
  // player they were not looking for.
  disabled?: boolean
  className?: string
}) {
  const openPlayer = useContext(PlayerDialogContext)
  if (openPlayer === null) {
    return <span className={className}>{name}</span>
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      disabled={disabled}
      className={cn(
        // The padding makes a 24px target where names stack in a table.
        'cursor-pointer rounded-(--radius-1) py-0.5 text-left font-medium text-inherit underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid disabled:cursor-default disabled:no-underline',
        className,
      )}
      onClick={(event) => openPlayer(registrationId, event.currentTarget)}
    >
      {name}
    </button>
  )
}

function PlayerDialog({
  registrationId,
  onClose,
  restoreFocus,
}: {
  registrationId: RegistrationId
  onClose: () => void
  restoreFocus: () => void
}) {
  const detail = useQuery(api.tournaments.registrations.getRegistrationDetail, {
    registrationId,
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        // Radix only knows how to return focus to its own trigger, and this
        // dialog is opened by whichever name was pressed.
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
        // One shrinkable column: a grid track otherwise grows to its widest
        // child, so a long name or a row of status buttons would push the
        // panel's content past its edge instead of wrapping.
        className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg"
      >
        {detail === undefined ? (
          <>
            <DialogTitle className="sr-only">Loading player</DialogTitle>
            <div className="flex items-center gap-3">
              <Skeleton className="size-12 rounded-full" />
              <Skeleton className="h-7 w-48" />
            </div>
            <Skeleton className="h-24" />
          </>
        ) : detail === null ? (
          <DialogHeader>
            <DialogTitle>Player not found</DialogTitle>
            <p className="text-sm text-muted-foreground">
              This registration no longer exists.
            </p>
          </DialogHeader>
        ) : (
          <PlayerDetailBody detail={detail} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PlayerDetailBody({ detail }: { detail: PlayerDetail }) {
  const { tournament } = useManagedTournament()
  const registrationOnly = tournament.format === 'registration only'
  const lastAction = useRef<HTMLButtonElement>(null)
  const statusSection = useRef<HTMLElement>(null)
  // Back to the button that asked, or to its section once the change has
  // taken that button away.
  function focusAction() {
    const button = lastAction.current
    if (button?.isConnected && !button.disabled) button.focus()
    else statusSection.current?.focus()
  }
  const { actions, dialogs, busy } = useRegistrationActions(detail, {
    registrationOnly,
    fields: tournament.registrationFields,
    restoreFocus: focusAction,
  })
  const [showDecklist, setShowDecklist] = useState(false)
  const statusHeading = useId()

  const { registration, profile, standing } = detail
  const name = displayPlayerName(detail.playerName)
  const status = registrationOnly
    ? registration.entryStatus
    : effectiveRegistrationStatus(registration)
  const hasDecklist = registration.decklistId !== undefined
  const isPaidEvent = (tournament.entryFeeCents ?? 0) > 0
  const available = actions.filter((action) => action.available)
  // The button in use also loses focus when the live row takes it away or
  // refuses it after its dialog has closed, or while an action that needs no
  // dialog disables it.
  const offered = available
    .map((action) => `${action.key}:${action.disabled}`)
    .join()
  useEffect(() => {
    const button = lastAction.current
    const focused = document.activeElement
    // Browsers take focus from a disabled button only after this runs.
    const losing = focused === button && button?.disabled
    if (!busy && button && (losing || focused === document.body)) focusAction()
  }, [offered, busy])

  return (
    <>
      <DialogHeader className="flex-row items-center gap-3 pr-8">
        {profile?.avatarUrl ? (
          <img
            src={profile.avatarUrl}
            alt=""
            className="size-12 shrink-0 rounded-full object-cover"
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold text-muted-foreground"
          >
            {name.trim().charAt(0).toUpperCase() || '?'}
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          {/* Wraps rather than truncates: the dialog is where an organizer
              reads the whole name, or the whole email of an unnamed entry. */}
          <DialogTitle className="min-w-0 [overflow-wrap:anywhere]">
            {profile ? (
              <Link
                to="/users/$publicCode"
                params={{ publicCode: String(profile.publicCode) }}
                className="group/profile rounded-(--radius-1) underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
              >
                {name}
                <ArrowUpRight
                  aria-hidden="true"
                  className="ml-1 inline size-4 align-[-0.1em] text-muted-foreground group-hover/profile:text-foreground"
                />
                <span className="sr-only">(view player profile)</span>
              </Link>
            ) : (
              name
            )}
          </DialogTitle>
          {profile || detail.awaitingPlayerDetails ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {profile ? <span>Player #{profile.publicCode}</span> : null}
              {/* An entry with no usable name yet: labelled above by its
                  email (organizer-only), and holding the start until it is
                  named, resolved by the player, or removed. */}
              {detail.awaitingPlayerDetails ? (
                <Badge variant="outline">Awaiting player details</Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogHeader>

      <DataList className="border-t border-border pt-4">
        <DataListItem>
          <DataListLabel>Status</DataListLabel>
          <DataListValue>
            <StatusDot
              tone={registrationStatusTone[status]}
              className="text-sm capitalize"
            >
              {status}
            </StatusDot>
          </DataListValue>
        </DataListItem>
        {isPaidEvent ? (
          <DataListItem>
            <DataListLabel>Payment</DataListLabel>
            <DataListValue>
              {detail.paymentStatus ? (
                <StatusDot
                  tone={paymentStatusPresentation[detail.paymentStatus].tone}
                  className="text-sm"
                >
                  {paymentStatusPresentation[detail.paymentStatus].label}
                </StatusDot>
              ) : (
                <span className="font-normal text-muted-foreground">
                  No payment on file
                </span>
              )}
            </DataListValue>
          </DataListItem>
        ) : null}
        <DataListItem>
          <DataListLabel>Registered</DataListLabel>
          <DataListValue>
            {registeredFormatter.format(registration.createdAt)}
          </DataListValue>
        </DataListItem>
        {standing ? (
          <DataListItem>
            <DataListLabel>Standing</DataListLabel>
            <DataListValue className="tabular-nums">
              {/* A disqualified player keeps their record but no placement. */}
              {standing.rank === null ? 'Unranked' : `Rank ${standing.rank}`}
              <span className="font-normal text-muted-foreground">
                {' · '}
                {formatRecord(
                  standing.matchWins,
                  standing.matchLosses,
                  standing.matchDraws,
                )}
                {' · '}
                {standing.matchPoints}{' '}
                {standing.matchPoints === 1 ? 'point' : 'points'}
              </span>
            </DataListValue>
          </DataListItem>
        ) : null}
        {/* Shown whenever there is a list to open or a staff exception on
            file, and — as "Not submitted" — whenever the event collects
            them, so a missing list is visible before a deck check rather
            than discovered at one. */}
        {hasDecklist ||
        registration.decklistException ||
        (!registrationOnly && tournament.decklistRequired) ? (
          <DataListItem>
            <DataListLabel>Decklist</DataListLabel>
            <DataListValue>
              {hasDecklist ? (
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 break-words">
                    {registration.deckName ?? (
                      <span className="font-normal text-muted-foreground">
                        Unnamed deck
                      </span>
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={showDecklist}
                    onClick={() => setShowDecklist((shown) => !shown)}
                  >
                    {showDecklist ? 'Hide decklist' : 'View decklist'}
                    <ChevronDown
                      data-icon="inline-end"
                      className={cn(
                        'transition-transform',
                        showDecklist && 'rotate-180',
                      )}
                    />
                  </Button>
                </span>
              ) : (
                <span className="font-normal text-muted-foreground">
                  {registration.decklistException
                    ? decklistExceptionText(registration.decklistException)
                    : 'Not submitted'}
                </span>
              )}
            </DataListValue>
          </DataListItem>
        ) : null}
      </DataList>

      {hasDecklist && showDecklist ? (
        <PlayerDecklist registrationId={registration._id} />
      ) : null}

      <section
        ref={statusSection}
        tabIndex={-1}
        aria-labelledby={statusHeading}
        className="flex flex-col gap-2 border-t border-border pt-4 outline-none"
      >
        <h3
          id={statusHeading}
          className="flex items-center gap-2 text-sm font-medium"
        >
          Change registration status
          {busy ? <Spinner className="size-3.5" /> : null}
        </h3>
        {available.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No status changes are available for this player right now.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {available.map((action) => (
              <Button
                key={action.key}
                type="button"
                variant={action.destructive ? 'destructive' : 'outline'}
                disabled={action.disabled}
                aria-describedby={
                  action.refusal ? `${statusHeading}-${action.key}` : undefined
                }
                // Focus is enough: a button nobody pressed can be refused too.
                // Safari gives a clicked button none, so a press counts as well.
                onFocus={(event) => {
                  lastAction.current = event.currentTarget
                }}
                onClick={(event) => {
                  lastAction.current = event.currentTarget
                  action.onSelect()
                }}
              >
                <action.icon data-icon="inline-start" />
                {action.label}
              </Button>
            ))}
          </div>
        )}
        {available.map(
          (action) =>
            action.refusal && (
              <p
                key={action.key}
                id={`${statusHeading}-${action.key}`}
                className="text-sm text-muted-foreground"
              >
                {action.refusal}
              </p>
            ),
        )}
      </section>
      {dialogs}
    </>
  )
}
