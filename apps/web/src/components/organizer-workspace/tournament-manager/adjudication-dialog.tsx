import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { formatGameScoreline, matchResultKindLabel } from '@paper-pairings/core'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { decklistTag } from '@/components/shared/decklist-window'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useBusyAction } from '@/hooks/use-busy-action'

const adjudication = api.tournaments.adjudication
type PlayerId = Id<'tournamentRegistrations'>
type Review = NonNullable<FunctionReturnType<typeof adjudication.preview>>
export type AdjudicationArgs = FunctionArgs<typeof adjudication.record>
type Decision = AdjudicationArgs['decision']
type Target =
  | { kind: 'dq'; registrationId: PlayerId }
  | { kind: 'forfeit'; matchId: Id<'tournamentMatches'>; playerId?: PlayerId }
  | { kind: 'no_show'; matchId: Id<'tournamentMatches'> }

const titles = {
  dq: 'Disqualify player',
  forfeit: 'Record forfeit',
  no_show: 'Record no-show',
}

function playerLabel(
  players: Review['players'],
  player: Review['players'][number],
) {
  return players.some(
    (other) =>
      other.name === player.name &&
      other.registrationId !== player.registrationId,
  )
    ? `${player.name} ${decklistTag(player.registrationId)}`
    : player.name
}

function currentResult(review: Review) {
  const { kind, players, reporter } = review
  if (!kind)
    return players.length === 2 ? 'No result yet.' : 'No current match.'
  if (kind === 'bye') return 'Bye'
  const first = players[0]
  const label = matchResultKindLabel(kind) ?? 'Played'
  const winner = players.find((p) => p.wins > p.losses)
  const score = winner
    ? `${playerLabel(players, winner)} wins ${formatGameScoreline(winner.wins, winner.losses, winner.draws)}`
    : kind === 'no_show'
      ? 'Double loss'
      : `Draw ${formatGameScoreline(first.wins, first.losses, first.draws)}`
  return `${label} · ${score}${reporter ? ' · Reported by ' + reporter : ''}`
}

export function describeDecision(review: Review, decision: Decision) {
  const { players, bracket, bracketFinal, requiredWins } = review
  const dq = decision.kind === 'dq'
  const absent = decision.kind === 'no_show' ? decision.absent : []
  const winner = players.find((p) =>
    decision.kind === 'no_show'
      ? !decision.absent.some((a) => a.registrationId === p.registrationId)
      : p.registrationId !== decision.registrationId,
  )
  const statuses = players.map((p) => {
    const drop = absent.some(
      (a) => a.registrationId === p.registrationId && a.drop,
    )
    const status =
      dq && decision.registrationId === p.registrationId
        ? 'disqualified'
        : drop && p.status === 'active'
          ? 'dropped'
          : p.status
    return `${playerLabel(players, p)} — ${status}`
  })
  let award: string
  if (dq && (review.kind || !winner)) {
    award = review.kind
      ? 'The current result stands.'
      : 'No match result changes.'
    if (bracket && !bracketFinal)
      award += ' Any vacated bracket seat stays empty.'
  } else if (!winner) {
    award = 'Double loss. Neither player earns points or plays a game.'
    if (bracketFinal) award += ' The final ends without a winner.'
    else if (bracket) award += ' Neither advances.'
  } else {
    award = `${playerLabel(players, winner)} wins ${requiredWins}–0 and earns 3 points.`
    if (bracketFinal) award += ' This decides the final.'
    else if (bracket)
      award +=
        winner.status === 'active'
          ? ` Only ${playerLabel(players, winner)} advances.`
          : ' Neither advances.'
  }
  if (!dq && players.some((p) => p.status === 'disqualified'))
    award += ' The disqualification stands.'
  return `${award} ${statuses.join(' · ')}`
}

