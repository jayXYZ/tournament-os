import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type PublicationDraft = Pick<
  Doc<'tournaments'>,
  | 'pairingsAudience'
  | 'standingsAudience'
  | 'reviewStandings'
  | 'decklistPublication'
  | 'decklistAudience'
>

const audiences = {
  event: 'Event page visitors',
  registered: 'Registered players',
}
const timings = {
  completion: 'At tournament completion',
  start: 'At tournament start',
  private: 'Keep private',
}

function Choice<T extends string>({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: T
  options: Record<T, string>
  disabled: boolean
  onChange: (value: T) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => onChange(next as T)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Object.keys(options).map((key) => (
              <SelectItem key={key} value={key}>
                {options[key as T]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

export function PublicationFields({
  settings,
  collects,
  disabled,
  change,
}: {
  settings: PublicationDraft
  collects: boolean
  disabled: boolean
  change: (patch: PublicationDraft) => void
}) {
  const timing = settings.decklistPublication ?? 'completion'
  return (
    <FieldSet>
      <FieldLegend>Publication</FieldLegend>
      <FieldDescription>
        Event page visitors include anyone with access to the page. Registered
        players have a confirmed entry, even after they drop or are eliminated.
      </FieldDescription>
      <div className="grid gap-4 md:grid-cols-2">
        <Choice
          id="settings-pairings-audience"
          label="Pairings and match results"
          options={audiences}
          value={settings.pairingsAudience ?? 'event'}
          disabled={disabled}
          onChange={(pairingsAudience) => change({ pairingsAudience })}
        />
        <Choice
          id="settings-standings-audience"
          label="Standings"
          options={audiences}
          value={settings.standingsAudience ?? 'event'}
          disabled={disabled}
          onChange={(standingsAudience) => change({ standingsAudience })}
        />
        <Choice
          id="settings-standings-release"
          label="Release standings"
          options={{
            automatic: 'After each round',
            review: 'After staff review',
          }}
          value={settings.reviewStandings ? 'review' : 'automatic'}
          disabled={disabled}
          onChange={(value) => change({ reviewStandings: value === 'review' })}
        />
        {collects && (
          <Choice
            id="settings-decklist-publication"
            label="Share decklists"
            options={timings}
            value={timing}
            disabled={disabled}
            onChange={(decklistPublication) => change({ decklistPublication })}
          />
        )}
        {collects && timing !== 'private' && (
          <Choice
            id="settings-decklist-audience"
            label="Decklist audience"
            options={audiences}
            value={settings.decklistAudience ?? 'event'}
            disabled={disabled}
            onChange={(decklistAudience) => change({ decklistAudience })}
          />
        )}
      </div>
      <FieldDescription>
        With staff review, players see the last release until you approve new
        results in Standings. Release final standings after closing the event.
        Pairings have their own release setting.
      </FieldDescription>
    </FieldSet>
  )
}
