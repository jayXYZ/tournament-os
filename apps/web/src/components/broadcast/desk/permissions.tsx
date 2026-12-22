import { useId } from 'react'
import { broadcast } from '../contracts'
import type { Assignment } from '../contracts'
import type { Station } from './station'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'

type Permission = Assignment['permissionA']

export function Option({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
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
      if (!reducing) {
        void approve.run(broadcast.reviewAppearance, args)
        return
      }
      withdraw.run(args, (latest) => {
        const saved = [
          latest.preview.assignment,
          latest.program.assignment,
          latest.control?.assignment,
        ].find((item) => item?.assignmentId === assignmentId)
        if (!saved || saved.appearanceRevision <= appearanceRevision)
          return false
        const current = side === 'A' ? saved.permissionA : saved.permissionB
        return next.appear ? !current.showName : !current.appear
      })
    }
    return (
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium wrap-anywhere">
          {side} · {name}
        </legend>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          <Option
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
