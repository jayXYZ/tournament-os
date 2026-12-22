import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import {
  useMutation,
  useQuery_experimental as useObservation,
  useQuery,
} from 'convex/react'
import { toast } from 'sonner'
import { useViewerAuthGate } from '@paper-pairings/core'
import {
  MAX_GAME_DRAWS,
  requiredGameWins,
} from '@paper-pairings/shared/match-structure'
import {
  MAX_MATCH_TIME_EXTENSION_MINUTES,
  MAX_MATCH_TIME_EXTENSION_REASON_LENGTH,
} from '@paper-pairings/shared/timer-utils'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useSignal } from './broadcast/use-signal'
import type { FunctionReturnType } from 'convex/server'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useAppAuth } from '@/lib/use-app-auth'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'

const staff = api.tournaments.eventStaff
type Board = NonNullable<FunctionReturnType<typeof staff.board>>
type Round = NonNullable<Board['round']>
type Table = Round['tables'][number]

export function EventStaffBoard({ link }: { link: string }) {
  const auth = useAppAuth()
  const viewer = useViewerAuthGate(auth)
  const board = useQuery(staff.board, viewer === 'ready' ? { link } : 'skip')
  return (
    <SiteShell
      subtitle="Event staff"
      readingColumn
      toaster
      actions={
        <SiteShellBackLink to="/settings">Account settings</SiteShellBackLink>
      }
    >
      {viewer === 'signedOut' ? (
        <Button onClick={() => void auth.refreshAuth({ ensureSignedIn: true })}>
          Sign in to open assignment
        </Button>
      ) : viewer === 'unverified' ? (
        <UnverifiedViewerEmpty />
      ) : viewer !== 'ready' || board === undefined ? (
        <p role="status">Checking access…</p>
      ) : !board ? (
        <p role="status">
          This assignment is unavailable. Check your account or contact the
          organizer.
        </p>
      ) : (
        <section data-sentry-block className="grid gap-4">
          <header>
            <h1 className="text-xl font-semibold">{board.name}</h1>
            <p className="text-sm text-muted-foreground capitalize">
              {board.role} ·{' '}
              {board.round?.name ?? 'Waiting for published pairings'}
            </p>
          </header>
          {board.role === 'coverage' && auth.userId && (
            <ControllerLink
              key={auth.userId}
              link={link}
              subject={auth.userId}
            />
          )}
          {board.round && (
            <Tables link={link} role={board.role} round={board.round} />
          )}
        </section>
      )}
    </SiteShell>
  )
}

function ControllerLink({ link, subject }: { link: string; subject: string }) {
  const signal = useSignal(subject)
  const observation = useObservation({
    query: api.tournaments.broadcast.controller,
    args: signal.ready
      ? { context: { kind: 'staff', link }, nonce: signal.nonce }
      : 'skip',
  })
  if (observation.status !== 'success' || !observation.data) return null
  const grant = observation.data
  return (
    <Button className="min-h-11" asChild>
      <Link to="/broadcast/controller/$link" params={{ link }}>
        Open controller · Table {grant.table}
      </Link>
    </Button>
  )
}

function Tables({
  link,
  role,
  round,
}: {
  link: string
  role: Board['role']
  round: Round
}) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const tables = round.tables.filter(
    (row) =>
      String(row.table) === term ||
      row.players.some((p) => p.name.toLowerCase().includes(term)),
  )
  return (
    <>
      <Input
        type="search"
        aria-label="Table or player"
        placeholder="Find a table or player"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {role !== 'coverage' && (
        <p className="text-sm text-muted-foreground">
          Ask an organizer for corrections.
          {role === 'scorekeeper' &&
            ` Best of ${round.bestOf}.${round.allowDraws ? '' : ' A winner is required.'}`}
        </p>
      )}
      {!tables.length && <p>No matching tables.</p>}
      <ul className="divide-y">
        {tables.map((row) => (
          <li key={row.table} className="grid gap-2 py-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-semibold">Table {row.table}</h2>
              {row.minutes > 0 && <span>+{row.minutes} min</span>}
              <span className="ml-auto text-muted-foreground">
                {row.pending
                  ? 'Awaiting result'
                  : row.draws === undefined
                    ? 'Awarded result'
                    : `${row.draws} drawn games`}
              </span>
            </div>
            {row.players.map((p, i) => (
              <div className="flex justify-between gap-2" key={i}>
                <span className="wrap-anywhere">{p.name}</span>
                <strong>{p.wins}</strong>
              </div>
            ))}
            {row.pending && role === 'scorekeeper' && !row.edit && (
              <p className="text-muted-foreground">
                These names do not identify the players clearly. Ask an
                organizer to record this score.
              </p>
            )}
            {row.edit && (
              <Entry
                key={row.edit.matchId + row.edit.expected}
                link={link}
                edit={row.edit}
                role={role}
                bestOf={round.bestOf}
                players={row.players}
              />
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

function Entry({
  link,
  edit,
  role,
  bestOf,
  players,
}: {
  link: string
  edit: NonNullable<Table['edit']>
  role: Board['role']
  bestOf: Round['bestOf']
  players: Table['players']
}) {
  const grant = useMutation(staff.grantTime)
  const score = useMutation(staff.recordScore)
  const { busy, run } = useBusyAction()
  const judge = role === 'judge'
  const label = judge ? 'Grant time' : 'Record score'
  return (
    <details>
      <summary className="w-fit cursor-pointer font-medium underline">
        {label}
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          void run(async () => {
            if (judge)
              await grant({
                link,
                ...edit,
                minutes: Number(data.get('minutes')),
                reason: String(data.get('reason')),
              })
            else
              await score({
                link,
                ...edit,
                first: Number(data.get('first')),
                second: Number(data.get('second')),
                draws: Number(data.get('draws')),
              })
            toast.success(judge ? 'Time granted.' : 'Score recorded.')
          }, 'Could not save. Check your access and the current table.')
        }}
      >
        <fieldset
          disabled={busy}
          className="mt-3 grid gap-3 rounded-md border p-3"
        >
          {judge ? (
            <>
              <label>
                Extra minutes
                <Input
                  name="minutes"
                  required
                  type="number"
                  min={1}
                  max={MAX_MATCH_TIME_EXTENSION_MINUTES}
                />
              </label>
              <label>
                Private reason
                <Input
                  name="reason"
                  required
                  maxLength={MAX_MATCH_TIME_EXTENSION_REASON_LENGTH}
                />
              </label>
            </>
          ) : (
            <>
              {players.map((p, i) => (
                <label key={i}>
                  {p.name} wins
                  <Input
                    name={i === 0 ? 'first' : 'second'}
                    type="number"
                    required
                    min={0}
                    max={requiredGameWins(bestOf)}
                  />
                </label>
              ))}
              <label>
                Drawn games
                <Input
                  name="draws"
                  type="number"
                  required
                  min={0}
                  max={MAX_GAME_DRAWS}
                  defaultValue={0}
                />
              </label>
            </>
          )}
          <Button type="submit" className="w-fit">
            {label}
          </Button>
        </fieldset>
      </form>
    </details>
  )
}
