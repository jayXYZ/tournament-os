import { useState } from 'react'
import { useMutation, usePaginatedQuery } from 'convex/react'
import { Users } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { canInviteMembers } from '@paper-pairings/shared/organizer-utils'
import { MailStatus } from './mail-status'
import { useOrganization } from './organization-context'
import type { OrganizerInviteRole } from '@paper-pairings/shared/organizer-utils'
import type { OrganizationRow } from './types'
import type { FormEvent } from 'react'
import { LoadMoreButton } from '@/components/shared/load-more-button'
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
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
  const { selectedOrganization, organizations } = useOrganization()
  if (!selectedOrganization) {
    return organizations === undefined ? (
      <Skeleton className="h-72" />
    ) : (
      <p>Select an organization in the sidebar to view staff.</p>
    )
  }
  if (!canInviteMembers(selectedOrganization.membership.role)) {
    return (
      <section className="flex flex-col gap-4">
        <WorkspacePageHeader title="Staff" />
        <p>Only owners and admins can manage members and invitations.</p>
      </section>
    )
  }
  return (
    <ManageStaff
      key={selectedOrganization.organization._id}
      workspace={selectedOrganization}
    />
  )
}

function ManageStaff({ workspace }: { workspace: OrganizationRow }) {
  const organizationId = workspace.organization._id
  const inviteMember = useMutation(api.organizations.inviteMember)
  const resend = useMutation(api.organizations.resendInvitation)
  const revokeInvitation = useMutation(api.organizations.revokeInvitation)
  const {
    results: members,
    status: memberStatus,
    loadMore: loadMembers,
  } = usePaginatedQuery(
    api.organizations.listMembers,
    { organizationId },
    { initialNumItems: 25 },
  )
  const {
    results: invitations,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.organizations.listInvitations,
    { organizationId },
    { initialNumItems: 25 },
  )

  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<OrganizerInviteRole>('staff')
  const { busy, run } = useBusyAction()

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    await run(async () => {
      await inviteMember({
        organizationId,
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
            {members.map((member) => (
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
            {memberStatus === 'Exhausted' && members.length === 0 && (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Users />
                  </EmptyMedia>
                  <EmptyTitle>No members mirrored yet</EmptyTitle>
                </EmptyHeader>
              </Empty>
            )}
            {memberStatus === 'LoadingFirstPage' && (
              <Skeleton className="m-3 h-20" />
            )}
          </div>
          <LoadMoreButton
            status={memberStatus}
            onLoadMore={() => loadMembers(25)}
            label="Load more members"
          />
        </section>

        <SectionStack as="aside">
          <section>
            <SectionHeader
              title="Current access"
              description={
                <span className="capitalize">{workspace.membership.role}</span>
              }
            />
          </section>

          <section className="flex flex-col gap-4">
            <SectionHeader
              title="Invite staff"
              description="Invite an admin or staff member. New invitations send one email when delivery is enabled. They join at sign-in with the verified address. Entering a pending address updates the role without sending email."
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
                    disabled={busy}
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
                    disabled={busy}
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
                <Button type="submit" disabled={busy}>
                  {busy ? <Spinner data-icon="inline-start" /> : null}
                  Create invitation
                </Button>
              </FieldGroup>
            </form>
          </section>

          <section className="flex flex-col gap-3">
            <SectionHeader title="Invitations" />
            {invitations.map((invitation) => (
              <div
                data-sentry-block
                key={invitation._id}
                className="border-b border-border pb-3"
              >
                <p
                  id={`staff-invitation-${invitation._id}`}
                  className="wrap-anywhere text-sm font-medium"
                >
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
                {invitation.status === 'pending' && (
                  <>
                    <MailStatus delivery={invitation.delivery} />
                    <div className="mt-2 flex flex-wrap gap-2">
                      {invitation.canResend && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label="Resend invitation"
                          aria-describedby={`staff-invitation-${invitation._id}`}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await resend({
                                invitationId: invitation._id,
                                role: invitation.role,
                              })
                              toast.success('Resend requested.')
                            }, 'Could not resend invitation.')
                          }
                        >
                          Resend
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label="Revoke invitation"
                        aria-describedby={`staff-invitation-${invitation._id}`}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await revokeInvitation({
                              invitationId: invitation._id,
                            })
                            toast.success('Invitation revoked.')
                          }, 'Could not revoke invitation.')
                        }
                      >
                        Revoke invitation
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ))}
            {status === 'Exhausted' && invitations.length === 0 && (
              <p className="text-xs/relaxed text-muted-foreground">
                No invitations yet.
              </p>
            )}
            {status === 'LoadingFirstPage' && <Skeleton className="h-16" />}
            <LoadMoreButton
              status={status}
              onLoadMore={() => loadMore(25)}
              label="Load more invitations"
            />
          </section>
        </SectionStack>
      </div>
    </div>
  )
}
