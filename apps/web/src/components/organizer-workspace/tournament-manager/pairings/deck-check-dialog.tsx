import { useRef, useState } from 'react'
import { useConvexConnectionState, useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { boardCardCount } from '@paper-pairings/shared/decklist'
import { isCatalogDelayed } from '@paper-pairings/shared/decklist-coverage'
import { TimeExtensionDialog } from './time-extension-dialog'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { PairingRow } from './pairing-row'
import {
  decklistExceptionText,
  decklistTag,
} from '@/components/shared/decklist-window'
import { useDeckClock } from '@/hooks/use-client-clock'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const query = api.tournaments.decklists.getTableDeckCheck
type Pairing = Omit<FunctionArgs<typeof query>, 'observation'>
type Review = NonNullable<FunctionReturnType<typeof query>>

export function DeckCheckDialog({
  available,
  row,
  onClose,
  onCloseAutoFocus,
}: {
  available: boolean
  row: PairingRow
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState()
  // Reopening after a disconnect must not reuse the last authorized result.
  const [observation] = useState(() => crypto.randomUUID())
  const [openedConnection] = useState(connectionCount)
  const [pairing] = useState<Pairing>(() => ({
    matchId: row.match._id,
    roundId: row.match.tournamentRoundId,
    tableNumber: row.match.tableNumber!,
    registrationIds: row.players.map((p) => p.playerId),
  }))
  const [ended, setEnded] = useState(false)
  const samePairing =
    available &&
    !ended &&
    row.match._id === pairing.matchId &&
    row.match.tournamentRoundId === pairing.roundId &&
    row.match.tableNumber === pairing.tableNumber &&
    row.players.length === 2 &&
    row.players.every(
      (p, i) => !p.isBye && p.playerId === pairing.registrationIds[i],
    )
  // Do not show cached boards or queue a grant after losing the live feed.
  const connected = isWebSocketConnected && connectionCount === openedConnection
  const data = useQuery(
    query,
    samePairing && connected ? { ...pairing, observation } : 'skip',
  )

  // Explain a result or loss of access without reopening on a later update.
  if (!ended && (!samePairing || data === null)) setEnded(true)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        data-sentry-block
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl print:hidden"
      >
        <DialogHeader>
          <DialogTitle>Deck check · Table {pairing.tableNumber}</DialogTitle>
          <DialogDescription>
            Current submissions for staff review only.
          </DialogDescription>
        </DialogHeader>
        {!connected ? (
          <p role="alert">
            Connection interrupted. Reopen the check once connected.
          </p>
        ) : !samePairing || data === null ? (
          <p role="alert">
            This check is no longer available. Return to Pairings.
          </p>
        ) : data === undefined ? (
          <p role="status">Loading decklists…</p>
        ) : (
          <DeckReview row={row} pairing={pairing} data={data} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DeckReview({
  row,
  pairing,
  data,
}: {
  row: PairingRow
  pairing: Pairing
  data: Review
}) {
  const revisions = data.players.map((p) => p.revision)
  const [opened] = useState(revisions)
  const updated = revisions.some((r, i) => r !== opened[i])
  return (
    <>
      <div className="grid gap-5 overflow-y-auto overscroll-contain sm:grid-cols-2">
        {data.players.map(
          ({ registrationId, playerName, revision, exception, list }) => (
            <section
              className="min-w-0 space-y-3 wrap-anywhere"
              key={registrationId}
            >
              <header>
                <h3 className="font-semibold">
                  {displayPlayerName(playerName)}{' '}
                  <span className="text-xs font-normal text-muted-foreground">
                    {decklistTag(registrationId)}
                  </span>
                </h3>
                {list && (
                  <p className="text-muted-foreground">
                    {list.corrected ? 'Staff correction' : 'Submitted'} ·
                    Revision {revision}
                  </p>
                )}
              </header>
              {list ? (
                <>
                  {list.companion && (
                    <CompanionReview
                      name={list.companion}
                      info={list.companionInfo}
                    />
                  )}
                  <Board title="Maindeck" cards={list.maindeck} />
                  <Board title="Sideboard" cards={list.sideboard} />
                </>
              ) : (
                <p>
                  {data.outdated
                    ? 'No list for this deck. Players have drafted again since lists were collected.'
                    : exception
                      ? decklistExceptionText(exception)
                      : data.collecting
                        ? 'No decklist submitted.'
                        : 'This event is not collecting decklists.'}
                </p>
              )}
            </section>
          ),
        )}
      </div>
      <DialogFooter className="sm:items-center">
        {updated && (
          <p role="status" className="mr-auto">
            A decklist changed since you opened this check. Review the latest
            entries.
          </p>
        )}
        {/* Discard a pending time form when a list or exception changes. */}
        <ExtensionAction
          key={revisions.join('-')}
          row={row}
          pairing={pairing}
          revisions={revisions}
        />
      </DialogFooter>
    </>
  )
}

function CompanionReview({
  name,
  info,
}: {
  name: string
  info: NonNullable<Review['players'][number]['list']>['companionInfo']
}) {
  const now = useDeckClock({ enabled: !!info, updatedAt: info?.updatedAt })
  const delayed = info && isCatalogDelayed(info, now)
  return (
    <div className="space-y-1 rounded-md border bg-muted p-3">
      <p className="font-medium">Declared Companion · {name}</p>
      <p className="text-xs text-muted-foreground">
        One copy included in the sideboard.
      </p>
      {!info && <p>Card data is unavailable.</p>}
      {delayed && (
        <p>Card updates are delayed. Check the current Oracle text.</p>
      )}
      {info?.lacksAbility && !delayed ? (
        <p>This card lacks the Companion ability. Review the declaration.</p>
      ) : info?.restriction ? (
        <p>
          Check the starting deck against this restriction. {info.restriction}
        </p>
      ) : (
        <p>
          Verify the Companion ability and starting deck restriction manually.
        </p>
      )}
    </div>
  )
}

function ExtensionAction({
  row,
  pairing,
  revisions,
}: {
  row: PairingRow
  pairing: Pairing
  revisions: Array<number>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button ref={trigger} onClick={() => setOpen(true)}>
        {row.match.timeExtension ? 'Edit time extension' : 'Add time extension'}
      </Button>
      {open && (
        <TimeExtensionDialog
          row={row}
          open
          finished={false}
          expectedDeckCheck={{ ...pairing, revisions }}
          onOpenChange={setOpen}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        />
      )}
    </>
  )
}

function Board({
  title,
  cards,
}: {
  title: string
  cards: Array<{ name: string; quantity: number }>
}) {
  return (
    <div>
      <h4 className="flex justify-between border-b pb-1 font-medium">
        {title} <span className="tabular-nums">{boardCardCount(cards)}</span>
      </h4>
      <ul className="mt-1 space-y-1">
        {cards.map((card) => (
          <li key={card.name} className="flex gap-2">
            <span className="min-w-6 text-right text-muted-foreground tabular-nums">
              {card.quantity}
            </span>
            {card.name}
          </li>
        ))}
      </ul>
    </div>
  )
}
