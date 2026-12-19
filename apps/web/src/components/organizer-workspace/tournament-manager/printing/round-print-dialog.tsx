import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useConvex, useQuery } from 'convex/react'
import { Printer } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { paperPages } from './paper-pages'
import { useTrackPrint } from './printed-rounds'
import { RoundSheet as Sheet } from './round-sheet'
import type { Format, RoundPrint } from './round-sheet'
import type { FunctionArgs } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

const RoundSheet = memo(Sheet)
const getPrint = api.tournaments.rounds.getRoundPrint
type Request = FunctionArgs<typeof getPrint>

// Convex serializes object keys in canonical order. Only the release flag
// belongs to preview instructions rather than the paper itself.
function samePaper(a: RoundPrint, b: RoundPrint | null) {
  const content = (data: RoundPrint | null) =>
    JSON.stringify(data, (key, value: unknown) =>
      key === 'held' ? undefined : value,
    )
  return content(a) === content(b)
}

const replace = 'Replace any printed copies before posting.'

function totals(data: RoundPrint, format: Format) {
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  if (data.kind === 'standings') return count(data.rows.length, 'player')
  const tables = data.tables.length
  return [
    count(tables * 2 + data.byes.length, 'player'),
    count(tables, 'table'),
    count(data.byes.length, data.byeLabel.toLowerCase()),
    ...(format === 'Result slips' ? [count(tables, 'slip')] : []),
  ].join(' · ')
}

function emptyMessage(data: RoundPrint, format: Format) {
  if (data.kind === 'standings')
    return data.rows.length === 0
      ? 'There are no standings to print for this round.'
      : null
  if (data.tables.length > 0) return null
  if (format === 'Result slips')
    return 'There are no numbered tables in this round. No result slips are needed.'
  return data.byes.length === 0
    ? 'There are no pairings to print for this round.'
    : null
}

export function RoundPrintDialog({
  tournamentId,
  roundId,
  kind,
}: {
  tournamentId: Id<'tournaments'>
  roundId?: Id<'tournamentRounds'>
  kind: Request['kind']
}) {
  // The timeline can fall back to another round during a rewind. Pin the
  // request at open, even if the trigger disappears under the modal.
  const [args, setArgs] = useState<Request | null>(null)
  const live = useQuery(getPrint, args ?? 'skip')

  return (
    <Dialog
      open={!!args}
      onOpenChange={(open) =>
        setArgs(
          open && roundId
            ? { tournamentId, roundId, kind, requestKey: crypto.randomUUID() }
            : null,
        )
      }
    >
      {roundId && (
        <DialogTrigger asChild>
          <Button type="button" variant="outline">
            <Printer data-icon="inline-start" />
            Print
          </Button>
        </DialogTrigger>
      )}
      {args && (
        <DialogContent className="max-h-[92dvh] grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Print preview</DialogTitle>
            <DialogDescription>
              Includes the full round, regardless of filters or pagination.
            </DialogDescription>
          </DialogHeader>
          {live === undefined ? (
            <p role="status">Loading round…</p>
          ) : (
            <Preview args={args} live={live} />
          )}
          {createPortal(
            <div data-print-sheet="" className="hidden print:block">
              <style>{'@page { margin: 0; }'}</style>
              Use Print in the preview to check this round before printing.
            </div>,
            document.body,
          )}
        </DialogContent>
      )}
    </Dialog>
  )
}

function Preview({ args, live }: { args: Request; live: RoundPrint | null }) {
  const client = useConvex()
  const track = useTrackPrint()
  const [data] = useState(live)
  const [generated] = useState(() =>
    new Date().toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'long',
    }),
  )
  const [format, setFormat] = useState<Format>(
    data?.kind === 'standings' ? 'Standings' : 'By last name',
  )
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState('')
  const paper = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    // Some browsers return from print() before capturing the document.
    // Keep this exact copy until the browser reports printing or cancellation.
    function finish() {
      if (paper.current) {
        paper.current.hidden = true
        paper.current.replaceChildren()
      }
      setPrinting(false)
    }
    window.addEventListener('afterprint', finish)
    return () => window.removeEventListener('afterprint', finish)
  }, [])

  async function print() {
    if (!data) return
    setChecking(true)
    let timer: number | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error('Round check timed out')),
          10000,
        )
      })
      // A unique key prevents the live subscription from satisfying this
      // one-shot check locally, including when the client is offline.
      const fresh = await Promise.race([
        client.query(getPrint, {
          ...args,
          requestKey: crypto.randomUUID(),
        }),
        timeout,
      ])
      if (!samePaper(data, fresh)) {
        setFailure(`This round changed. ${replace}`)
        return
      }
      // Closing or invalidating the preview while waiting unmounts the refs.
      const sheet = preview.current?.querySelector('table')
      if (!paper.current || !sheet) return
      paper.current.replaceChildren(paperPages(sheet))
      track({
        roundId: args.roundId,
        kind: data.kind,
        round: data.round,
        revision: data.revision,
      })
      setPrinting(true)
      paper.current.hidden = false
      window.print()
    } catch {
      setFailure(
        'Could not verify this round and your access. Close the preview and try again.',
      )
    } finally {
      window.clearTimeout(timer)
      setChecking(false)
    }
  }

  // A break followed by another pairing must not refresh an open preview.
  if (!failure && data && (!live || !samePaper(data, live))) {
    setFailure(
      `This round changed. Reopen the preview to see the new sheets. ${replace}`,
    )
  }
  if (failure || !data || !live) {
    return (
      <p role="alert">
        {failure ||
          (args.kind === 'standings'
            ? 'Standings are available only for completed, published rounds.'
            : 'This round is unavailable. Check the round and finish pairing all players, then reopen the preview.')}
      </p>
    )
  }

  const empty = emptyMessage(data, format)
  const sheet = <RoundSheet data={data} format={format} generated={generated} />
  return (
    <>
      <div className="flex flex-col gap-2">
        {data.kind === 'pairings' && (
          <>
            <fieldset
              disabled={checking || printing}
              className="flex flex-wrap gap-x-5 gap-y-2"
            >
              <legend className="sr-only">Print format</legend>
              {(['By last name', 'By table', 'Result slips'] as const).map(
                (choice) => (
                  <label key={choice} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="format"
                      checked={choice === format}
                      onChange={() => setFormat(choice)}
                      className="accent-primary focus-visible:focus-ring-outset focus-visible:[--ring:var(--iris-11)]"
                    />
                    {choice}
                  </label>
                ),
              )}
            </fieldset>
            {live.kind === 'pairings' && live.held && (
              <p className="font-medium">
                Pairings are held. Post the sheets when you publish pairings.
              </p>
            )}
          </>
        )}
        <p role="status" className="text-muted-foreground">
          {totals(data, format)}
        </p>
      </div>
      {empty ? (
        <p role="status">{empty}</p>
      ) : (
        <div
          key={format}
          ref={preview}
          role="region"
          aria-label="Sheet preview"
          tabIndex={0}
          className="min-h-20 overflow-auto rounded-md border bg-white p-3 focus-visible:focus-ring-outset focus-visible:[--ring:var(--iris-11)]"
        >
          {sheet}
        </div>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
        <Button
          disabled={!!empty || checking || printing}
          onClick={() => void print()}
        >
          <Printer data-icon="inline-start" />
          {checking ? 'Checking…' : 'Print'}
        </Button>
      </DialogFooter>
      {createPortal(
        <div data-print-sheet="" data-round-paper="" ref={paper} hidden />,
        document.body,
      )}
    </>
  )
}
