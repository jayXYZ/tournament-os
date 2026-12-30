import { useRef, useState } from 'react'
import { useConvex, useMutation, useQuery } from 'convex/react'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import type { FunctionReturnType } from 'convex/server'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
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
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'

const imports = api.tournaments.entrantImport
type Preview = FunctionReturnType<typeof imports.preview>

export function EntrantImportDialog({
  tournamentId,
  mode,
  fields,
}: {
  fields?: Doc<'tournaments'>['registrationFields']
  tournamentId: Id<'tournaments'>
  mode: 'roster' | 'registration' | 'late'
}) {
  const inProgress = mode === 'late'
  const seats = useQuery(
    api.tournaments.registrations.getLateEntrySeats,
    inProgress ? { tournamentId } : 'skip',
  )
  const convex = useConvex()
  const confirm = useMutation(imports.confirm)
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File>()
  const [review, setReview] = useState<{ csv: string; preview: Preview }>()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'preview' | 'import'>()
  const request = useRef(0)
  if (!open && inProgress && seats == null) return null

  const header = ['name', 'email']
  if (fields && fields.publisher !== 'off') header.push('publisher_id')
  if (fields && fields.eligibility !== 'off') header.push('eligibility')
  const template = fields
    ? 'data:text/csv;charset=utf-8,' +
      encodeURIComponent(header.join(',') + '\r\n')
    : '/entrants.csv'

  function select(next?: File) {
    request.current++
    setBusy(undefined)
    setFile(next)
    setReview(undefined)
    setReason('')
    setError('')
  }

  async function previewFile() {
    if (!file || busy) return
    if (file.size > 65536) {
      setError('Split the CSV into files of at most 64 KiB.')
      return
    }
    const id = ++request.current
    setBusy('preview')
    setError('')
    try {
      const bytes = await file.arrayBuffer()
      if (id !== request.current) return
      let csv: string
      try {
        csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        setError('Save the file as a UTF-8 CSV and choose it again.')
        return
      }
      const preview = await convex.query(imports.preview, { tournamentId, csv })
      if (id === request.current) setReview({ csv, preview })
    } catch (err) {
      if (id === request.current)
        setError(mutationErrorMessage(err, 'Could not preview this file.'))
    } finally {
      if (id === request.current) setBusy(undefined)
    }
  }

  const preview = review?.preview
  const ready = preview?.rows.filter((r) => r.status === 'ready').length ?? 0
  const errors = preview?.rows.filter((r) => r.status === 'error').length ?? 0
  const duplicates = (preview?.rows.length ?? 0) - ready - errors
  const late = preview?.late
  const blocked = !!busy || !ready || !!errors || (!!late && !reason.trim())
  async function importReady() {
    if (!review || blocked) return
    setBusy('import')
    try {
      const count = await confirm({
        tournamentId,
        csv: review.csv,
        token: review.preview.token,
        ...(late ? { reason: reason.trim() } : {}),
      })
      toast.success(
        `Imported ${count} ${count === 1 ? 'entrant' : 'entrants'}.`,
      )
      setOpen(false)
      select()
    } catch (err) {
      select(file)
      setError(
        mutationErrorMessage(
          err,
          'Could not import entrants. Preview the file again.',
        ),
      )
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy === 'import') return
        setOpen(next)
        if (!next) select()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <FileUp data-icon="inline-start" />
          Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent
        data-sentry-block
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl print:hidden"
        showCloseButton={busy !== 'import'}
      >
        <DialogHeader>
          <DialogTitle>Import entrants</DialogTitle>
          <DialogDescription>
            {mode === 'roster'
              ? 'Use a name, email or both. Import confirms each ready entry immediately. With both, the name lasts until the player claims the entry. Roster downloads omit emails and show Name withheld for entries without a display name.'
              : inProgress
                ? 'Late entrants need a name. With an email, the player can claim the entry later and it then follows the name on their account. Settle any entry fees outside the app.'
                : 'Use a name, email or both. Email alone leaves the player awaiting details. With both, the name lasts until the player claims the entry, which then follows the name on their account. Settle any entry fees outside the app.'}
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="entrant-file">Entrant CSV</FieldLabel>
          <Input
            id="entrant-file"
            type="file"
            accept=".csv,text/csv"
            disabled={busy === 'import'}
            onClick={(e) => {
              // Reopening the same path after correcting a file must trigger
              // a new read. Discard any earlier review, even on picker cancel.
              e.currentTarget.value = ''
              select()
            }}
            onChange={(e) => select(e.target.files?.[0])}
          />
          <p className="text-muted-foreground">
            UTF-8 · 100 entrants · 64 KiB maximum.{' '}
            <a className="underline" href={template} download="entrants.csv">
              Download {header.join(',')} template
            </a>
          </p>
        </Field>
        {fields && (
          <div className="grid gap-1 text-sm">
            {fields.publisher !== 'off' && (
              <p>
                Publisher ID ({fields.publisher}) · 3–32 letters, digits or
                hyphens
              </p>
            )}
            {fields.eligibility !== 'off' && (
              <p>
                Eligibility ({fields.eligibility}) · Enter yes only if the
                player confirmed.
              </p>
            )}
            <p className="text-muted-foreground">
              Use only player-supplied answers. Leave optional cells blank. No
              birthdates, documents or sharing choices. Answers stay private
              unless the player shares them.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-red-11">
            {error}
          </p>
        )}
        {preview && (
          <>
            {fields && (
              <div className="grid gap-1 text-sm">
                <p className="font-medium">Registration field mapping</p>
                {(['publisher_id', 'eligibility'] as const).map((column) => {
                  const index = preview.columns.indexOf(column)
                  const fieldMode =
                    column === 'publisher_id'
                      ? fields.publisher
                      : fields.eligibility
                  if (fieldMode === 'off') return null
                  return (
                    <p key={column}>
                      {column === 'publisher_id'
                        ? 'Publisher ID'
                        : 'Eligibility'}{' '}
                      ·{' '}
                      {index < 0
                        ? 'No column'
                        : `Column ${index + 3} (${column})`}{' '}
                      · {fieldMode}
                    </p>
                  )
                })}
                <p className="text-muted-foreground">
                  Private values are hidden. Importing does not grant sharing
                  permission.
                </p>
              </div>
            )}
            <div aria-live="polite">
              <p className="font-medium tabular-nums">
                {ready} ready · {duplicates}{' '}
                {duplicates === 1 ? 'duplicate' : 'duplicates'} · {errors}{' '}
                {errors === 1 ? 'error' : 'errors'}
              </p>
              <p>
                {preview.seatsRemaining}{' '}
                {preview.seatsRemaining === 1 ? 'seat' : 'seats'} available.
                Duplicates will be skipped.
              </p>
              {errors > 0 && (
                <p className="text-red-11">
                  Fix all errors and choose the corrected file before importing.
                </p>
              )}
            </div>
            <ol className="max-h-[32dvh] min-w-0 divide-y overflow-y-auto border-y">
              {preview.rows.map((row) => (
                <li key={row.line} className="flex items-start gap-3 py-2">
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    Line {row.line}
                  </span>
                  <div className="min-w-0 grow wrap-anywhere">
                    <p className="font-medium">
                      {[row.name, row.email].filter(Boolean).join(' · ') ||
                        (row.status === 'error'
                          ? 'Check source row'
                          : 'Empty row')}
                    </p>
                    {row.detail && (
                      <p className="text-muted-foreground">{row.detail}</p>
                    )}
                  </div>
                  <span
                    className={
                      row.status === 'error' ? 'text-red-11' : 'font-medium'
                    }
                  >
                    {
                      {
                        ready: 'Ready',
                        duplicate: 'Duplicate',
                        error: 'Error',
                      }[row.status]
                    }
                  </span>
                </li>
              ))}
            </ol>
            {late ? (
              <div className="space-y-2">
                <p>
                  Each entrant starts with {late.rounds.length} match{' '}
                  {late.rounds.length === 1 ? 'loss' : 'losses'} and can play
                  from round {late.rounds.length + 1}. Check-in stays frozen.
                </p>
                <p className="text-muted-foreground">
                  {late.rounds
                    .map(
                      (round, i) =>
                        `Round ${i + 1} (${round.state}) · 0–${late.gameLossesPerRound}`,
                    )
                    .join(' / ')}
                </p>
                <Field>
                  <FieldLabel htmlFor="import-reason">
                    Late entry reason for all entrants (visible in Activity)
                  </FieldLabel>
                  <Input
                    id="import-reason"
                    value={reason}
                    required
                    maxLength={300}
                    disabled={!!busy}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
              </div>
            ) : (
              preview.checkIn && <p>New entrants will await check-in.</p>
            )}
          </>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy === 'import'}
            onClick={() => {
              select()
              setOpen(false)
            }}
          >
            Cancel
          </Button>
          {preview ? (
            <Button type="button" disabled={blocked} onClick={importReady}>
              {busy && <Spinner />}Confirm {late ? 'losses and ' : ''}import (
              {ready})
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!!busy || !file}
              onClick={previewFile}
            >
              {busy && <Spinner />}Preview CSV
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
