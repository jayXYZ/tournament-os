import { useState } from 'react'
import { useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  MAX_PAGE_SECONDS,
  MAX_TIMED_PAGES,
  MIN_PAGE_SECONDS,
  timedPage,
} from '@paper-pairings/shared/broadcast-pages'
import { useManagedTournament } from '../tournament-manager/tournament-manager-context'
import { Notice } from './feature-table'
import type { FunctionReturnType } from 'convex/server'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'

type Screen = FunctionReturnType<typeof api.broadcasts.desk.listScreens>[number]

// What the standings or bracket overlay shows, and which page of it.
export function ScreenControls({ screen }: { screen: Screen }) {
  const { kind, label, outputId, showDecks, showing, timed } = screen
  const { tournamentId } = useManagedTournament()
  const target = { outputId, tournamentId }
  const setPage = useMutation(api.broadcasts.desk.setPage)
  const setShowDecks = useMutation(api.broadcasts.desk.setShowDecks)
  const { busy, run } = useBusyAction()
  const pageCount = showing?.pageCount ?? 1
  // As often as the overlay checks.
  const now = useClientClock({
    resolutionMs: 250,
    enabled: !!timed && pageCount > 1,
  })
  const timedPages = Math.min(timed?.pages ?? 1, pageCount)
  const pageAt = (time: number) =>
    timed ? timedPage(timed, timedPages, time) + 1 : screen.page
  const page = pageAt(now)
  const show = (next: number) =>
    void run(
      () => setPage({ ...target, page: next }),
      'Could not change the page.',
    )
  return (
    <article
      aria-label={label}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{label}</h3>
        <p className="text-sm text-muted-foreground">
          {showing
            ? [
                kind === 'standings' ? `After ${showing.round}` : showing.round,
                pageCount > 1 && `Page ${page} of ${pageCount}`,
              ]
                .filter(Boolean)
                .join(' · ')
            : kind === 'standings'
              ? 'Appears when a round is complete'
              : 'Appears when the playoff is paired'}
        </p>
      </div>
      {showing && showing.held.length > 0 && (
        <Notice>
          Not released yet. Players cannot see the{' '}
          {new Intl.ListFormat('en').format(showing.held)} on the overlay.
        </Notice>
      )}
      {showing?.decksOutdated && showDecks !== false && (
        <Notice>
          Decks are hidden because the lists are from an earlier draft.
        </Notice>
      )}
      {pageCount > 1 && timed && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            Pages 1 to {timedPages}, {timed.seconds} seconds each
          </p>
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => show(pageAt(Date.now()))}
          >
            Stay on this page
          </Button>
        </div>
      )}
      {pageCount > 1 && !timed && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={busy || page === 1}
              onClick={() => show(page - 1)}
            >
              Previous page
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={busy || page === pageCount}
              onClick={() => show(page + 1)}
            >
              Next page
            </Button>
          </div>
          <TimedPages
            pageCount={Math.min(pageCount, MAX_TIMED_PAGES)}
            target={target}
          />
        </>
      )}
      {showDecks !== null && (
        <label className="flex items-center gap-3 self-start text-sm">
          <Switch
            checked={showDecks}
            disabled={busy}
            onCheckedChange={(checked) =>
              void run(
                () => setShowDecks({ ...target, showDecks: checked }),
                'Could not change the decks.',
              )
            }
          />
          Show decks
        </label>
      )}
    </article>
  )
}

function TimedPages({
  pageCount,
  target,
}: {
  pageCount: number
  target: Pick<Screen, 'outputId'> & {
    tournamentId: ReturnType<typeof useManagedTournament>['tournamentId']
  }
}) {
  const start = useMutation(api.broadcasts.desk.setTimedPages)
  const [pages, setPages] = useState<string | null>(null)
  const [seconds, setSeconds] = useState('15')
  const { busy, run } = useBusyAction()
  const id = `timed-${target.outputId}`

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(
      () =>
        start({
          ...target,
          pages: Number(pages ?? pageCount),
          seconds: Number(seconds),
        }),
      'Could not start changing pages.',
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Field className="w-28">
        <FieldLabel htmlFor={`${id}-pages`}>Last page</FieldLabel>
        <Input
          id={`${id}-pages`}
          type="number"
          inputMode="numeric"
          min={2}
          max={pageCount}
          required
          value={pages ?? pageCount}
          onChange={(event) => setPages(event.target.value)}
        />
      </Field>
      <Field className="w-28">
        <FieldLabel htmlFor={`${id}-seconds`}>Seconds each</FieldLabel>
        <Input
          id={`${id}-seconds`}
          type="number"
          inputMode="numeric"
          min={MIN_PAGE_SECONDS}
          max={MAX_PAGE_SECONDS}
          required
          value={seconds}
          onChange={(event) => setSeconds(event.target.value)}
        />
      </Field>
      <Button type="submit" size="lg" variant="outline" disabled={busy}>
        Turn pages automatically
      </Button>
    </form>
  )
}
