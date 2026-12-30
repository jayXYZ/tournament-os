import { useMutation, useQuery } from 'convex/react'
import { Link2, Link2Off, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { isConventionLocked } from './is-convention-locked'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  CopyLinkButton,
  LinkField,
} from '@/components/organizer-workspace/paid-event/share-link'
import { conventionInviteUrl } from '@/components/organizer-workspace/tournament-manager/join-link'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

function description(convention: Doc<'conventions'>) {
  if (isConventionLocked(convention)) {
    return 'Badge registration is closed. A live link still opens the convention page, even while it is private, until you disable it.'
  }
  if (convention.visibility !== 'private') {
    return 'Nobody needs an invite while this convention is not private. The link stays live and will still work if you switch to private.'
  }
  return 'Anyone with the link can view this private convention and register for a badge. Ticket sales, capacity and fees still apply, and private events at the convention need their own invite links.'
}

// A convention's invite link (CONTEXT.md "Invite Link"). Shown for a private
// convention, and for any other that still has a live link, so an organizer
// can always see and revoke what a later switch to private would honor.
export function InviteLinkCard({
  convention,
}: {
  convention: Doc<'conventions'>
}) {
  const conventionId = convention._id
  const invite = useQuery(api.conventions.invites.getInviteLink, {
    conventionId,
  })
  const createInviteLink = useMutation(api.conventions.invites.createInviteLink)
  const regenerateInviteLink = useMutation(
    api.conventions.invites.regenerateInviteLink,
  )
  const disableInviteLink = useMutation(
    api.conventions.invites.disableInviteLink,
  )
  const { busy, run } = useBusyAction()

  if (convention.visibility !== 'private' && !invite) {
    return null
  }
  const over = isConventionLocked(convention)
  // The URL is the convention page's own, so on a convention that is not
  // private it still opens like any other visit. A draft's page is open to
  // nobody yet, so there is no remaining access to describe.
  const remainingAccess =
    convention.lifecycle === 'setup'
      ? ''
      : convention.visibility === 'private'
        ? ' Anyone who already started a badge registration keeps access.'
        : ' The convention page stays open to everyone until you switch to private.'
  const url = invite && conventionInviteUrl(convention.publicCode, invite.code)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite link</CardTitle>
        <CardDescription>{description(convention)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {invite ? (
          <div className="flex flex-wrap items-center gap-2">
            {url ? (
              <>
                <LinkField label="Invite link" value={url} />
                <CopyLinkButton url={url} copiedMessage="Invite link copied." />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Sharing is unavailable. Ask the site administrator to configure
                the public join address.
              </p>
            )}
            <ConfirmActionDialog
              trigger={
                <Button type="button" variant="outline" disabled={over}>
                  <RefreshCw data-icon="inline-start" />
                  Regenerate
                </Button>
              }
              icon={<RefreshCw />}
              title="Regenerate the invite link?"
              description={`The current link stops working as an invite, along with every copy you've shared.${remainingAccess}`}
              actionLabel="Regenerate"
              failureMessage="Could not create an invite link."
              onConfirm={async () => {
                await regenerateInviteLink({ conventionId })
                toast.success('New invite link created.')
              }}
            />
            {/* Never locked, unlike the other settings: a leaked link must
                stay revocable after the convention is over. */}
            <ConfirmActionDialog
              trigger={
                <Button type="button" variant="outline">
                  <Link2Off data-icon="inline-start" />
                  Disable
                </Button>
              }
              icon={<Link2Off />}
              destructive
              title="Disable the invite link?"
              description={`The link stops working as an invite, along with every copy you've shared.${remainingAccess}`}
              actionLabel="Disable link"
              failureMessage="Could not disable the invite link."
              onConfirm={async () => {
                await disableInviteLink({ conventionId })
                toast.success('Invite link disabled.')
              }}
            />
          </div>
        ) : (
          <Button
            type="button"
            className="w-fit"
            disabled={busy || over || invite === undefined}
            onClick={() =>
              void run(async () => {
                await createInviteLink({ conventionId })
                toast.success('Invite link created.')
              }, 'Could not create an invite link.')
            }
          >
            {busy ? <Spinner /> : <Link2 data-icon="inline-start" />}
            Create invite link
          </Button>
        )}
        {invite && convention.lifecycle === 'setup' ? (
          <p className="text-xs text-muted-foreground">
            The link starts working once you publish the convention.
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
