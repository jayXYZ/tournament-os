import { useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { describeResultPreview, useScoreEntry } from '@paper-pairings/core'
import {
  MAX_GAME_DRAWS,
  maxGameWinsGiven,
  requiredGameWins,
} from '@paper-pairings/shared/match-structure'
import type { ReactNode } from 'react'
import type { GameScore } from '@paper-pairings/core'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

type Props = {
  children?: ReactNode
  bestOf: BestOf
  allowDraws: boolean
  firstName: string
  secondName: string
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
  staff?: {
    noShow?: 'single' | 'double'
    tableNumber?: number
    saved?: GameScore
    revision: string | null
  }
  save: (score: GameScore, note: string) => Promise<unknown>
}

export function ScoreEntryDialog({
  children,
  bestOf,
  allowDraws,
  firstName,
  secondName,
  onOpenChange,
  onCloseAutoFocus,
  staff,
  save,
}: Props) {
  const entry = useScoreEntry(bestOf, allowDraws, staff?.saved)
  const { first, second, gameDraws } = entry.score
  const { busy, run } = useBusyAction()
  const [note, setNote] = useState('')
  // A live update must not silently replace the draft or convert a new
  // entry into a correction. Require review before saving against its revision.
  const [reviewedRevision, setReviewedRevision] = useState(staff?.revision)
  const [openedTable] = useState(staff?.tableNumber)
  const moved = staff?.tableNumber !== openedTable
  const changed = moved || staff?.revision !== reviewedRevision
  const submitButton = useRef<HTMLButtonElement>(null)
  const loadScoreButton = useRef<HTMLButtonElement>(null)
  const table = staff?.tableNumber
  const max = requiredGameWins(bestOf)

  function submit() {
    if (busy || changed) return
    void run(
      async () => {
        await save(entry.score, note.trim())
        onOpenChange(false)
        toast.success(staff ? 'Match result recorded.' : 'Result reported.')
      },
      staff
        ? 'Could not record the match result.'
        : 'Could not report the result.',
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open)
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>
            {staff ? 'Enter match result' : 'Report match result'}
          </DialogTitle>
          <DialogDescription>
            Enter each player’s wins
            {table === undefined ? '' : ` at table ${table}`}, then games drawn.
            {staff
              ? null
              : ' Results count immediately. An organizer can correct the score while the round is open.'}
            {staff?.noShow && (
              <>
                {staff.noShow === 'double'
                  ? ' Current result is Double loss.'
                  : ' Current result is a no-show.'}
                {' A correction does not reinstate dropped players.'}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {children}
        <form
          className="grid grid-cols-1 gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!changed) entry.request(submit)
          }}
        >
          {staff ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <CountField
                label={firstName}
                value={first}
                max={max}
                onChange={entry.setFirst}
                disabled={busy}
              />
              <CountField
                label={secondName}
                value={second}
                max={max}
                onChange={entry.setSecond}
                disabled={busy}
              />
              {!entry.intentional && (
                <CountField
                  draws
                  label="Games drawn"
                  value={gameDraws}
                  max={MAX_GAME_DRAWS}
                  onChange={entry.setDraws}
                  disabled={busy}
                />
              )}
              <Field
                className={entry.intentional ? 'sm:col-span-2' : undefined}
              >
                <FieldLabel htmlFor="result-note">Note (optional)</FieldLabel>
                <Input
                  id="result-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Why this correction?"
                  maxLength={500}
                  disabled={busy}
                />
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              <Stepper
                label={firstName}
                value={first}
                max={maxGameWinsGiven(bestOf, second)}
                onChange={entry.setFirst}
                disabled={busy}
              />
              <Stepper
                label={secondName}
                value={second}
                max={maxGameWinsGiven(bestOf, first)}
                onChange={entry.setSecond}
                disabled={busy}
              />
              {!entry.intentional && (
                <Stepper
                  draws
                  label="Games drawn"
                  value={gameDraws}
                  max={MAX_GAME_DRAWS}
                  onChange={entry.setDraws}
                  disabled={busy}
                />
              )}
            </div>
          )}
          {entry.canChooseIntentional && (
            <Button
              type="button"
              variant="link"
              disabled={busy}
              onClick={() => {
                entry.chooseIntentional()
                requestAnimationFrame(() => submitButton.current?.focus())
              }}
            >
              Use intentional draw
            </Button>
          )}
          <div
            role="status"
            className="grid grid-cols-1 gap-2 text-center text-sm [overflow-wrap:anywhere]"
          >
            {entry.suggestion && (
              <p className="text-muted-foreground">{entry.suggestion}</p>
            )}
            <p className="font-medium tabular-nums">
              {entry.error ??
                (staff
                  ? entry.scoreline
                  : describeResultPreview(
                      first,
                      second,
                      gameDraws,
                      secondName,
                    ))}
            </p>
          </div>
          {moved && (
            <p role="alert">
              This match moved. Reopen the new table and check the slip before
              saving.
            </p>
          )}
          {changed && !moved && staff?.saved && !busy && (
            <div
              role="alert"
              className="grid gap-2 rounded-md border border-border p-3"
            >
              <p>
                A newer result arrived. The saved score is{' '}
                {staff.noShow === 'double'
                  ? 'Double loss'
                  : `${staff.saved.first}–${staff.saved.second}–${staff.saved.gameDraws}`}
                . Your edits are still above.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  ref={loadScoreButton}
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const latest = staff.saved
                    if (!latest) return
                    entry.setFirst(latest.first)
                    entry.setSecond(latest.second)
                    entry.setDraws(latest.gameDraws)
                    setReviewedRevision(staff.revision)
                  }}
                >
                  Load saved score
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    entry.dismiss()
                    setReviewedRevision(staff.revision)
                  }}
                >
                  Keep my edits
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              ref={submitButton}
              type="submit"
              size="lg"
              className="h-auto min-h-10 whitespace-normal"
              disabled={busy || changed || entry.error !== null}
            >
              {busy ? <Spinner data-icon="inline-start" /> : null}
              {entry.submitLabel ?? (staff ? 'Save result' : 'Submit result')}
            </Button>
          </DialogFooter>
        </form>

        {!changed && entry.confirmation && (
          <AlertDialog
            open
            onOpenChange={(next) => {
              if (!next) entry.dismiss()
            }}
          >
            <AlertDialogContent
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                const trigger = submitButton.current
                const revealed =
                  entry.intentional &&
                  trigger?.form?.querySelector<HTMLElement>(
                    '[data-draw-control]',
                  )
                if (loadScoreButton.current) loadScoreButton.current.focus()
                else if (revealed) revealed.focus()
                else trigger?.focus()
              }}
              className="max-h-[90dvh] grid-cols-1 overflow-y-auto"
            >
              <AlertDialogHeader>
                <AlertDialogTitle>{entry.confirmation.title}</AlertDialogTitle>
                <AlertDialogDescription>
                  {entry.confirmation.description}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="sm:flex-wrap">
                <AlertDialogCancel>Back to editing</AlertDialogCancel>
                {entry.intentional && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={entry.declineIntentional}
                  >
                    No, we played
                  </Button>
                )}
                <Button type="button" onClick={() => entry.confirm(submit)}>
                  Confirm {entry.scoreline}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </DialogContent>
    </Dialog>
  )
}

type CountProps = {
  label: string
  draws?: boolean
  value: number
  max: number
  disabled: boolean
  onChange: (value: number) => void
}

function CountField({
  label,
  value,
  max,
  disabled,
  onChange,
  draws,
}: CountProps) {
  return (
    <Field>
      <FieldLabel className="w-full flex-col items-start [overflow-wrap:anywhere]">
        {label}
        <Input
          data-draw-control={draws}
          type="number"
          min={0}
          max={max}
          step={1}
          required
          disabled={disabled}
          value={Number.isNaN(value) ? '' : value}
          onChange={(event) => onChange(event.target.valueAsNumber)}
        />
      </FieldLabel>
    </Field>
  )
}

function Stepper({ label, value, max, disabled, onChange, draws }: CountProps) {
  const subject = draws ? 'games drawn' : `game wins for ${label}`
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
      <p className="min-w-0 truncate text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          data-draw-control={draws}
          aria-label={`Fewer ${subject}`}
          disabled={disabled || value <= 0}
          onClick={() => onChange(value - 1)}
        >
          <Minus />
        </Button>
        <span className="w-6 text-center text-lg font-semibold tabular-nums">
          {value}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`More ${subject}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus />
        </Button>
      </div>
    </div>
  )
}
