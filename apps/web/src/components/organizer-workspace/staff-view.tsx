import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Users } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { canInviteMembers } from '@paper-pairings/shared/organizer-utils'
import { useOrganization } from './organization-context'
import type { OrganizerInviteRole } from '@paper-pairings/shared/organizer-utils'
import type { FormEvent } from 'react'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function StaffView() {
  const { selectedOrganizationId, selectedOrganization } = useOrganization()
  const inviteMember = useMutation(api.organizations.inviteMember)

  const members = useQuery(
    api.organizations.listMembers,
    selectedOrganizationId
      ? { organizationId: selectedOrganizationId }
      : 'skip',
  )
  const invitations = useQuery(
    api.organizations.listInvitations,
    selectedOrganizationId
      ? { organizationId: selectedOrganizationId }
      : 'skip',
  )

  const activeMembership = selectedOrganization?.membership ?? null
  const mayInvite = activeMembership
    ? canInviteMembers(activeMembership.role)
    : false

  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<OrganizerInviteRole>('staff')
  const { busy, run } = useBusyAction()

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedOrganizationId) {
      return
    }

    await run(async () => {
      await inviteMember({
        organizationId: selectedOrganizationId,
        email: inviteEmail,
        role: inviteRole,
      })
      setInviteEmail('')
      setInviteRole('staff')
      toast.success('Invitation pending', {
        description: 'Ask them to sign in with the invited address.',
      })
    }, 'Could not create invitation.')
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspacePageHeader title="Staff" />

      <div className="grid gap-8 xl:grid-cols-[1fr_360px]">
        <section className="flex flex-col gap-4">
          <SectionHeader
            title="Members"
            description="Mirrored organization memberships for the selected workspace."
          />
          {/* The member list frames itself like a table so it reads as the
              page's main content rather than as a boxed aside. */}
          <div className="divide-y divide-border rounded-lg border border-border">
            {(members ?? []).map((member) => (
              <div
                key={member._id}
                className="grid gap-2 px-3 py-3 sm:grid-cols-[1fr_auto_auto]"
              >
                <span className="text-sm font-medium">
                  {member.email ?? 'No email on file'}
                </span>
                <span className="text-xs capitalize text-muted-foreground">
                  {member.role}
                </span>
                <span className="text-xs capitalize text-muted-foreground">
                  {member.status}
                </span>
              </div>
            ))}
            {members?.length === 0 && (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Users />
                  </EmptyMedia>
                  <EmptyTitle>No members mirrored yet</EmptyTitle>
                </EmptyHeader>
              </Empty>
            )}
            {members === undefined && <Skeleton className="m-3 h-20" />}
          </div>
        </section>

        <SectionStack as="aside">
          <section>
            <SectionHeader
              title="Current access"
              description={
                <span className="capitalize">
                  {activeMembership?.role ?? 'No org'}
                </span>
              }
            />
          </section>

          <section className="flex flex-col gap-4">
            <SectionHeader
              title="Invite staff"
              description="Owners and admins can invite an admin or staff member. Ask them to sign in with the invited address."
            />
            <form onSubmit={handleInvite}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="invite-email">Email</FieldLabel>
                  <Input
                    id="invite-email"
                    value={inviteEmail}
                    onChange={(event) => setInviteEmail(event.target.value)}
                    placeholder="judge@example.com"
                    type="email"
                    disabled={!mayInvite}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel>Role</FieldLabel>
                  <Select
                    value={inviteRole}
                    onValueChange={(value) =>
                      setInviteRole(value as OrganizerInviteRole)
                    }
                    disabled={!mayInvite}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="staff">Staff</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Button type="submit" disabled={!mayInvite || busy}>
                  {busy ? <Spinner data-icon="inline-start" /> : null}
                  Create invitation
                </Button>
                {!mayInvite && (
                  <FieldDescription>
                    Only owners and admins can invite organizer staff.
                  </FieldDescription>
                )}
              </FieldGroup>
            </form>
          </section>

          <section className="flex flex-col gap-3">
            <SectionHeader title="Invitations" />
            {(invitations ?? []).map((invitation) => (
              <div key={invitation._id} className="border-b border-border pb-3">
                <p className="truncate text-sm font-medium">
                  {invitation.email}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  <span className="capitalize">{invitation.role}</span> ·{' '}
                  {invitation.status === 'pending' ? (
                    'Invitation pending'
                  ) : (
                    <span className="capitalize">{invitation.status}</span>
                  )}
                </p>
              </div>
            ))}
            {invitations?.length === 0 && (
              <p className="text-xs/relaxed text-muted-foreground">
                No invitations yet.
              </p>
            )}
            {invitations === undefined && <Skeleton className="h-16" />}
          </section>
        </SectionStack>
      </div>
    </div>
  )
}
