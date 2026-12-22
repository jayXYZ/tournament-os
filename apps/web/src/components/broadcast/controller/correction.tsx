import { useId, useLayoutEffect, useRef, useState } from 'react'
import { gameWinsEntryError } from '@paper-pairings/shared/match-structure'
import { scoreLine } from '../contracts'
import type { Operator, Score } from '../contracts'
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function Correction({
  view,
  disabled,
  save,
}: {
  view: Operator
  disabled: boolean
  save: (values: Score) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        asChild
        onClick={(event) => {
          if (disabled) event.preventDefault()
        }}
      >
        <Button variant="outline" aria-disabled={disabled}>
          Correct totals
        </Button>
      </DialogTrigger>
      <DialogContent data-sentry-block>
        <DialogHeader className="mr-7">
          <DialogTitle>Correct observed totals</DialogTitle>
          <DialogDescription>
            Table {view.table} · Best of {view.bestOf}. This updates the
            broadcast only. Check with the table first.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <CorrectionForm
            key={view.observationRevision}
            view={view}
            disabled={disabled}
            save={(values) => {
              save(values)
              setOpen(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CorrectionForm({
  view,
  disabled,
  save,
}: {
  view: Operator
  disabled: boolean
  save: (values: Score) => void
}) {
  const id = useId()
  const [fields, setFields] = useState(() =>
    Object.fromEntries(
      Object.entries(view.observed).map(([key, value]) => [key, String(value)]),
    ),
  )
  const [review, setReview] = useState(false)
  const summary = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (review) summary.current?.focus()
  }, [review])
  const { labelA, labelB, bestOf } = view
  const number = (key: keyof Score) =>
    /^-?\d+$/.test(fields[key]) ? Number(fields[key]) : NaN
  const values = {
    lifeA: number('lifeA'),
    lifeB: number('lifeB'),
    winsA: number('winsA'),
    winsB: number('winsB'),
    draws: number('draws'),
  }
  const { lifeA, lifeB, winsA, winsB, draws } = values
  const issue = !Object.values(values).every(Number.isSafeInteger)
    ? 'Use whole numbers for all totals.'
    : winsA === 0 && winsB === 0 && draws === 0
      ? null
      : gameWinsEntryError(bestOf, winsA, winsB, draws)
  function field(key: keyof Score, label: string) {
    return (
      <Field className="min-w-0">
        <FieldLabel className="wrap-anywhere" htmlFor={id + key}>
          {label}
        </FieldLabel>
        <Input
          id={id + key}
          value={fields[key]}
          onChange={(event) =>
            setFields({ ...fields, [key]: event.target.value })
          }
        />
      </Field>
    )
  }
  return (
    <form
      className="grid gap-4"
      onKeyDownCapture={(e) => {
        if (e.repeat && e.key === 'Enter') e.preventDefault()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (disabled || issue) return
        if (review) save(values)
        else setReview(true)
      }}
    >
      {review ? (
        <div
          ref={summary}
          role="group"
          aria-label="Review corrected totals"
          tabIndex={-1}
          className="grid gap-1 text-sm wrap-anywhere"
        >
          <p>
            A · {labelA} — {lifeA} life
          </p>
          <p>
            B · {labelB} — {lifeB} life
          </p>
          <p>Games {scoreLine(values)}</p>
        </div>
      ) : (
        <FieldGroup className="grid grid-cols-2">
          {field('lifeA', 'A · ' + labelA + ' life')}
          {field('lifeB', 'B · ' + labelB + ' life')}
          {field('winsA', 'A wins')}
          {field('winsB', 'B wins')}
          {field('draws', 'Drawn games')}
        </FieldGroup>
      )}
      {issue && (
        <p role="alert" className="text-sm text-red-a11">
          {issue}
        </p>
      )}
      <DialogFooter>
        {review ? (
          <Button
            variant="outline"
            type="button"
            onClick={() => setReview(false)}
          >
            Edit
          </Button>
        ) : (
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
        )}
        <Button
          key={review ? 'apply' : 'review'}
          type="submit"
          disabled={disabled || !!issue}
          onClick={(e) => {
            if (review && e.detail > 1) e.preventDefault()
          }}
        >
          {review ? 'Apply correction' : 'Review correction'}
        </Button>
      </DialogFooter>
    </form>
  )
}
