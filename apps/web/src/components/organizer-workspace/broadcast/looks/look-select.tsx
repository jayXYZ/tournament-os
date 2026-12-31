import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { Looks } from './files'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type Output = FunctionReturnType<
  typeof api.broadcasts.setup.list
>[number]['outputs'][number]
export type ChosenLook = FunctionArgs<
  typeof api.broadcasts.looks.setLook
>['look']

const builtIn = [
  { palette: 'dark', name: 'Dark' },
  { palette: 'maroon', name: 'Maroon' },
] as const

function lookOf(value: string): ChosenLook {
  const [kind, id] = value.split(':')
  if (kind === 'theme') return { kind, themeId: id as Id<'broadcastThemes'> }
  if (kind === 'template')
    return { kind, templateId: id as Id<'broadcastTemplates'> }
  return { kind: 'palette', palette: id as Output['palette'] }
}

const valueOf = ({ look, palette }: Output) =>
  look?.kind === 'theme'
    ? `theme:${look.themeId}`
    : look?.kind === 'template'
      ? `template:${look.templateId}`
      : `palette:${palette}`

// The built-in colors, the organization's themes, and the templates that fit
// this output. Without an output, only what fits every overlay.
export function LookSelect({
  disabled,
  label,
  looks,
  onChange,
  output,
}: {
  disabled?: boolean
  label: string
  looks: Looks | undefined
  onChange: (look: ChosenLook, name: string) => void
  output?: Output
}) {
  const groups = [
    {
      label: 'Built in',
      choices: builtIn.map(({ name, palette }) => ({
        name,
        value: `palette:${palette}`,
      })),
    },
    {
      label: 'Themes',
      choices: (looks?.themes ?? []).map(({ name, themeId }) => ({
        name,
        value: `theme:${themeId}`,
      })),
    },
    {
      label: 'Templates',
      choices: (looks?.templates ?? [])
        .filter(({ kind }) => kind === output?.kind)
        .map(({ name, templateId }) => ({
          name,
          value: `template:${templateId}`,
        })),
    },
  ].filter(({ choices }) => choices.length > 0)
  return (
    <Select
      value={output ? valueOf(output) : ''}
      disabled={disabled}
      onValueChange={(value) => {
        const chosen = groups
          .flatMap(({ choices }) => choices)
          .find((choice) => choice.value === value)
        // The browser can report a value that has just left the list.
        if (chosen) onChange(lookOf(value), chosen.name)
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {groups.map((group) => (
          <SelectGroup key={group.label}>
            <SelectLabel>{group.label}</SelectLabel>
            {group.choices.map(({ name, value }) => (
              <SelectItem key={value} value={value}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
