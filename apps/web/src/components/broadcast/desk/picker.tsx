import { useState } from 'react'
import { useQuery } from 'convex/react'
import { History, ListFilter, Tv } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { broadcast, scoreLine } from '../contracts'
import { approved, design, stage } from './station'
import { Permissions } from './permissions'
import type { Station } from './station'
import type { Assignment, Desk } from '../contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

type PickerProps = { station: Station; done: () => void }
type Round = NonNullable<Desk['round']>
function OpenTables({ station, round, done }: PickerProps & { round: Round }) {
  const [query, setQuery] = useState('')
  const { roundId, pairingRevision, rewindRevision } = round
  const rows = useQuery(api.tournaments.rounds.listRoundPairings, { roundId })
  const term = query.trim().toLowerCase()
  const tables = rows?.flatMap(({ match, players }) => {
    const table = match.tableNumber
    if (
      table === undefined ||
      match.matchStatus !== 'upcoming' ||
      match.tableEmpty ||
      players.length !== 2 ||
      players.some((p) => p.isBye)
    )
      return []
    const names = players.map((p) => p.playerName || 'Player').join(' · ')
    if (term && String(table) !== term && !names.toLowerCase().includes(term))
      return []
    return [{ table, names, matchId: match._id }]
  })
  return (
    <>
      <Input
        type="search"
        placeholder="Table number or player"
        aria-label="Table number or player"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!tables ? (
        <p role="status">Loading pairings…</p>
      ) : !tables.length ? (
        <p role="status">
          No matching open tables. For a finished match, check Reviewed tables.
        </p>
      ) : (
        <ul className="grid max-h-[50dvh] gap-1 overflow-auto p-1">
          {tables.slice(0, 40).map(({ table, names, matchId }) => (
            <li key={matchId}>
              <Button
                className="h-auto min-h-11 w-full justify-start gap-3 py-2 text-left whitespace-normal"
                variant="ghost"
                disabled={station.action.busy}
                onClick={() =>
                  void station.action.run(
                    broadcast.stageMatch,
                    {
                      ...station.target,
                      draftRevision: station.desk.draftRevision,
                      selection: {
                        roundId,
                        matchId,
                        table,
                        pairingRevision,
                        rewindRevision,
                      },
                    },
                    done,
                  )
                }
              >
                <strong className="shrink-0">Table {table}</strong>
                <span className="min-w-0 wrap-anywhere">{names}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {tables && tables.length > 40 && (
        <p>
          Showing 40 of {tables.length}. Search for a player or table to narrow
          the list.
        </p>
      )}
    </>
  )
}

export function ResultSummary({ row }: { row: Assignment }) {
  const { observed, official, discrepancy } = row
  return (
    <div className="grid gap-1 text-sm">
      <p className="text-muted-foreground">
        Observed games {scoreLine(observed)} · Life {observed.lifeA} /{' '}
        {observed.lifeB}
      </p>
      {official && (
        <p className="font-medium">
          {official.kind === 'played'
            ? 'Official games ' + scoreLine(official)
            : 'Official award · Match complete'}
        </p>
      )}
      {discrepancy && (
        <p role="status" className="text-red-a11">
          Scores differ. Check with the organizer before taking the result.
        </p>
      )}
    </div>
  )
}

function Reviewed({ station, done }: PickerProps) {
  const [path, setPath] = useState<Array<string>>([])
  const result = useQuery(broadcast.reviewedTables, {
    tournamentId: station.target.tournamentId,
    paginationOpts: { numItems: 8, cursor: path.at(-1) ?? null },
  })
  return (
    <>
      {!result ? (
        <p role="status">Checking previous selections…</p>
      ) : !result.page.length ? (
        <p role="status">
          No valid selections on this page. A match finished before selection or
          invalidated by a rewind cannot be staged.
        </p>
      ) : (
        <ul className="grid max-h-[50dvh] divide-y overflow-auto px-1">
          {result.page.map((row) => (
            <li className="grid gap-2 py-3" key={row.assignmentId}>
              <h3 className="font-semibold">
                {row.round} · Table {row.table}
              </h3>
              <ResultSummary row={row} />
              <Permissions row={row} station={station} withdrawOnly />
              <Button
                variant="outline"
                disabled={
                  station.action.busy ||
                  (!row.official && (!row.trackable || !approved(row)))
                }
                onClick={() => stage(station, design(station.desk, row), done)}
              >
                {row.official ? 'Preview result' : 'Preview match'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-between">
        <Button
          variant="outline"
          disabled={!path.length}
          onClick={() => setPath(path.slice(0, -1))}
        >
          Newer
        </Button>
        <Button
          variant="outline"
          disabled={!result || result.isDone}
          onClick={() => result && setPath([...path, result.continueCursor])}
        >
          Older
        </Button>
      </div>
    </>
  )
}

function Picker({
  station,
  history = false,
}: {
  station: Station
  history?: boolean
}) {
  const [open, setOpen] = useState(false)
  const { round } = station.desk
  const done = () => setOpen(false)
  const label = history ? 'Reviewed tables' : 'Choose table'
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!history && !round?.published}>
          {history ? <History aria-hidden /> : <ListFilter aria-hidden />}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent data-sentry-block className="w-full">
        <DialogHeader className="mr-7">
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {history
              ? 'Earlier selections in this production. Only matches with their original seats and release can return.'
              : 'Open matches in ' +
                (round?.label ?? 'the current round') +
                '. Selecting one only changes Preview.'}
          </DialogDescription>
        </DialogHeader>
        {open &&
          (history ? (
            <Reviewed station={station} done={done} />
          ) : round?.published ? (
            <OpenTables
              key={round.roundId}
              round={round}
              station={station}
              done={done}
            />
          ) : (
            <p>Wait for released pairings.</p>
          ))}
        {history && station.withdraw.error && (
          <p role="alert" className="text-red-a11">
            Permission change unconfirmed. Hide the source in OBS.{' '}
            {station.withdraw.error}
          </p>
        )}
        {station.action.error && (
          <p role="alert" className="text-red-a11">
            {station.action.error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function Selection({ station }: { station: Station }) {
  const { desk, action, target } = station
  const { round, candidate } = desk
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Picker station={station} />
        <Picker station={station} history />
        <Button
          variant="ghost"
          disabled={action.busy}
          onClick={() => stage(station, { kind: 'test' })}
        >
          <Tv aria-hidden />
          Test signal
        </Button>
      </div>
      {!round?.published && (
        <p className="text-sm text-muted-foreground">
          {round
            ? 'Pairings are held. Wait for release to choose a table.'
            : 'No round is open. You can still check a previous result or test the signal.'}
        </p>
      )}
      {candidate && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {candidate.valid ? (
            <>
              <p className="min-w-0 wrap-anywhere">
                Marked · Table {candidate.selection.table} · {candidate.labelA}{' '}
                / {candidate.labelB}
              </p>
              <Button
                variant="secondary"
                disabled={action.busy || !round?.published}
                onClick={() =>
                  void action.run(broadcast.stageMatch, {
                    ...target,
                    draftRevision: desk.draftRevision,
                    selection: candidate.selection,
                  })
                }
              >
                Preview marked table
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">
              The marked pairing changed. Choose the released table again.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
