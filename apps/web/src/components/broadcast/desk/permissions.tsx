import { useId, useLayoutEffect, useRef } from 'react'
import { broadcast } from '../contracts'
import type { Assignment } from '../contracts'
import type { Station } from './station'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'

type Permission = Assignment['permissionA']

export function Option({
  id: suppliedId,
  label,
  checked,
  disabled,
  onChange,
}: {
  id?: string
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  const autoId = useId()
  const id = suppliedId ?? autoId
  return (
    <Field orientation="horizontal" className="min-h-7 w-auto gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <FieldLabel
        htmlFor={id}
        className="cursor-pointer text-sm font-normal wrap-anywhere"
      >
        {label}
      </FieldLabel>
    </Field>
  )
}

export function Permissions({
  station,
  row,
  withdrawOnly = false,
}: {
  station: Station
  row: Assignment
  withdrawOnly?: boolean
}) {
  const { target, desk, approve, withdraw } = station
  const { assignmentId, appearanceRevision, permissionA, permissionB } = row
  // A remote change must drop any held key. Only restore focus for this
  // desk's own confirmed keyboard toggle and the exact saved revision.
  const prefix = useId()
  const restore = useRef<{ id: string; revision: number } | null>(null)
  useLayoutEffect(() => {
    const request = restore.current
    if (!request || appearanceRevision < request.revision) return
    restore.current = null
    if (
      request.revision === appearanceRevision &&
      document.activeElement === document.body
    )
      document.getElementById(request.id)?.focus()
  }, [appearanceRevision, approve.busy, withdraw.busy])

  function person(side: 'A' | 'B', name: string, permission: Permission) {
    function save(next: Permission) {
      const reducing =
        (permission.appear && !next.appear) ||
        (permission.showName && !next.showName)
      const args = {
        ...target,
        assignmentId,
        appearanceRevision,
        draftRevision: desk.draftRevision,
        permissionA: side === 'A' ? next : permissionA,
        permissionB: side === 'B' ? next : permissionB,
      }
      const focus = document.activeElement
      function saved(ack: { appearanceRevision: number }) {
        if (focus?.id.startsWith(prefix) && keyboard)
          restore.current = { id: focus.id, revision: ack.appearanceRevision }
      }
      const keyboard = focus?.matches(':focus-visible')
      if (!reducing) {
        void approve.run(broadcast.reviewAppearance, args, saved)
        return
      }
      withdraw.run(args, row, side, saved)
    }
    return (
      <fieldset
        key={assignmentId + '-' + side + '-' + appearanceRevision}
        className="min-w-0"
      >
        <legend className="text-sm font-medium wrap-anywhere">
          {side} · {name}
        </legend>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          <Option
            id={prefix + side + '-appear'}
            checked={permission.appear}
            disabled={
              permission.appear
                ? withdraw.busy
                : approve.busy || withdraw.busy || withdrawOnly
            }
            label="Willing to appear"
            onChange={(appear) => save({ appear, showName: false })}
          />
          <Option
            id={prefix + side + '-name'}
            checked={permission.showName}
            disabled={
              !permission.appear ||
              (permission.showName
                ? withdraw.busy
                : approve.busy || withdraw.busy || withdrawOnly)
            }
            label="May show name"
            onChange={(showName) => save({ ...permission, showName })}
          />
        </div>
      </fieldset>
    )
  }
  return (
    <div className="grid min-w-0 gap-3">
      {person('A', row.labelA, permissionA)}
      {person('B', row.labelB, permissionB)}
    </div>
  )
}
