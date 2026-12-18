import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

const staff = api.tournaments.eventStaff
const roles = [
  ['coverage', 'Coverage reads published live pairings and scores.'],
  ['judge', 'Judges can also grant time once per table.'],
  ['scorekeeper', 'Scorekeepers can also enter an initial result.'],
] as const

export function EventStaff({
  tournamentId,
}: {
  tournamentId: Id<'tournaments'>
}) {
  const list = useQuery(staff.manage, { tournamentId })
  const assign = useMutation(staff.assign)
  const revoke = useMutation(staff.revoke)
  const [role, setRole] = useState<Doc<'eventStaff'>['role']>('coverage')
  const [code, setCode] = useState('')
  const { busy, run } = useBusyAction()
  if (!list) return null
  return (
    <section data-sentry-block className="grid gap-4 text-sm">
      <SectionHeader
        title="Event staff"
        description="Ask each helper for a staff code from Account settings. Access starts immediately for this tournament only and ends when it closes. No email is sent."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await assign({ tournamentId, role, code })
            setCode('')
            setRole('coverage')
            toast.success(
              'Assigned. The helper can open this event in Account settings.',
            )
          }, 'Could not assign staff.')
        }}
      >
        <fieldset disabled={busy} className="grid gap-3">
          <legend className="sr-only">Choose a role</legend>
          {roles.map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name="role"
                checked={role === value}
                onChange={() => setRole(value)}
              />
              {label}
            </label>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <label>
              Staff code
              <Input
                className="mt-1 font-mono"
                autoComplete="off"
                value={code}
                required
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <Button type="submit" disabled={!code.trim()}>
              Assign {role}
            </Button>
          </div>
        </fieldset>
      </form>
      {list.map((row) => (
        <div
          key={row.assignmentId}
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
        >
          <span>
            {row.name} {row.account && `#${row.account}`} · {row.role}
          </span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await revoke({ tournamentId, assignmentId: row.assignmentId })
                toast.success('Event access revoked.')
              }, 'Could not revoke access.')
            }
          >
            Revoke access
          </Button>
        </div>
      ))}
    </section>
  )
}
