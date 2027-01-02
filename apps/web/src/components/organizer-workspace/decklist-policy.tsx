import { useSettledQuery } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  isConstructed,
  reviewAfter,
} from '@paper-pairings/shared/decklist-coverage'
import type { TournamentFormat } from '@paper-pairings/shared/tournament-creation-utils'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useDeckClock } from '@/hooks/use-client-clock'

export function DecklistPolicyField({
  format,
  checked,
  disabled,
  onChange,
}: {
  format: TournamentFormat
  checked: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  const automatic = checked && isConstructed(format)
  // Read once. This only explains the setting, and the clock still notices a
  // release growing old while the form is open. With none published yet this
  // stays live, so the first one clears the warning.
  const release = useSettledQuery(
    api.cardCatalog.latest,
    automatic ? {} : 'skip',
    true,
  )
  const now = useDeckClock({
    enabled: automatic && !!release,
    updatedAt: release?.updatedAt,
  })
  const delayed =
    release === null ||
    (release && (release.delayed || now - release.updatedAt >= reviewAfter))
  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldContent>
        <FieldLabel htmlFor="enforce-legality">
          Enforce format legality
        </FieldLabel>
        <FieldDescription aria-live="polite">
          {!checked
            ? 'Manual review. Players can submit illegal or unverified lists. Staff will see them flagged.'
            : isConstructed(format)
              ? 'Players must correct confirmed violations. Lists we can’t verify go to staff for review.'
              : 'Players need at least 40 maindeck cards. Staff verify each submitted list against the player’s card pool.'}
          {automatic && delayed && (
            <strong className="block">
              Card updates are delayed. Card legality warnings won’t prevent
              submission.
            </strong>
          )}
        </FieldDescription>
      </FieldContent>
      <Switch
        id="enforce-legality"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-label="Enforce format legality"
      />
    </Field>
  )
}
