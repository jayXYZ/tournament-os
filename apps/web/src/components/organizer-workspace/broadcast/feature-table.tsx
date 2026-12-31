import { Fragment, useState } from 'react'
import { useMutation } from 'convex/react'
import { ArrowLeftRight, Minus, Pencil, Plus } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  maxGameWinsGiven,
  requiredGameWins,
} from '@paper-pairings/shared/match-structure'
import { MatchEntry } from './match-entry'
import { MatchPicker } from './match-picker'
import { TrackerStatus } from './output-status'
import { PlayerTextDialog } from './player-text-dialog'
import { playerLabel, shownText, withLifeChange } from './desk'
import type { Match, Player, Table } from './desk'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import type { ReactNode } from 'react'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'

const DOUBLE_TAP_MS = 1000

// Keeps a control busy past the second tap of a double tap, which would
// otherwise act on what the first one just changed. A failure ends it at once.
const heldForDoubleTap = (press: Promise<unknown>) =>
  Promise.all([
    press,
    new Promise((resolve) => setTimeout(resolve, DOUBLE_TAP_MS)),
  ])

// One feature table: what is on it, and the live game shown over it.
// Dialogs render outside the desk's disabled fieldset, so they close themselves
// while it is offline.
export function FeatureTable({
  decklistRequired,
  decks = [],
  offline,
  table,
  tournamentId,
  trackerSeenAt,
}: {
  /** Whether the event collects lists, so a missing one is worth saying. */
  decklistRequired: boolean
  /** What the deck overlays for this table show. */
  decks?: FunctionReturnType<typeof api.broadcasts.cards.decks>
  offline: boolean
  table: Table
  /** Null without an event, when matches are typed in. */
  tournamentId: Id<'tournaments'> | null
  /** When the life tracker at this table last reported, if one is connected. */
  trackerSeenAt?: number
}) {
  const { assignmentRevision, featureTableId, label, match, state } = table
  const target = { featureTableId, assignmentRevision }
  const withoutPicture = [
    ...new Set(decks.flatMap((deck) => deck.withoutPicture)),
  ]
  const setLeft = useMutation(api.broadcasts.desk.setLeftPlayer)
  const clear = useMutation(api.broadcasts.desk.clear)
  const finish = useMutation(api.broadcasts.desk.finishGame)
  // The assignment the picker was opened for. If another producer changes the
  // match meanwhile, the picker closes instead of replacing theirs.
  const [picking, setPicking] = useState<number | null>(null)
  const dialog = {
    open: !offline && picking === assignmentRevision,
    onOpenChange: () => setPicking(null),
    table,
  }
  const { busy, run } = useBusyAction()
  const ending = useBusyAction()
  // The next game is ready as soon as this one ends, so a double tap would win
  // both. No real game is over this fast.
  const endGame = (
    { gameNumber }: Match,
    winner: Player['registrationId'] | null,
  ) =>
    void ending.run(
      () => heldForDoubleTap(finish({ ...target, gameNumber, winner })),
      'Could not record the game.',
    )

  return (
    <article
      aria-label={label}
      className="@container flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{label}</h2>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {match
              ? [
                  match.roundName,
                  match.tableNumber !== null && `Table ${match.tableNumber}`,
                  `Game ${match.gameNumber}`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'No match on this table'}
          </p>
          <TrackerStatus seenAt={trackerSeenAt} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="lg"
            variant={match?.isCurrentRound ? 'outline' : 'default'}
            onClick={() => setPicking(assignmentRevision)}
          >
            {match
              ? 'Change match'
              : tournamentId
                ? 'Choose match'
                : 'Enter match'}
          </Button>
          {state !== 'empty' && (
            <ConfirmActionDialog
              // Closes if another producer changes the match.
              key={`${assignmentRevision}-${offline}`}
              trigger={
                <Button type="button" size="lg" variant="ghost">
                  Clear
                </Button>
              }
              title={`Clear ${label}?`}
              description="The overlay stays up without players, and the life totals and games are discarded."
              actionLabel="Clear table"
              onConfirm={async () => {
                await clear(target)
              }}
              failureMessage="Could not clear the table."
            />
          )}
        </div>
      </div>

      {state === 'gone' && (
        <Notice alert>
          The match on this table is no longer paired, so the overlay shows no
          players. Choose a match.
        </Notice>
      )}
      {match && !match.isCurrentRound && (
        <Notice>
          This match is from {match.roundName}. Choose a match from the current
          round when you are ready.
        </Notice>
      )}
      {match?.held && (
        <Notice>
          Players cannot see these pairings yet. The overlay shows them now.
        </Notice>
      )}
      {match?.recordsHeld && (
        <Notice>
          Players cannot see these standings yet. The overlay shows the records
          now.
        </Notice>
      )}
      {match?.decksOutdated && (
        <Notice>
          Decks are hidden because the lists are from an earlier draft. Edit a
          player to type one.
        </Notice>
      )}
      {decklistRequired &&
        decks.map(
          ({ hasList, side }) =>
            !hasList && (
              <Notice key={side}>
                The {side} player has no decklist, so the {side} deck overlay
                shows no cards.
              </Notice>
            ),
        )}
      {withoutPicture.length > 0 && (
        <Notice>
          The deck overlays show a name in place of a picture for{' '}
          {new Intl.ListFormat('en').format(withoutPicture)}.
        </Notice>
      )}

      {match && (
        // A press held while the match changes must not count for the next one,
        // so every control for a match is replaced with it.
        <Fragment key={`match-${assignmentRevision}`}>
          <div className="grid gap-4 @2xl:grid-cols-2">
            {match.players.map((player, index) => (
              <PlayerControls
                key={player.registrationId}
                manual={!tournamentId}
                match={match}
                ending={ending.busy}
                onWon={() => endGame(match, player.registrationId)}
                offline={offline}
                player={player}
                side={index === 0 ? 'Left' : 'Right'}
                table={table}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    heldForDoubleTap(
                      setLeft({
                        ...target,
                        registrationId: match.players[1].registrationId,
                      }),
                    ),
                  'Could not swap the players.',
                )
              }
            >
              <ArrowLeftRight data-icon="inline-start" />
              Swap sides
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={ending.busy || isDecided(match)}
              onClick={() => endGame(match, null)}
            >
              Drawn game
            </Button>
          </div>
        </Fragment>
      )}
      {tournamentId ? (
        <MatchPicker
          key={assignmentRevision}
          {...dialog}
          tournamentId={tournamentId}
        />
      ) : (
        <MatchEntry key={assignmentRevision} {...dialog} />
      )}
    </article>
  )
}

function isDecided(match: Match) {
  const needed = requiredGameWins(match.bestOf)
  return match.players.some((player) => player.gamesWon >= needed)
}

export function Notice({
  alert,
  children,
}: {
  alert?: boolean
  children: ReactNode
}) {
  return (
    <p
      role={alert ? 'alert' : undefined}
      className={
        alert
          ? 'rounded-(--radius-2) bg-red-a3 px-3 py-2 text-sm text-red-a11'
          : 'rounded-(--radius-2) bg-gray-a3 px-3 py-2 text-sm'
      }
    >
      {children}
    </p>
  )
}

function PlayerControls({
  ending,
  manual,
  match,
  offline,
  onWon,
  player,
  side,
  table,
}: {
  /** Whether a game was just ended, by either player or as a draw. */
  ending: boolean
  /** Whether the match was typed in. */
  manual: boolean
  match: Match
  offline: boolean
  onWon: () => void
  player: Player
  side: 'Left' | 'Right'
  table: Table
}) {
  const { registrationId } = player
  const target = {
    featureTableId: table.featureTableId,
    assignmentRevision: table.assignmentRevision,
    gameNumber: match.gameNumber,
  }
  // Shown at once: a player loses four life in four quick taps, and venue
  // Wi-Fi is slow. Convex drops the guess when the real total arrives.
  const changeLife = useMutation(
    api.broadcasts.desk.changeLife,
  ).withOptimisticUpdate((store, args) => {
    for (const query of store.getAllQueries(api.broadcasts.desk.get)) {
      if (!query.value) continue
      store.setQuery(
        api.broadcasts.desk.get,
        query.args,
        withLifeChange(query.value, args),
      )
    }
  })
  const setGamesWon = useMutation(api.broadcasts.desk.setGamesWon)
  const life = useBusyAction()
  const { busy, run } = useBusyAction()
  const [editing, setEditing] = useState<number | null>(null)
  const name = playerLabel(player)
  const details = [
    shownText(player.display.deck, player.live.deck),
    shownText(player.display.record, player.live.record),
  ].filter(Boolean)
  const official = player.officialGamesWon
  const otherWins =
    match.players.find((row) => row.registrationId !== registrationId)
      ?.gamesWon ?? 0

  const change = (amount: number) => (
    <Button
      type="button"
      size="lg"
      variant="outline"
      className="h-12 min-w-12 tabular-nums"
      aria-label={`${name}: ${amount > 0 ? 'gain' : 'lose'} ${Math.abs(amount)} life`}
      onClick={() =>
        void life.run(
          () => changeLife({ ...target, registrationId, change: amount }),
          'Could not change the life total.',
        )
      }
    >
      {amount > 0 ? `+${amount}` : `−${-amount}`}
    </Button>
  )
  const games = (amount: number) => (
    <Button
      type="button"
      size="icon-lg"
      variant="outline"
      aria-label={`${name}: ${amount > 0 ? 'add' : 'remove'} a game win`}
      disabled={
        busy ||
        player.gamesWon + amount < 0 ||
        (amount > 0 &&
          player.gamesWon >= maxGameWinsGiven(match.bestOf, otherWins))
      }
      onClick={() =>
        void run(
          () =>
            setGamesWon({
              ...target,
              registrationId,
              gamesWon: player.gamesWon + amount,
            }),
          'Could not change the games won.',
        )
      }
    >
      {amount > 0 ? <Plus /> : <Minus />}
    </Button>
  )

  return (
    <section
      aria-label={`${side}: ${name}`}
      className="flex min-w-0 flex-col gap-3 rounded-(--radius-3) bg-gray-a2 p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{side}</p>
          <p className="truncate font-medium">{name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {details.join(' · ') || 'No deck or record'}
          </p>
        </div>
        <Button
          type="button"
          size="icon-lg"
          variant="ghost"
          aria-label={`Edit ${name}`}
          onClick={() => setEditing(table.assignmentRevision)}
        >
          <Pencil />
        </Button>
      </div>
      <div className="flex items-center justify-between gap-1">
        {change(-5)}
        {change(-1)}
        <output
          aria-label={`${name} life`}
          className="min-w-14 text-center text-3xl font-semibold tabular-nums"
        >
          {player.life}
        </output>
        {change(1)}
        {change(5)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {games(-1)}
          <span className="text-sm whitespace-nowrap tabular-nums">
            {player.gamesWon} {player.gamesWon === 1 ? 'win' : 'wins'}
          </span>
          {games(1)}
        </div>
        <Button
          type="button"
          size="lg"
          disabled={ending || isDecided(match)}
          aria-label={`${name} won game ${match.gameNumber}`}
          onClick={onWon}
        >
          Won game
        </Button>
      </div>
      {official !== null && official !== player.gamesWon && (
        <Notice>
          The official result says {official}{' '}
          {official === 1 ? 'game' : 'games'}, and the overlay shows that.
        </Notice>
      )}
      <PlayerTextDialog
        manual={manual}
        key={`${table.assignmentRevision}-${editing}`}
        open={!offline && editing === table.assignmentRevision}
        onOpenChange={() => setEditing(null)}
        player={player}
        table={table}
      />
    </section>
  )
}
