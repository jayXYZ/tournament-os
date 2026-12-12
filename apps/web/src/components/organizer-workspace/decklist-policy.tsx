import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { TournamentFormat } from '@paper-pairings/shared/tournament-creation-utils'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useClientClock } from '@/hooks/use-client-clock'

export function DecklistPolicyField({
  format,
  standardWindow,
  submitUntil,
  checked,
  disabled,
  onChange,
}: {
  standardWindow?: { from: number; expires: number }
  submitUntil: number
  format: TournamentFormat
  checked: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}) {
  const creationWindow = useQuery(
    api.tournaments.lifecycle.getStandardWindow,
    standardWindow ? 'skip' : {},
  )
  const release = standardWindow ?? creationWindow
  const now = useClientClock()
  const covered =
    format === 'standard' &&
    release &&
    now >= release.from &&
    now < release.expires

  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldContent>
        <FieldLabel htmlFor="enforce-legality">
          Enforce format legality
        </FieldLabel>
        <FieldDescription aria-live="polite">
          {!checked
            ? 'Manual review. Players can submit illegal or unverified lists. Staff will see them flagged.'
            : format !== 'standard'
              ? 'Automatic checks cover Standard only. Players cannot submit. Turn enforcement off to collect lists for manual review.'
              : !release
                ? 'Checking Standard coverage…'
                : !covered
                  ? 'Current Standard data is unavailable. Players cannot submit. Turn enforcement off to collect lists for manual review.'
                  : 'Only verified Standard lists can be submitted. Card data expires ' +
                    new Date(release.expires).toUTCString() +
                    '. Turn enforcement off to allow manual review.'}
          {checked && covered && submitUntil > release.expires && (
            <strong className="block">
              The submission window extends past this release. Players will be
              blocked after expiry unless card data is refreshed or you turn
              enforcement off.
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
