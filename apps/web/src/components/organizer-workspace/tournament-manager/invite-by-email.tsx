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

type Props = { tournamentId: Id<'tournaments'>; registrationOpen: boolean }

export function InviteByEmail(props: Props) {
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
        <Invitations {...props} />
      </DialogContent>
    </Dialog>
  )
}

function Invitations({ tournamentId, registrationOpen }: Props) {
  const [email, setEmail] = useState('')
  const [listName, setListName] = useState('')
  const [inviteeName, setInviteeName] = useState('')
  const [filter, setFilter] = useState('')
  const [prepare, setPrepare] = useState(false)
  const sendDraft = useMutation(api.personalInvitations.sendDraft)

  const { busy, run } = useBusyAction()
  const { results, status, loadMore } = usePaginatedQuery(
    api.personalInvitations.list,
    { tournamentId, listName: filter.trim() || undefined },
    { initialNumItems: 10 },
  )
  const canSend = useQuery(api.personalInvitations.canSend, { tournamentId })
  const send = useMutation(api.personalInvitations.send)
  const resend = useMutation(api.personalInvitations.resend)
  const revoke = useMutation(api.personalInvitations.revoke)
  return (
    <>
      {canSend === false ? (
        <div className="flex flex-col gap-2">
          <p role="status">
            {registrationOpen
              ? 'Invitation email is unavailable.'
              : 'Open registration to send invitations. Links already sent are paused until then.'}{' '}
            You can still prepare lists and revoke existing links.
          </p>
          {!prepare ? (
            <Button variant="outline" onClick={() => setPrepare(true)}>
              Prepare list
            </Button>
          ) : null}
        </div>
      ) : null}
      {canSend || prepare ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const draft =
                !canSend ||
                event.nativeEvent.submitter?.getAttribute('value') === 'draft'
              await send({
                tournamentId,
                email,
                ...(listName.trim() ? { listName } : {}),
                ...(inviteeName.trim() ? { inviteeName } : {}),
                ...(draft ? { draft } : {}),
              })
              setInviteeName('')
              setEmail('')
              toast.success(
                draft ? 'Saved without sending.' : 'Invitation created.',
              )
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
          <Field>
            <FieldLabel htmlFor="list-name">List name</FieldLabel>
            <Input
              id="list-name"
              maxLength={80}
              value={listName}
              disabled={busy}
              onChange={(e) => setListName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="invitee-name">
              Player name (optional, private)
            </FieldLabel>
            <Input
              id="invitee-name"
              maxLength={80}
              value={inviteeName}
              disabled={busy}
              onChange={(e) => setInviteeName(e.target.value)}
            />
          </Field>
          <Button
            type="submit"
            variant="outline"
            value="draft"
            disabled={busy || !listName.trim()}
          >
            Save to list without sending
          </Button>
          {canSend ? (
            <Button type="submit" disabled={busy}>
              Send invitation
            </Button>
          ) : null}
        </form>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Links expire after seven days or when play starts, and pause while
        registration is closed. Resending replaces the link and keeps its
        acceptance. A new invitation after expiry or revocation starts with no
        acceptance. Check Registrations for existing entries and payments.
      </p>
      <section className="min-w-0 divide-y divide-border">
        <h3 className="pb-2 font-medium">Invitations</h3>
        <Field>
          <FieldLabel htmlFor="list-filter">
            Filter by exact list name
          </FieldLabel>
          <Input
            id="list-filter"
            maxLength={80}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </Field>

        {status === 'LoadingFirstPage' ? (
          <p role="status">Loading invitations…</p>
        ) : null}
        {results.map((row) => {
          const revision = { id: row._id, version: row.version }
          return (
            <div key={row._id} className="flex flex-col gap-1 py-3">
              {row.listName || row.inviteeName ? (
                <p className="text-sm wrap-anywhere">
                  {[row.listName, row.inviteeName].filter(Boolean).join(' · ')}
                </p>
              ) : null}
              {row.acceptedAt ? (
                <p className="text-sm">
                  Accepted {new Date(row.acceptedAt).toLocaleString()}
                </p>
              ) : null}
              <p
                id={`player-invitation-${row._id}`}
                className="font-medium wrap-anywhere"
              >
                {row.email}
              </p>
              {row.status === 'draft' ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || !canSend}
                    aria-describedby={`player-invitation-${row._id}`}
                    onClick={() =>
                      void run(
                        () => sendDraft(revision),
                        'Could not send invitation.',
                      )
                    }
                  >
                    Send invitation
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-describedby={`player-invitation-${row._id}`}
                    onClick={() =>
                      void run(
                        () => revoke(revision),
                        'Could not remove draft.',
                      )
                    }
                  >
                    Remove draft
                  </Button>
                </div>
              ) : row.status === 'pending' ? (
                <>
                  <p className="text-xs">
                    {row.acceptedAt ? 'Link active' : 'Invitation pending'}
                  </p>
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
