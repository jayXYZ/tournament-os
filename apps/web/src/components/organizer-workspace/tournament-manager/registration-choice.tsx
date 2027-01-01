import { useId } from 'react'

import type { FunctionArgs } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { venueInput, venueTimestamp } from '@/lib/venue-time'

export type RegistrationChoice = FunctionArgs<
  typeof api.tournaments.lifecycle.setRegistration
>['registration']

// When players can register, as the publish dialog holds it. `opensAt` is a
// wall time at the venue.
export type RegistrationDraft = {
  when: 'open' | 'scheduled' | 'closed'
  opensAt: string
}

export const openNow: RegistrationDraft = { when: 'open', opensAt: '' }

export function isComplete({ when, opensAt }: RegistrationDraft) {
  return when !== 'scheduled' || opensAt !== ''
}

export function toRegistrationChoice(
  { when, opensAt }: RegistrationDraft,
  timeZone: string,
): RegistrationChoice {
  return when === 'scheduled'
    ? { opensAt: venueTimestamp(opensAt, timeZone) }
    : when
}

export function RegistrationChoiceField({
  tournament,
  value,
  onChange,
}: {
  tournament: Pick<Doc<'tournaments'>, 'startDate' | 'timeZone' | 'onDemand'>
  value: RegistrationDraft
  onChange: (next: RegistrationDraft) => void
}) {
  const id = useId()
  const choices: Array<[RegistrationDraft['when'], string]> = [
    // An on-demand event only ever takes players during its hours.
    ['open', tournament.onDemand ? 'Open during its hours' : 'Open now'],
    ['scheduled', 'Open at a set time'],
    ['closed', 'Keep closed until I open it'],
  ]
  return (
    <div className="grid gap-3">
      <RadioGroup
        aria-label="Registration"
        value={value.when}
        onValueChange={(when) =>
          onChange({ ...value, when: when as RegistrationDraft['when'] })
        }
      >
        {choices
          .filter(([when]) => when !== 'scheduled' || !tournament.onDemand)
          .map(([when, label]) => (
            <Field key={when} orientation="horizontal">
              <RadioGroupItem value={when} id={`${id}-${when}`} />
              <FieldLabel htmlFor={`${id}-${when}`}>{label}</FieldLabel>
            </Field>
          ))}
      </RadioGroup>
      {value.when === 'scheduled' ? (
        <OpeningTimeField
          tournament={tournament}
          value={value.opensAt}
          onChange={(opensAt) => onChange({ ...value, opensAt })}
        />
      ) : null}
    </div>
  )
}

export function OpeningTimeField({
  tournament: { startDate, timeZone },
  value,
  onChange,
}: {
  tournament: Pick<Doc<'tournaments'>, 'startDate' | 'timeZone'>
  value: string
  onChange: (next: string) => void
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Registration opens ({timeZone})</FieldLabel>
      <Input
        id={id}
        type="datetime-local"
        required
        max={venueInput(startDate, timeZone)}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription>
        Use the venue time, no later than the event&apos;s start.
      </FieldDescription>
    </Field>
  )
}