// A formal ruling can supply save to commit the same reviewed decision
// with the ruling in one mutation. Standalone actions never create a case.
export function AdjudicationDialog({
  target,
  onCloseAutoFocus,
  onClose,
  save,
}: {
  target: Target
  onCloseAutoFocus?: (event: Event) => void
  onClose: () => void
  save?: (args: AdjudicationArgs) => Promise<unknown>
}) {
  const review = useQuery(
    adjudication.preview,
    target.kind === 'dq'
      ? { target: { registrationId: target.registrationId } }
      : { target: { matchId: target.matchId } },
  )
  const record = useMutation(adjudication.record)
  const { busy, run } = useBusyAction()
  const [reviewed, setReviewed] = useState<string>()
  if (review && reviewed === undefined) setReviewed(review.reviewToken)
  const changed = review && reviewed !== review.reviewToken
  const [loser, setLoser] = useState<PlayerId>()
  const [absent, setAbsent] = useState<
    Array<{ registrationId: PlayerId; drop: boolean }>
  >([])
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const dq = target.kind === 'dq'
  const title = titles[target.kind]
  const subject = dq
    ? review?.players.find((p) => p.registrationId === target.registrationId)
    : undefined
  const locked = target.kind === 'forfeit' ? target.playerId : undefined
  const selected = locked ?? loser
  const decision: Decision | null = dq
    ? { ...target, reason: reason.trim() }
    : target.kind === 'forfeit'
      ? selected && review?.players.some((p) => p.registrationId === selected)
        ? { kind: 'forfeit', matchId: target.matchId, registrationId: selected }
        : null
      : absent.length
        ? { ...target, absent }
        : null
  const summary = review && decision ? describeDecision(review, decision) : ''
  const canSave =
    !!review && !!decision && !changed && !busy && (!dq || !!reason.trim())
  async function submit() {
    if (!canSave) return
    await (save ?? record)({
      decision,
      expectedReviewToken: review.reviewToken,
    })
    onClose()
    toast.success(
      dq
        ? `${subject?.name} has been disqualified.`
        : target.kind === 'forfeit'
          ? 'Forfeit recorded.'
          : 'No-show recorded.',
      { description: summary },
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        data-sentry-block
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto break-words sm:max-w-md print:hidden"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {review === undefined ? (
              'Loading current details…'
            ) : !review ? (
              'This action is no longer available.'
            ) : (
              <>
                {review.roundNumber === null
                  ? 'No round in progress'
                  : `Round ${review.roundNumber}`}
                {review.tableNumber !== null
                  ? ` · Table ${review.tableNumber}`
                  : null}
                <br />
                {review.players
                  .map(
                    (p) =>
                      `${p.name} ${decklistTag(p.registrationId)} (${p.status})`,
                  )
                  .join(' vs. ')}
                <br />
                {currentResult(review)}
                {review.held && (
                  <>
                    <br />
                    Players cannot see these pairings yet.
                  </>
                )}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {changed ? (
          <>
            <p role="alert">
              Details changed. Review the latest result and player statuses
              before continuing.
            </p>
            <Button
              onClick={() => {
                setLoser(undefined)
                setAbsent([])
                setConfirming(false)
                setReviewed(review.reviewToken)
              }}
            >
              Review changes
            </Button>
          </>
        ) : review ? (
          <>
            {dq ? (
              <Field>
                <FieldLabel htmlFor="dq-reason">
                  Private reason for disqualifying {subject?.name}
                </FieldLabel>
                <Textarea
                  id="dq-reason"
                  required
                  maxLength={1000}
                  value={reason}
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
            ) : target.kind === 'forfeit' ? (
              <FieldSet>
                <FieldLegend>Who forfeits?</FieldLegend>
                <RadioGroup
                  aria-label="Forfeiting player"
                  disabled={busy || !!locked}
                  value={selected ?? ''}
                  onValueChange={(id) =>
                    setLoser(
                      review.players.find((p) => p.registrationId === id)
                        ?.registrationId,
                    )
                  }
                >
                  {review.players.map(({ registrationId, name }) => (
                    <Field key={registrationId} orientation="horizontal">
                      <RadioGroupItem
                        id={registrationId}
                        value={registrationId}
                      />
                      <FieldLabel htmlFor={registrationId}>
                        {name} forfeits {decklistTag(registrationId)}
                      </FieldLabel>
                    </Field>
                  ))}
                </RadioGroup>
              </FieldSet>
            ) : (
              <FieldSet>
                <FieldLegend>Who is absent?</FieldLegend>
                <FieldGroup>
                  {review.players.map(({ registrationId, name, status }) => {
                    const entry = absent.find(
                      (a) => a.registrationId === registrationId,
                    )
                    return (
                      <div key={registrationId} className="grid gap-2">
                        <Field orientation="horizontal">
                          <Checkbox
                            id={registrationId}
                            checked={!!entry}
                            disabled={busy}
                            onCheckedChange={(checked) =>
                              setAbsent((current) =>
                                checked
                                  ? [
                                      ...current,
                                      {
                                        registrationId,
                                        drop: status === 'active',
                                      },
                                    ]
                                  : current.filter(
                                      (a) =>
                                        a.registrationId !== registrationId,
                                    ),
                              )
                            }
                          />
                          <FieldLabel htmlFor={registrationId}>
                            {name} is absent {decklistTag(registrationId)}
                          </FieldLabel>
                        </Field>
                        {entry && status === 'active' ? (
                          <Field orientation="horizontal" className="pl-6">
                            <Checkbox
                              id={`drop-${registrationId}`}
                              disabled={busy}
                              checked={entry.drop}
                              onCheckedChange={(checked) =>
                                setAbsent((current) =>
                                  current.map((a) =>
                                    a.registrationId === registrationId
                                      ? { ...a, drop: checked === true }
                                      : a,
                                  ),
                                )
                              }
                            />
                            <FieldLabel htmlFor={`drop-${registrationId}`}>
                              Drop {name} from the tournament
                            </FieldLabel>
                          </Field>
                        ) : null}
                      </div>
                    )
                  })}
                </FieldGroup>
              </FieldSet>
            )}
            <p role="status" className="text-sm">
              {summary}
            </p>
            {dq ? (
              <p className="text-sm">
                Remove {subject?.name} from competition and all placements. This
                cannot be undone.
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button
                disabled={!canSave}
                onClick={() =>
                  dq
                    ? setConfirming(true)
                    : void run(submit, 'Could not record the award.')
                }
              >
                {busy ? <Spinner data-icon="inline-start" /> : null}
                {dq ? 'Review disqualification' : title}
              </Button>
            </DialogFooter>
            {dq && confirming ? (
              <ConfirmActionDialog
                open
                onOpenChange={setConfirming}
                title={`Disqualify ${subject?.name}?`}
                description={`${summary} All placements for ${subject?.name} ${decklistTag(target.registrationId)} are removed. This cannot be undone.`}
                destructive
                actionLabel="Disqualify player"
                onConfirm={submit}
                failureMessage="Could not disqualify player."
              />
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
