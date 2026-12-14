import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useExpired } from './use-expired'
import {
  FactsFields,
  categories,
  outcomes,
  readFacts,
  severities,
} from './record-form'
import type { Subject } from './conduct-dialog'
import type { FunctionReturnType } from 'convex/server'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useBusyAction } from '@/hooks/use-busy-action'

const conduct = api.tournaments.conduct
type Entry = FunctionReturnType<typeof conduct.history>['page'][number]
type Prior = FunctionReturnType<typeof conduct.priorEvents>['page'][number]
type Edit = { entry: Entry; voiding: boolean }

export function ConductHistory({
  subject,
  allowPrior,
}: {
  subject: Subject
  allowPrior: boolean
}) {
  const [prior, setPrior] = useState<Prior>()
  const [directory, setDirectory] = useState(false)
  const source = useQuery(
    conduct.session,
    prior
      ? {
          tournamentId: prior.tournamentId,
          registrationId: prior.registrationId,
        }
      : 'skip',
  )
  const expired = useExpired(source?.expiresAt)
  const [cursor, setCursor] = useState<string | null>(null)
  function show(list: boolean, event?: Prior) {
    setPrior(event)
    setDirectory(list)
    setCursor(null)
  }
  const key = JSON.stringify([prior?.registrationId, directory, cursor])
  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground">
        Private to this organization. Each page you open is logged.
      </p>
      {(allowPrior || prior || directory) && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!prior && !directory}
            onClick={() => show(false)}
          >
            This tournament
          </Button>
          {allowPrior && (
            <Button
              variant="outline"
              disabled={directory}
              onClick={() => show(true)}
            >
              Prior events
            </Button>
          )}
        </div>
      )}
      {allowPrior && prior && (
        <h3 className="font-medium">
          {prior.name} · {new Date(prior.startDate).toLocaleDateString()}
        </h3>
      )}
      {!allowPrior && (prior || directory) ? (
        <p role="status">Prior events require a confirmed registration.</p>
      ) : prior && (expired || !source) ? (
        <p role="status">
          {source === undefined ? 'Checking access…' : 'History unavailable.'}
        </p>
      ) : (
        <HistoryPage
          key={key}
          subject={subject}
          prior={prior}
          directory={directory}
          cursor={cursor}
          next={setCursor}
          select={(p) => show(false, p)}
        />
      )}
    </div>
  )
}

function HistoryPage({
  subject,
  prior,
  directory,
  cursor,
  next,
  select,
}: {
  subject: Subject
  prior?: Prior
  directory: boolean
  cursor: string | null
  next: (cursor: string) => void
  select: (event: Prior) => void
}) {
  const read = useMutation(conduct.history)
  const events = useMutation(conduct.priorEvents)
  const [editing, setEditing] = useState<Edit>()
  const [result, setResult] = useState<
    | FunctionReturnType<typeof conduct.history>
    | FunctionReturnType<typeof conduct.priorEvents>
  >()
  const { busy, run } = useBusyAction()
  const target = prior
    ? { tournamentId: prior.tournamentId, registrationId: prior.registrationId }
    : subject
  function load() {
    const paginationOpts = { numItems: 5, cursor }
    void run(async () => {
      setResult(
        directory
          ? await events({ ...subject, paginationOpts })
          : await read({
              ...subject,
              prior: prior ? target : undefined,
              paginationOpts,
            }),
      )
    }, 'Could not open history.')
  }
  // One explicit navigation per mount, including under React Strict Mode.
  const requested = useRef(false)
  useEffect(() => {
    if (!requested.current) {
      requested.current = true
      load()
    }
  })
  if (editing)
    return (
      <Correction
        target={target}
        edit={editing}
        cancel={() => setEditing(undefined)}
        saved={() => {
          setEditing(undefined)
          setResult(undefined)
          load()
        }}
      />
    )
  if (!result)
    return busy ? (
      <p role="status">Loading…</p>
    ) : (
      <Button variant="outline" onClick={load}>
        Retry
      </Button>
    )
  return (
    <>
      {!result.page.length && (
        <p>
          {directory
            ? 'No other events with history on this page.'
            : 'No records on this page.'}
        </p>
      )}
      {result.page.map((item) =>
        'change' in item ? (
          <EntryView key={item.id} entry={item} edit={setEditing} />
        ) : (
          <EventButton key={item.registrationId} event={item} select={select} />
        ),
      )}
      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => {
            setResult(undefined)
            load()
          }}
        >
          Refresh
        </Button>
        {!result.isDone && (
          <Button onClick={() => next(result.continueCursor)}>Next page</Button>
        )}
      </div>
    </>
  )
}

