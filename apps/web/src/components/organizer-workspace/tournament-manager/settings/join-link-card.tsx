import { useMutation, useQuery } from 'convex/react'
import { Link2, Link2Off, QrCodeIcon, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { JoinQrDialog, JoinQrTrigger } from '../join-qr-dialog'
import { joinUrl, missingJoinOrigin } from '../join-link'
import { useEventSeries } from '../use-event-series'
import type { EventSeries } from '../use-event-series'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  CopyLinkButton,
  LinkField,
} from '@/components/organizer-workspace/paid-event/share-link'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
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
  // A series shares one link, which follows its newest session.
  const series = useEventSeries(tournament)
  const shared = series?.newest ?? tournament
  return (
    <JoinQrDialog tournament={tournament}>
      {series === undefined ? null : shared.visibility === 'private' ? (
        <InviteLinkSection tournament={shared} />
      ) : (
        <>
          <PublicJoinLinkSection tournament={shared} series={series} />
          {/* It still admits players to the sessions that are private. */}
          {series && (
            <InviteLinkSection
              tournament={shared}
              leftOver={
                !series.upcoming.some(
                  ({ visibility }) => visibility === 'private',
                )
              }
              withQr={false}
            />
          )}
        </>
      )}
    </JoinQrDialog>
  )
}

function PublicJoinLinkSection({
  tournament,
  series,
}: {
  tournament: Doc<'tournaments'>
  series: EventSeries | null
}) {
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Join link"
        description={
          tournament.inviteOnly
            ? series
              ? 'This link opens the list of sessions. Players need a personal invitation email to register for one that is invite only.'
              : 'This link opens the event page. Players need a personal invitation email to register.'
            : series?.line
              ? 'This link opens the event’s page, where players join the line and see its sessions. It stays the same for printed copies.'
              : series
                ? 'This link lists every session of this event, showing which have room and any seat the player holds. It stays the same for printed copies, whichever session is open.'
                : 'Anyone with the link or code can register while registration is open. The link stays the same for printed copies. If you switch to private, any active invite link still works.'
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <ShareLink
          code={series?.publicCode ?? tournament.publicCode}
          label="Join link"
        />
      </div>
      <UnpublishedNote tournament={tournament} />
    </section>
  )
}

// `leftOver` shows the link of an event that is no longer private, if it has
// one, so it can still be replaced or turned off.
function InviteLinkSection({
  tournament,
  leftOver,
  withQr = true,
}: {
  tournament: Doc<'tournaments'>
  leftOver?: boolean
  withQr?: boolean
}) {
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
  const everySession = tournament.seriesId
    ? ' for every session of this event'
    : ''
  // The link of a series still opens its other sessions.
  const disabled =
    busy ||
    invite === undefined ||
    (tournament.lifecycle === 'cancelled' && !tournament.seriesId)

  // Create answers an existing link rather than rotating it, so two
  // organizers creating at once cannot kill each other's copies.
  async function handleCreate() {
    await run(async () => {
      await createInviteLink({ tournamentId: tournament._id })
      toast.success('Invite link created.')
    }, 'Could not create an invite link.')
  }

  if (leftOver && !invite) return null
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
              ? `This link lets anyone view the private event. Players still need a personal invitation email to register${
                  tournament.seriesId
                    ? ' for a session that is invite only'
                    : ''
                }.`
              : `Anyone with the link (or its code) can view this event and register, even while the event is private. ${
                  tournament.seriesId
                    ? 'It opens every session of the event. '
                    : ''
                }Regenerating or disabling it kills every shared copy of this link.`
        }
      />
      <div>
        {invite ? (
          <div className="flex flex-wrap items-center gap-2">
            <ShareLink code={invite.code} label="Invite link" withQr={withQr} />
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
              description={`The current link stops working${everySession}, along with every copy of it you've shared and every QR code printed with it. Players it already admitted keep their spots.`}
              actionLabel="Regenerate"
              failureMessage="Could not create an invite link."
              onConfirm={async () => {
                await regenerateInviteLink({ tournamentId: tournament._id })
                toast.success(
                  'New invite link created. The previous one no longer works.',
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
              description={`The link stops working${everySession}, along with every copy of it you've shared and every QR code printed with it, but personal invitations keep working. Players it already admitted keep their spots.`}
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

function ShareLink({
  code,
  label,
  withQr = true,
}: {
  code: string
  label: string
  withQr?: boolean
}) {
  const url = joinUrl(code)
  if (!url)
    return <p className="text-sm text-muted-foreground">{missingJoinOrigin}</p>
  return (
    <>
      <LinkField label={label} value={url} />
      <CopyLinkButton url={url} copiedMessage={`${label} copied.`} />
      {withQr && <ShowQrButton />}
    </>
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
