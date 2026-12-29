import { useEffect, useRef, useState } from 'react'
import { useConvex } from 'convex/react'
import { Download } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { downloadStandings } from './standings-csv'
import type { Snapshot } from './standings-csv'
import type { PairingsBoard } from './pairings-board'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

type RoundId = Id<'tournamentRounds'>
type Props = { board: PairingsBoard; roundId?: RoundId }
type Choice = {
  roundId?: RoundId
  scope: Snapshot['scope']
  label: string
  reason?: string
}

function choices({ phases, tournament }: PairingsBoard) {
  const options: Array<Choice> = []
  const completed = phases
    .flatMap((p) => p.rounds)
    .filter((r) => r.roundStatus === 'completed')
  const last = completed.at(-1)
  function unavailable(round?: typeof last) {
    if (!round || round.roundStatus !== 'completed') return 'Round incomplete'
    if (
      round.pairingsPublishedAt === undefined ||
      (tournament.reviewStandings && !round.standingsRelease)
    )
      return 'Standings not released'
  }
  for (const round of completed) {
    options.push({
      roundId: round._id,
      scope: 'round',
      label: `Through round ${round.roundNumber}`,
      reason: unavailable(round),
    })
  }
  for (const { phase, rounds } of phases) {
    const round = rounds.find((r) => r._id === phase.phaseCurrentRound)
    options.push({
      roundId: round?._id,
      scope: 'phase',
      label: `${phase.phaseName || `Phase ${phase.phaseOrder}`} standings`,
      reason:
        phase.phaseStatus !== 'completed'
          ? 'Phase incomplete'
          : unavailable(round),
    })
  }
  options.push({
    roundId: last?._id,
    scope: 'final',
    label: 'Final standings',
    reason:
      tournament.lifecycle === 'cancelled'
        ? 'Event cancelled'
        : tournament.lifecycle !== 'completed'
          ? 'Event incomplete'
          : tournament.reviewStandings && !last?.standingsRelease?.final
            ? 'Final standings not released'
            : unavailable(last),
  })
  return options
}

export function StandingsExport({ board, roundId }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {roundId && (
        <DialogTrigger asChild>
          <Button type="button" variant="outline">
            <Download data-icon="inline-start" />
            Export CSV
          </Button>
        </DialogTrigger>
      )}
      {open && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Export standings</DialogTitle>
            <DialogDescription>
              Includes real names for all ranked players who provided them. Keep
              this file private. Use Print for posted copies.
              {board.tournament.reviewStandings &&
                ' Only released results are included. Staff printouts may show newer changes.'}
            </DialogDescription>
          </DialogHeader>
          <Picker
            board={board}
            roundId={roundId}
            close={() => setOpen(false)}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}

function Picker({ board, roundId, close }: Props & { close: () => void }) {
  // Pin the choices when opening. Rewind may change the navigation's
  // selected round underneath the dialog.
  const [options] = useState(() => choices(board))
  const [index, setIndex] = useState(() =>
    options.findIndex((o) => o.scope === 'round' && o.roundId === roundId),
  )
  const selected = index < 0 ? undefined : options[index]
  return (
    <>
      <label className="grid min-w-0 gap-2 font-medium">
        Snapshot
        <select
          className="w-full min-w-0 rounded-md border bg-background p-2 focus-visible:focus-ring focus-visible:outline-iris-11"
          value={index}
          onChange={(event) => setIndex(Number(event.target.value))}
        >
          {options.map(({ label, reason }, i) => (
            <option key={i} value={i} disabled={!!reason}>
              {label}
              {reason && ` — ${reason}`}
            </option>
          ))}
        </select>
      </label>
      {selected?.roundId && !selected.reason ? (
        <Review
          key={index}
          tournamentId={board.tournament._id}
          roundId={selected.roundId}
          scope={selected.scope}
          close={close}
        />
      ) : (
        <p role="status">
          {selected?.reason ?? 'Round unavailable'}. Choose a completed,
          released snapshot.
        </p>
      )}
    </>
  )
}

const getCsv = api.tournaments.rounds.getStandingsCsv
function Review({
  tournamentId,
  roundId,
  scope,
  close,
}: {
  tournamentId: Id<'tournaments'>
  roundId: RoundId
  scope: Snapshot['scope']
  close: () => void
}) {
  const client = useConvex()
  const [preview, setPreview] = useState<Snapshot | null>(null)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const controls = useRef<HTMLDivElement>(null)

  async function read(expectedToken?: string) {
    let timer: number | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error('Verification timed out')),
          10000,
        )
      })
      return await Promise.race([
        client.query(getCsv, {
          tournamentId,
          roundId,
          scope,
          requestKey: crypto.randomUUID(),
          ...(expectedToken && { expectedToken }),
        }),
        timeout,
      ])
    } finally {
      window.clearTimeout(timer)
    }
  }

  async function review(signal?: AbortSignal) {
    setFailure('')
    setPreview(null)
    try {
      const result = await read()
      if (signal?.aborted) return
      if (!result)
        setFailure('No released rankings available for this selection.')
      else setPreview(result)
    } catch {
      if (!signal?.aborted) setFailure('Could not verify standings and access.')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void review(controller.signal)
    return () => controller.abort()
  }, [])

  async function download() {
    if (!preview) return
    setBusy(true)
    try {
      const result = await read(preview.token)
      if (!controls.current) return
      if (result?.token !== preview.token || result.count !== preview.count) {
        setFailure('Standings changed. Review the selection again.')
        return
      }
      downloadStandings(result)
      close()
    } catch {
      setFailure('Could not verify access or download standings.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={controls} className="grid gap-4">
      {failure ? (
        <>
          <p role="alert">{failure}</p>
          <DialogFooter>
            <Button type="button" onClick={() => void review()}>
              Retry preview
            </Button>
          </DialogFooter>
        </>
      ) : preview ? (
        <>
          <p role="status" className="wrap-anywhere">
            {preview.event} · {preview.phase} · Round {preview.round} ·{' '}
            {preview.scope} · {preview.count}{' '}
            {preview.count === 1 ? 'player' : 'players'}
          </p>
          <DialogFooter>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void download()}
            >
              {busy ? 'Checking…' : 'Download CSV'}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <p role="status">Checking standings…</p>
      )}
    </div>
  )
}
