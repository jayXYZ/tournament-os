import { useMutation, useQuery } from 'convex/react'
import { Copy, Link2, Link2Off, QrCodeIcon, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { JoinQrDialog, JoinQrTrigger } from '../join-qr-dialog'
import { joinUrl, missingJoinOrigin } from '../join-link'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

// The settings card for sharing the event, which follows its visibility. A
// public or unlisted event shares its join link, built on the stable public
// code; a private event shares its invite link instead (CONTEXT.md "Invite
// Link"), the one card where minting, rotating, and disabling it live. The
// QR dialog wraps both bodies, so one left open stays open when the
// visibility changes and switches to the other code.
export function JoinLinkCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  return (
    <JoinQrDialog tournament={tournament}>
      {tournament.visibility === 'private' ? (
        <InviteLinkSection tournament={tournament} />
      ) : (
        <PublicJoinLinkSection tournament={tournament} />
      )}
    </JoinQrDialog>
  )
}

function PublicJoinLinkSection({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Join link"
        description={
          tournament.inviteOnly
            ? 'This link opens the event page. Players need a personal invitation email to register.'
            : "Anyone with this link (or the event's code) can open the event page and register. It never changes, so printed copies keep working. Making the event private is how you stop it admitting anyone — though an invite link from an earlier private spell still admits players, and this card shows it again then."
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <ShareLink code={tournament.publicCode} label="Join link" />
      </div>
      <UnpublishedNote tournament={tournament} />
    </section>
  )
}

function InviteLinkSection({ tournament }: { tournament: Doc<'tournaments'> }) {
  const invite = useQuery(api.tournaments.invites.getInviteLink, {
    tournamentId: tournament._id,
  })
  const createInviteLink = useMutation(api.tournaments.invites.createInviteLink)
  const regenerateInviteLink = useMutation(
    api.tournaments.invites.regenerateInviteLink,
  )
  const disableInviteLink = useMutation(
    api.tournaments.invites.disableInviteLink,
  )
  const { busy, run } = useBusyAction()
  const disabled =
    busy || invite === undefined || tournament.lifecycle === 'cancelled'

  // Create answers an existing link rather than rotating it, so two
  // organizers creating at once cannot kill each other's copies.
  async function handleCreate() {
    await run(async () => {
      await createInviteLink({ tournamentId: tournament._id })
      toast.success('Invite link created.')
    }, 'Could not create an invite link.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Invite link"
        description={
          tournament.format === 'registration only' &&
          (tournament.lifecycle === 'completed' ||
            tournament.lifecycle === 'cancelled')
            ? 'Registration is closed. Existing links can still open the event page.'
            : tournament.inviteOnly
              ? 'This link lets anyone view the private event. Players still need a personal invitation email to register.'
              : 'Anyone with the link (or its code) can view this event and register, even while the event is private. Regenerating or disabling it kills every previously shared link.'
        }
      />
      <div>
        {invite ? (
          <div className="flex flex-wrap items-center gap-2">
            <ShareLink code={invite.code} label="Invite link" />
            {/* Rotation is the only way to revoke an invite, and it kills
                every shared and printed copy at once, so neither action runs
                on a single click. */}
            <ConfirmActionDialog
              trigger={
                <Button type="button" variant="outline" disabled={disabled}>
                  <RefreshCw data-icon="inline-start" />
                  Regenerate
                </Button>
              }
              icon={<RefreshCw />}
              title="Regenerate the invite link?"
              description="The current link stops working, along with every copy you've shared and every printed QR code. Players it already admitted keep their spots."
              actionLabel="Regenerate"
              failureMessage="Could not create an invite link."
              onConfirm={async () => {
                await regenerateInviteLink({ tournamentId: tournament._id })
                toast.success(
                  'New invite link created. Previously shared links no longer work.',
                )
              }}
            />
            <ConfirmActionDialog
              trigger={
                <Button type="button" variant="outline" disabled={disabled}>
                  <Link2Off data-icon="inline-start" />
                  Disable
                </Button>
              }
              icon={<Link2Off />}
              destructive
              title="Disable the invite link?"
              description="The link stops working, along with every copy you've shared and every printed QR code, but personal invitations keep working. Players it already admitted keep their spots."
              actionLabel="Disable link"
              failureMessage="Could not disable the invite link."
              onConfirm={async () => {
                await disableInviteLink({ tournamentId: tournament._id })
                toast.success(
                  'Invite link disabled. Players it already admitted keep their spots.',
                )
              }}
            />
          </div>
        ) : (
          <Button type="button" disabled={disabled} onClick={handleCreate}>
            {busy ? <Spinner /> : <Link2 data-icon="inline-start" />}
            Create invite link
          </Button>
        )}
      </div>
      {invite ? <UnpublishedNote tournament={tournament} /> : null}
    </section>
  )
}

function ShareLink({ code, label }: { code: string; label: string }) {
  const url = joinUrl(code)
  if (!url)
    return <p className="text-sm text-muted-foreground">{missingJoinOrigin}</p>
  return (
    <>
      <LinkField label={label} value={url} />
      <CopyLinkButton url={url} copiedMessage={`${label} copied.`} />
      <ShowQrButton />
    </>
  )
}

function LinkField({ label, value }: { label: string; value: string }) {
  return (
    <Input
      readOnly
      value={value}
      onFocus={(event) => event.currentTarget.select()}
      aria-label={label}
      className="max-w-md font-mono text-sm"
    />
  )
}

function CopyLinkButton({
  url,
  copiedMessage,
}: {
  url: string
  copiedMessage: string
}) {
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(copiedMessage)
    } catch {
      toast.error('Could not copy the link — copy it from the field instead.')
    }
  }
  return (
    <Button type="button" variant="outline" onClick={handleCopy}>
      <Copy data-icon="inline-start" />
      Copy
    </Button>
  )
}

// Always enabled, whatever the lifecycle: the dialog itself explains why an
// unpublished or closed event has no code to show.
function ShowQrButton() {
  return (
    <JoinQrTrigger asChild>
      <Button type="button" variant="outline">
        <QrCodeIcon data-icon="inline-start" />
        Show QR code
      </Button>
    </JoinQrTrigger>
  )
}

// Either link can be copied before publication, but it opens nothing until
// then (resolveJoinCode treats a setup event as unknown).
function UnpublishedNote({ tournament }: { tournament: Doc<'tournaments'> }) {
  if (tournament.lifecycle !== 'setup') {
    return null
  }
  return (
    <p className="text-xs text-muted-foreground">
      The link starts working once you publish the event.
    </p>
  )
}
