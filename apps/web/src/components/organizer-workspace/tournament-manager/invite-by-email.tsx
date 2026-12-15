import { useState } from 'react'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import { Mail } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { MailStatus } from '../mail-status'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { useBusyAction } from '@/hooks/use-busy-action'

type Props = { tournamentId: Id<'tournaments'> }

export function InviteByEmail({ tournamentId }: Props) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" type="button">
          <Mail data-icon="inline-start" />
          Invite by email
        </Button>
      </DialogTrigger>
      <DialogContent
        data-sentry-block
        className="max-h-[90dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Invite by email</DialogTitle>
          <DialogDescription>
            Send one player a link to register. This reserves no seat and
            creates no payment obligation. Enroll player seats a fee-exempt
            Guest immediately.
          </DialogDescription>
        </DialogHeader>
        <Invitations tournamentId={tournamentId} />
      </DialogContent>
    </Dialog>
  )
}

function Invitations({ tournamentId }: Props) {
  const [email, setEmail] = useState('')
  const { busy, run } = useBusyAction()
  const { results, status, loadMore } = usePaginatedQuery(
    api.personalInvitations.list,
    { tournamentId },
    { initialNumItems: 10 },
  )
  const canSend = useQuery(api.personalInvitations.canSend, { tournamentId })
  const send = useMutation(api.personalInvitations.send)
  const resend = useMutation(api.personalInvitations.resend)
  const revoke = useMutation(api.personalInvitations.revoke)
  return (
    <>
      {canSend === false ? (
        <p role="status">
          Invitation email is unavailable. You can still revoke existing links.
        </p>
      ) : canSend ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              await send({ tournamentId, email })
              setEmail('')
              toast.success('Invitation created.')
            }, 'Could not create invitation.')
          }}
        >
          <Field>
            <FieldLabel htmlFor="personal-invite-email">
              Player email
            </FieldLabel>
            <Input
              id="personal-invite-email"
              type="email"
              required
              maxLength={254}
              disabled={busy}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Button type="submit" disabled={busy}>
            Send invitation
          </Button>
        </form>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Links expire after seven days or when registration closes. Resending
        replaces the link. Revoking leaves existing entries intact.
      </p>
      <section className="min-w-0 divide-y divide-border">
        <h3 className="pb-2 font-medium">Invitations</h3>
        {status === 'LoadingFirstPage' ? (
          <p role="status">Loading invitations…</p>
        ) : null}
        {results.map((row) => {
          const revision = { id: row._id, version: row.version }
          return (
            <div key={row._id} className="flex flex-col gap-1 py-3">
              <p
                id={`player-invitation-${row._id}`}
                className="font-medium wrap-anywhere"
              >
                {row.email}
              </p>
              {row.status === 'pending' ? (
                <>
                  <p className="text-xs">Invitation pending</p>
                  <MailStatus delivery={row.delivery} />
                  <p className="text-xs text-muted-foreground">
                    Expires {new Date(row.expiresAt).toLocaleString()}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy || !canSend}
                      aria-label="Resend invitation"
                      aria-describedby={`player-invitation-${row._id}`}
                      onClick={() =>
                        void run(async () => {
                          await resend(revision)
                          toast.success('Invitation link replaced.')
                        }, 'Could not resend invitation.')
                      }
                    >
                      Resend
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label="Revoke invitation"
                      aria-describedby={`player-invitation-${row._id}`}
                      onClick={() =>
                        void run(async () => {
                          await revoke(revision)
                          toast.success('Invitation revoked.')
                        }, 'Could not revoke invitation.')
                      }
                    >
                      Revoke
                    </Button>
                  </div>
                </>
              ) : (
                <p className="capitalize text-muted-foreground">{row.status}</p>
              )}
            </div>
          )
        })}
        {status === 'Exhausted' && !results.length ? (
          <p className="pt-2 text-muted-foreground">No invitations yet.</p>
        ) : null}
        <LoadMoreButton
          status={status}
          onLoadMore={() => loadMore(10)}
          label="Load more invitations"
        />
      </section>
    </>
  )
}
