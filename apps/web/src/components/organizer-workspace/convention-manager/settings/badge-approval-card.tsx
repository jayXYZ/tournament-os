import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { isConventionLocked } from './is-convention-locked'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useBusyAction } from '@/hooks/use-busy-action'

export function BadgeApprovalCard({
  convention,
}: {
  convention: Doc<'conventions'>
}) {
  const updateSetup = useMutation(
    api.conventions.lifecycle.updateConventionSetup,
  )
  const { busy, run } = useBusyAction()
  const locked = isConventionLocked(convention)

  async function handleToggle(checked: boolean) {
    await run(async () => {
      await updateSetup({
        conventionId: convention._id,
        registrationRequiresApproval: checked,
      })
      toast.success(
        checked
          ? 'New badge requests now need approval.'
          : 'Badges no longer need approval.',
      )
    }, 'Could not update badge approval.')
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Badge approval</CardTitle>
        <CardDescription>
          Whether an organizer decides who gets a badge, or badges are sold
          directly.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Field orientation="horizontal" data-disabled={locked || busy}>
          <Switch
            id="convention-badge-approval"
            checked={convention.registrationRequiresApproval ?? false}
            onCheckedChange={(checked) => void handleToggle(checked === true)}
            disabled={locked || busy}
          />
          <FieldContent>
            <FieldLabel htmlFor="convention-badge-approval">
              Require registration approval
            </FieldLabel>
            <FieldDescription>
              Review new requests in Registrations. Paid badges are charged
              after approval, so keep ticket sales open until approved players
              have paid. Turning this off admits new players directly. Pending
              requests still need review.
            </FieldDescription>
          </FieldContent>
        </Field>
      </CardContent>
    </Card>
  )
}
