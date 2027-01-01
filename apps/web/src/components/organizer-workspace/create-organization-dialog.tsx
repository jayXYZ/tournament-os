import { useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function CreateOrganizationDialog({
  open,
  onOpenChange,
  onCreated,
  onCloseAutoFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (organizationId: Id<'organizations'>) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const createOrganization = useMutation(
    api.organizations.createOrganizerOrganization,
  )
  const { busy, run } = useBusyAction()

  async function handleCreateOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name') as string
    await run(async () => {
      const result = await createOrganization({ name })
      onOpenChange(false)
      onCreated(result.organizationId)
    }, 'Could not create organization.')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <form
          onSubmit={handleCreateOrganization}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Create organization</DialogTitle>
            <DialogDescription>
              Name the organizer workspace you want to use for tournaments and
              staff. We review new names before public events can go live. You
              can run private events right away.
            </DialogDescription>
          </DialogHeader>

          <Field>
            <FieldLabel htmlFor="organization-name">Name</FieldLabel>
            <Input
              id="organization-name"
              name="name"
              placeholder="Main Street Games"
              disabled={busy}
              required
            />
          </Field>

          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner data-icon="inline-start" />}
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