function EventButton({
  event,
  select,
}: {
  event: Prior
  select: (event: Prior) => void
}) {
  const expired = useExpired(event.expiresAt)
  if (expired) return null
  return (
    <Button
      variant="outline"
      className="h-auto whitespace-normal"
      onClick={() => select(event)}
    >
      {event.name} · {new Date(event.startDate).toLocaleDateString()}
    </Button>
  )
}

function EntryView({
  entry,
  edit,
}: {
  entry: Entry
  edit: (edit: Edit) => void
}) {
  const { change, context } = entry
  return (
    <article className="grid gap-2 border-t pt-4">
      <h3 className="font-medium">
        {outcomes[entry.outcome.kind]} · {change.kind} · #
        {entry.originalId.slice(0, 8)}
      </h3>
      <p className="text-muted-foreground">
        {entry.actor} · {new Date(entry.at).toLocaleString()}
      </p>
      <p>
        {context
          ? `Round ${context.roundNumber}${context.tableNumber === undefined ? '' : ' · Table ' + context.tableNumber}`
          : 'Event only'}
        {entry.rewound
          ? ' · Round rewound'
          : entry.tableRemoved
            ? ' · Pairing removed'
            : ''}
      </p>
      {entry.outcome.kind !== 'warning' && (
        <div className="grid gap-1">
          <p>
            Decision #{entry.outcome.auditEventId.slice(0, 8)}
            {entry.outcome.revisionId
              ? ' · Result #' + entry.outcome.revisionId.slice(0, 8)
              : ' · No result awarded'}
            {entry.corrected && ' · Result since corrected'}
          </p>
          {entry.outcome.kind === 'dq' &&
            entry.outcome.dqReason &&
            change.kind === 'issued' && (
              <p className="whitespace-pre-wrap">
                DQ reason — {entry.outcome.dqReason}
              </p>
            )}
        </div>
      )}
      {change.kind !== 'issued' && (
        <p className="whitespace-pre-wrap">Reason — {change.reason}</p>
      )}
      {change.kind !== 'voided' && (
        <>
          <p>
            {categories[change.facts.category]} ·{' '}
            {severities[change.facts.severity]} · {change.facts.infraction}
          </p>
          <p className="whitespace-pre-wrap">Ruling — {change.facts.ruling}</p>
          {change.facts.remedy && (
            <p className="whitespace-pre-wrap">
              Remedy — {change.facts.remedy}
            </p>
          )}
        </>
      )}
      {entry.supersededBy ? (
        <p>Superseded by #{entry.supersededBy.slice(0, 8)}</p>
      ) : change.kind !== 'voided' ? (
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => edit({ entry, voiding: false })}
          >
            Amend
          </Button>
          <Button
            variant="outline"
            onClick={() => edit({ entry, voiding: true })}
          >
            Void
          </Button>
        </div>
      ) : null}
      <span className="text-xs text-muted-foreground">
        Revision #{entry.id.slice(0, 8)}
      </span>
    </article>
  )
}

function Correction({
  target,
  edit,
  cancel,
  saved,
}: {
  target: Subject
  edit: Edit
  cancel: () => void
  saved: () => void
}) {
  const correct = useMutation(conduct.correct)
  const { busy, run } = useBusyAction()
  const { entry, voiding } = edit
  return (
    <form
      className="grid gap-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const reason = String(data.get('reason'))
        void run(async () => {
          await correct({
            ...target,
            previousId: entry.id,
            change: voiding
              ? { kind: 'voided', reason }
              : { kind: 'amended', facts: readFacts(data), reason },
          })
          saved()
        }, 'Could not save the correction.')
      }}
    >
      <p>
        Original records stay visible. Scores and participation stay unchanged.
        For a wrong player, void this record and file a new one.
      </p>
      {!voiding && entry.change.kind !== 'voided' && (
        <FactsFields initial={entry.change.facts} />
      )}
      <label>
        Reason for correction
        <Textarea name="reason" required maxLength={500} />
      </label>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={cancel}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button variant={voiding ? 'destructive' : 'default'} disabled={busy}>
          {voiding ? 'Void record' : 'Save amendment'}
        </Button>
      </div>
    </form>
  )
}
