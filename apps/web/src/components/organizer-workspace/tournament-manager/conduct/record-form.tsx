import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { AdjudicationDialog } from '../adjudication-dialog'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { PairingRow } from '../pairings/pairing-row'
import type { Subject } from './conduct-dialog'
import { Input, fieldClassName } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { useBusyAction } from '@/hooks/use-busy-action'

type Facts = FunctionArgs<typeof api.tournaments.conduct.record>['facts']
export const categories = {
  game_play: 'Game play',
  procedure: 'Tournament procedure',
  conduct: 'Conduct',
  other: 'Other',
}
export const severities = { minor: 'Minor', major: 'Major', severe: 'Severe' }

export function FactsFields({ initial }: { initial?: Facts }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Category
          <select
            className={`${fieldClassName} mt-1 h-8 w-full px-2`}
            required
            name="category"
            defaultValue={initial?.category ?? ''}
          >
            <option disabled value="">
              Select category
            </option>
            {Object.entries(categories).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Severity
          <select
            className={`${fieldClassName} mt-1 h-8 w-full px-2`}
            required
            name="severity"
            defaultValue={initial?.severity ?? ''}
          >
            <option disabled value="">
              Select severity
            </option>
            {Object.entries(severities).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Infraction
        <Input
          className="mt-1"
          required
          name="infraction"
          maxLength={300}
          defaultValue={initial?.infraction}
        />
      </label>
      <label>
        Private ruling
        <Textarea
          className="mt-1"
          required
          name="ruling"
          maxLength={1500}
          defaultValue={initial?.ruling}
        />
      </label>
      <label>
        Remedy (optional)
        <Textarea
          className="mt-1"
          name="remedy"
          maxLength={1000}
          defaultValue={initial?.remedy}
        />
      </label>
    </>
  )
}

export function readFacts(data: FormData): Facts {
  return {
    category: data.get('category') as Facts['category'],
    severity: data.get('severity') as Facts['severity'],
    infraction: String(data.get('infraction')),
    ruling: String(data.get('ruling')),
    remedy: String(data.get('remedy')),
  }
}

const conduct = api.tournaments.conduct
type Session = NonNullable<FunctionReturnType<typeof conduct.session>>
type AwardPage = FunctionReturnType<typeof conduct.awards>
type Award = AwardPage['page'][number]
type Selection = 'warning' | 'forfeit' | 'dq' | 'link'
export const outcomes = {
  warning: 'Warning',
  forfeit: 'Match loss (forfeit)',
  dq: 'Disqualification',
  no_show: 'No-show',
}

export function RecordForm({
  subject,
  pairing,
  session,
  close,
}: {
  subject: Subject
  pairing?: PairingRow
  session: Session
  close: () => void
}) {
  const record = useMutation(conduct.record)
  const readAwards = useMutation(conduct.awards)
  const { busy, run } = useBusyAction()
  const [attach, setAttach] = useState(!!pairing)
  const [selection, setSelection] = useState<Selection>('warning')
  const [page, setPage] = useState<AwardPage>()
  const [selectedId, setSelectedId] = useState<Award['auditEventId']>()
  const [review, setReview] = useState<{
    facts: Facts
    target:
      | { kind: 'dq'; registrationId: Subject['registrationId'] }
      | {
          kind: 'forfeit'
          matchId: NonNullable<Session['matchId']>
          playerId: Subject['registrationId']
        }
  }>()
  // Registration follows the live table until review locks the target.
  // A ruling opened from Pairings stays scoped to that specific match.
  const [initialMatchId] = useState(session.matchId)
  const matchId = session.matchId
  const changedPairing = !pairing && initialMatchId !== matchId
  const contextId =
    attach || selection !== 'warning' ? pairing?.match._id : undefined
  const canForfeit = !!matchId && (!pairing || pairing.match._id === matchId)
  const link = selection === 'link'
  const choices = page?.page.filter(
    (award) => !contextId || award.matchId === contextId,
  )
  const existing = choices?.find((award) => award.auditEventId === selectedId)
  function loadAwards(cursor: string | null) {
    setSelectedId(undefined)
    void run(async () => {
      setPage(
        await readAwards({
          ...subject,
          paginationOpts: { numItems: 50, cursor },
        }),
      )
    }, 'Could not load earlier decisions.')
  }
  return (
    <>
      <form
        className="grid gap-3"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          if (busy) return
          const facts = readFacts(new FormData(event.currentTarget))
          if (selection === 'forfeit') {
            if (matchId && canForfeit)
              setReview({
                facts,
                target: {
                  kind: 'forfeit',
                  matchId,
                  playerId: subject.registrationId,
                },
              })
            return
          }
          if (selection === 'dq') {
            if (!session.canDisqualify) return
            setReview({
              facts,
              target: { kind: 'dq', registrationId: subject.registrationId },
            })
            return
          }
          if (link && !existing) return
          void run(async () => {
            await record({
              ...subject,
              facts,
              matchId: contextId,
              penalty:
                link && existing
                  ? { auditEventId: existing.auditEventId }
                  : undefined,
            })
            toast.success(link ? 'Decision linked.' : 'Warning recorded.')
            close()
          }, 'Could not record the ruling.')
        }}
      >
        <p className="text-muted-foreground">
          Private to this organization. Use test data only while the retention
          policy is under review.
        </p>
        <FactsFields />
        <label>
          Penalty
          <select
            name="penalty"
            className={`${fieldClassName} mt-1 h-8 w-full px-2`}
            value={selection}
            disabled={busy}
            onChange={(e) => {
              const value = e.target.value as Selection
              setSelection(value)
              if (value === 'link') loadAwards(null)
            }}
          >
            <option value="warning">Warning only</option>
            {(canForfeit || selection === 'forfeit') && (
              <option disabled={!canForfeit} value="forfeit">
                {outcomes.forfeit}
              </option>
            )}
            {(session.canDisqualify || selection === 'dq') && (
              <option disabled={!session.canDisqualify} value="dq">
                {outcomes.dq}
              </option>
            )}
            <option value="link">Link an existing decision</option>
          </select>
        </label>
        {pairing && selection === 'warning' && (
          <label>
            <input
              type="checkbox"
              checked={attach}
              onChange={(e) => setAttach(e.target.checked)}
            />{' '}
            Include this match and round
          </label>
        )}
        {!pairing &&
          selection === 'forfeit' &&
          canForfeit &&
          session.tableNumber !== undefined && (
            <p>Table {session.tableNumber}</p>
          )}
        {selection === 'warning' ? (
          <p>
            {!attach && 'Event only. '}Scores and participation stay unchanged.
          </p>
        ) : selection === 'forfeit' && !canForfeit ? (
          <p role="alert">This pairing is no longer available for a forfeit.</p>
        ) : selection === 'forfeit' && changedPairing ? (
          <p role="alert">
            The pairing changed. Check the new opponent and table before saving.
          </p>
        ) : link ? (
          <fieldset className="grid gap-2">
            <legend>Link once without applying the decision again.</legend>
            {choices?.map((award) => (
              <label
                key={award.auditEventId}
                className="flex items-start gap-2"
              >
                <input
                  type="radio"
                  name="decision"
                  required
                  checked={existing?.auditEventId === award.auditEventId}
                  disabled={busy}
                  onChange={() => setSelectedId(award.auditEventId)}
                />
                <span>
                  {outcomes[award.kind]} ·{' '}
                  {award.roundNumber !== undefined
                    ? 'Round ' + award.roundNumber
                    : 'Event only'}
                  {award.tableNumber !== undefined
                    ? ' · Table ' + award.tableNumber
                    : ''}{' '}
                  · {award.actor} · {new Date(award.at).toLocaleString()} · #
                  {award.auditEventId.slice(0, 8)}
                </span>
              </label>
            ))}
            {busy ? (
              <p role="status">Loading…</p>
            ) : !choices?.length ? (
              <p>
                No matching decisions on this page.
                {pairing &&
                  ' Open Registrations to link a decision from another round or between rounds.'}
              </p>
            ) : null}
            {page && !page.isDone && (
              <Button
                disabled={busy}
                type="button"
                variant="outline"
                onClick={() => loadAwards(page.continueCursor)}
              >
                Earlier activity
              </Button>
            )}
            {(!page || page.isDone) && (
              <Button
                disabled={busy}
                type="button"
                variant="outline"
                onClick={() => loadAwards(null)}
              >
                Reload latest
              </Button>
            )}
          </fieldset>
        ) : (
          <p>
            Review the result and participation changes before saving the
            ruling.
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={close}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              (link && !existing) ||
              (selection === 'forfeit' && !canForfeit) ||
              (selection === 'dq' && !session.canDisqualify)
            }
          >
            {selection === 'warning'
              ? 'Record warning'
              : link
                ? 'Link decision'
                : selection === 'forfeit' && changedPairing && canForfeit
                  ? 'Review new pairing'
                  : 'Review penalty'}
          </Button>
        </DialogFooter>
      </form>
      {review && (
        <AdjudicationDialog
          target={review.target}
          onClose={() => setReview(undefined)}
          save={async (apply) => {
            await record({
              ...subject,
              facts: review.facts,
              matchId:
                review.target.kind === 'forfeit'
                  ? review.target.matchId
                  : pairing?.match._id,
              penalty: { apply },
            })
            close()
          }}
        />
      )}
    </>
  )
}
