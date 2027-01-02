import { Suspense, lazy, memo, useMemo, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  displayPlayerName,
  useCatalogClock,
  useEventPages,
  useStaffDecklist,
} from '@paper-pairings/core'
import { PlayerNameButton } from './player/player-dialog'
import type { FunctionReturnType } from 'convex/server'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  decklistExceptionText,
  decklistTag,
  decklistWindow,
} from '@/components/shared/decklist-window'
import { LongList } from '@/components/shared/long-list'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock, useDeckClock } from '@/hooks/use-client-clock'
import { restoreDialogFocus } from '@/lib/restore-dialog-focus'
import { usePairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'

// Load the local card index only when staff open a submitted list.
const DecklistEditor = lazy(async () => ({
  default: (
    await import('@/components/player-controller/decklist/decklist-editor')
  ).DecklistEditor,
}))

type RegistrationId = Id<'tournamentRegistrations'>

// Keep same-name entries distinguishable without joining the whole field to accounts.
function entryLabel(name: string | undefined, id: RegistrationId) {
  return `${displayPlayerName(name)} · ${decklistTag(id)}`
}

// Both lists below read again as entries change, so they load only while staff
// have them open. A closed panel says so: silence would read as nothing to
// review.
const unchecked = '· Open to check'

const reviewList = {
  rowHeight: 33,
  className: '-mx-1 max-h-64 scroll-py-1 overflow-y-auto',
  groupClassName: 'px-1',
  rowClassName: 'flex items-center justify-between gap-2 py-1',
  betweenClassName: 'border-t',
}

// The review to open, and the button that opened it. WebKit does not focus a
// button that is clicked, so the dialog cannot find its opener by itself.
export type Inspection = {
  registrationId: RegistrationId
  opener: HTMLElement
}
type Inspect = (inspection: Inspection) => void

// The panels around these rows redraw every minute for their deadlines, and the
// flagged list on each page it loads. Memoized, a row draws again only
// when it changes or moves to another group of the list.
const MissingRow = memo(function MissingRow({
  row,
  inspect,
}: {
  row: FunctionReturnType<
    typeof api.tournaments.decklists.listMissingDecklists
  >[number]
  inspect: Inspect
}) {
  return (
    <>
      <PlayerNameButton
        registrationId={row.registrationId}
        className="wrap-anywhere"
        name={entryLabel(row.playerName, row.registrationId)}
      />
      <Button
        size="sm"
        variant="outline"
        onClick={({ currentTarget: opener }) =>
          inspect({ registrationId: row.registrationId, opener })
        }
      >
        Review
      </Button>
    </>
  )
})

const FlaggedRow = memo(function FlaggedRow({
  row,
  inspect,
}: {
  row: FunctionReturnType<
    typeof api.tournaments.decklists.listDecklistsForReview
  >['page'][number]
  inspect: Inspect
}) {
  return (
    <>
      <span className="wrap-anywhere">
        <PlayerNameButton
          registrationId={row.registrationId}
          name={entryLabel(row.playerName, row.registrationId)}
        />{' '}
        · Now {row.status} · At save {row.acceptedStatus}
      </span>
      {row.companion && (
        <span className="wrap-anywhere">Companion · {row.companion}</span>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={({ currentTarget: opener }) =>
          inspect({ registrationId: row.registrationId, opener })
        }
      >
        Review
      </Button>
    </>
  )
})

export function MissingDecklists({
  tournament,
  inspect,
}: {
  tournament: Doc<'tournaments'>
  inspect: Inspect
}) {
  const [open, setOpen] = useState(false)
  // A draft event takes lists until round one is paired, while it is already
  // under way.
  const drafting =
    tournament.format === 'draft' && tournament.lifecycle === 'in_progress'
  const board = usePairingsBoard(drafting ? tournament.publicCode : null)
  const missing = useQuery(
    api.tournaments.decklists.listMissingDecklists,
    open ? { tournamentId: tournament._id } : 'skip',
  )
  const deadline = tournament.decklistDeadline
  const now = useClientClock({ enabled: deadline !== undefined })
  const closed =
    (drafting
      ? board?.phases.at(0)?.rounds.length !== 0
      : tournament.lifecycle !== 'upcoming') ||
    (deadline !== undefined && now >= deadline)
  return (
    <details
      className="rounded-lg border p-3 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        Missing decklists{' '}
        {!open ? unchecked : missing ? `(${missing.length})` : '…'}
        <span className="ml-2 font-normal text-muted-foreground">
          {tournament.lifecycle === 'setup'
            ? 'Opens when the event is published.'
            : closed
              ? 'Player submissions closed.'
              : decklistWindow(deadline, tournament.timeZone)}
        </span>
      </summary>
      <p className="my-2 text-muted-foreground">
        Active players without a list or an exception. Guests need an account to
        submit online. Missing lists never block play.
      </p>
      <LongList
        items={missing ?? []}
        getKey={(row) => row.registrationId}
        {...reviewList}
      >
        {(row) => <MissingRow row={row} inspect={inspect} />}
      </LongList>
    </details>
  )
}

export function DecklistReview({
  registrationId,
  opener,
  close,
}: Inspection & { close: () => void }) {
  const data = useStaffDecklist(registrationId, useDeckClock())
  const setException = useMutation(
    api.tournaments.decklists.setDecklistException,
  )
  const { busy, run } = useBusyAction()
  const [dirty, setDirty] = useState(false)

  function record(exception: 'paper' | 'guest' | null) {
    if (!data) return
    void run(async () => {
      await setException({
        registrationId,
        exception,
        expectedRevision: data.revision,
      })
      toast.success(exception ? 'Exception recorded.' : 'Exception removed.')
    }, 'Could not update the decklist exception.')
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (
          !open &&
          (!dirty ||
            window.confirm('Discard your unsaved decklist correction?'))
        )
          close()
      }}
    >
      <DialogContent
        className="max-h-[90svh] overflow-y-auto sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          // Radix returns focus only to its own trigger. Let this scroll, as a
          // live update can have moved the row. If it has left the list, focus
          // goes to the page instead.
          if (document.activeElement === document.body) opener.focus()
          restoreDialogFocus(event)
        }}
      >
        <DialogHeader>
          <DialogTitle>
            Decklist{' '}
            {data ? `· ${entryLabel(data.playerName, registrationId)}` : ''}
          </DialogTitle>
          <DialogDescription>
            {data?.submissionOpen
              ? decklistWindow(data.deadline, data.timeZone)
              : data
                ? 'Player submissions closed.'
                : 'Loading decklist…'}
          </DialogDescription>
        </DialogHeader>
        {!data ? (
          <Spinner />
        ) : data.decklist ? (
          <Suspense fallback={<Spinner />}>
            <div className="text-sm">
              Revision {data.decklist.verdict.revision} at save ·{' '}
              {data.decklist.verdict.format} · {data.decklist.verdict.status} ·{' '}
              {data.decklist.verdict.enforceDecklistLegality
                ? 'enforced'
                : 'manual review'}
              {data.correctionReason && (
                <p className="wrap-anywhere">
                  Staff correction — {data.correctionReason}
                </p>
              )}
            </div>
            <DecklistEditor
              tournamentId={data.decklist.tournamentId}
              staff={{ registrationId, editable: data.staffEditable }}
              data={data}
              onDirtyChange={setDirty}
            >
              {(editor, submitBar) => (
                <>
                  {data.original ? (
                    <details className="rounded-md border p-3">
                      <summary className="cursor-pointer">
                        Player submission before staff corrections
                      </summary>
                      <p>
                        Revision {data.original.verdict.revision} at save ·{' '}
                        {data.original.verdict.format} ·{' '}
                        {data.original.verdict.status}
                      </p>
                      <p>{data.original.deckName}</p>
                      {data.original.companion && (
                        <p className="wrap-anywhere">
                          Declared Companion · {data.original.companion}{' '}
                          (included in sideboard)
                        </p>
                      )}
                      {(['maindeck', 'sideboard'] as const).map((board) => (
                        <div key={board} className="mt-2">
                          <p className="font-medium capitalize">{board}</p>
                          {data.original?.[board].map((card) => (
                            <p key={card.name}>
                              {card.quantity} {card.name}
                            </p>
                          ))}
                        </div>
                      ))}
                      {data.original.rawText ? (
                        <pre className="mt-2 whitespace-pre-wrap wrap-anywhere">
                          {data.original.rawText}
                        </pre>
                      ) : null}
                    </details>
                  ) : null}
                  {editor}
                  {submitBar}
                </>
              )}
            </DecklistEditor>
          </Suspense>
        ) : (
          <>
            <p>
              {data.exception
                ? decklistExceptionText(data.exception)
                : 'No decklist on file.'}
            </p>
            {data.staffEditable ? (
              <>
                <p className="text-muted-foreground">
                  Exceptions are logged and close online submission until
                  removed, even if a guest later links an account.
                </p>
                <div className="flex flex-wrap gap-2">
                  {data.exception ? (
                    <Button
                      disabled={busy}
                      variant="outline"
                      onClick={() => record(null)}
                    >
                      Remove exception
                    </Button>
                  ) : (
                    <>
                      <Button disabled={busy} onClick={() => record('paper')}>
                        Record paper list
                      </Button>
                      {data.isGuest ? (
                        <Button
                          disabled={busy}
                          variant="outline"
                          onClick={() => record('guest')}
                        >
                          Excuse guest
                        </Button>
                      ) : null}
                    </>
                  )}
                </div>
              </>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function FlaggedDecklists({
  tournament,
  inspect,
}: {
  tournament: Pick<Doc<'tournaments'>, '_id' | 'decklistRecheck'>
  inspect: Inspect
}) {
  const [open, setOpen] = useState(false)
  const now = useCatalogClock(useDeckClock({ enabled: open }), open)
  // Entries that have left the event drop out of a page, so look a few pages
  // past an empty one. Staff ask for the rest of a long list.
  const { results, status, loadMore } = useEventPages(
    api.tournaments.decklists.listDecklistsForReview,
    !open || now === undefined ? 'skip' : { tournamentId: tournament._id, now },
  )
  const release = useQuery(api.cardCatalog.latest, open ? {} : 'skip')
  const loading = status === 'LoadingMore'
  const more = loading || status === 'CanLoadMore'
  // After a format or card change, stored flags are brought up to date in the
  // background. Until then an empty list doesn't mean nothing needs review.
  const rechecking =
    tournament.decklistRecheck !== undefined || !!release?.rechecking
  const complete = status === 'Exhausted' && !rechecking
  const sorted = useMemo(
    () =>
      [...results].sort(
        (a, b) =>
          Number(a.acceptedStatus === 'legal') -
          Number(b.acceptedStatus === 'legal'),
      ),
    [results],
  )
  return (
    <details
      className="rounded-lg border p-3 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        Submitted lists needing review{' '}
        {!open
          ? unchecked
          : !rechecking && (complete || more)
            ? `(${results.length}${more ? '+' : ''})`
            : '· Checking submissions…'}
      </summary>
      <p className="my-2 text-muted-foreground">
        Current format checks include staff corrections. Previously accepted
        lists stay on file.
      </p>
      {rechecking && (
        <p role="status">
          Rechecking every list after a format or card update. This list may
          still change.
        </p>
      )}
      {complete && !results.length && <p>No submitted lists need review.</p>}
      <LongList
        items={sorted}
        getKey={(row) => row.registrationId}
        {...reviewList}
      >
        {(row) => <FlaggedRow row={row} inspect={inspect} />}
      </LongList>
      {more && (
        <Button
          className="mt-2"
          size="sm"
          variant="outline"
          // Stay focusable, so a keyboard keeps its place while a page loads.
          aria-disabled={loading}
          onClick={() => {
            if (!loading) loadMore()
          }}
        >
          {loading ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </details>
  )
}
