import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionArgs } from 'convex/server'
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

export function RecordForm({
  subject,
  pairing,
  close,
}: {
  subject: Subject
  pairing?: PairingRow
  close: () => void
}) {
  const record = useMutation(api.tournaments.conduct.record)
  const { busy, run } = useBusyAction()
  const [attach, setAttach] = useState(!!pairing)
  return (
    <form
      className="grid gap-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        const facts = readFacts(new FormData(event.currentTarget))
        void run(async () => {
          await record({
            ...subject,
            facts,
            matchId: attach ? pairing?.match._id : undefined,
          })
          toast.success('Warning recorded.')
          close()
        }, 'Could not record the warning.')
      }}
    >
      <p className="text-muted-foreground">
        Private to this organization. Use test data only while the retention
        policy is under review.
      </p>
      {pairing && (
        <label>
          <input
            type="checkbox"
            checked={attach}
            onChange={(e) => setAttach(e.target.checked)}
          />{' '}
          Include this match and round
        </label>
      )}
      <FactsFields />
      <p>Warning only. Scores and participation stay unchanged.</p>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button disabled={busy}>Record warning</Button>
      </DialogFooter>
    </form>
  )
}
