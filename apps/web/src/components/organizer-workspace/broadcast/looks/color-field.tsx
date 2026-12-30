import { useId, useState } from 'react'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

// "#rrggbb", with two more digits when it is partly see-through.
export function ColorField({
  label,
  onChange,
  transparency = false,
  value,
}: {
  label: string
  onChange: (color: string) => void
  transparency?: boolean
  value: string
}) {
  const id = useId()
  const color = value.slice(0, 7)
  const opacity = Math.round((parseInt(value.slice(7) || 'ff', 16) / 255) * 100)
  const withOpacity = (next: string, percent: number) =>
    percent === 100
      ? next
      : next +
        Math.round(percent * 2.55)
          .toString(16)
          .padStart(2, '0')
  return (
    <div className="flex items-end gap-2">
      <Field className="flex-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Input
          id={id}
          type="color"
          className="px-1 py-1"
          value={color}
          onChange={(event) =>
            onChange(withOpacity(event.target.value, opacity))
          }
        />
      </Field>
      {transparency && (
        <NumberField
          label="Opacity %"
          min={0}
          max={100}
          value={opacity}
          onChange={(percent) => onChange(withOpacity(color, percent))}
        />
      )}
    </div>
  )
}

// Keeps what is being typed until it is a number in range, so clearing the box
// does not throw the layer to the corner.
export function NumberField({
  label,
  max,
  min,
  onChange,
  step = 1,
  value,
}: {
  label: string
  max: number
  min: number
  onChange: (value: number) => void
  step?: number
  value: number
}) {
  const id = useId()
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <Field className="min-w-0 flex-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={typed ?? value}
        onBlur={() => setTyped(null)}
        onChange={(event) => {
          setTyped(event.target.value)
          const next = event.target.valueAsNumber
          if (
            next >= min &&
            next <= max &&
            (step < 1 || Number.isInteger(next))
          )
            onChange(next)
        }}
      />
    </Field>
  )
}
