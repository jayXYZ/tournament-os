# Reviewing organization names

Any signed-in account can create an organization. The platform operator
approves its name before the organization can reach the public. This keeps
impersonation and offensive names off public pages without blocking setup.

## What each state allows

|                                      | Unreviewed | Approved | Rejected |
| ------------------------------------ | ---------- | -------- | -------- |
| Drafts and test events               | Yes        | Yes      | Yes      |
| Publish a private event              | Yes        | Yes      | No       |
| Publish a public or unlisted event   | No         | Yes      | No       |
| Open the next session of a series    | If private | Yes      | No       |
| Add start times to a published event | If private | Yes      | No       |
| Staff and player invitations         | No         | Yes      | No       |
| Start Stripe onboarding              | No         | Yes      | No       |

- Event pages and a player's own event list label the organizer **Unreviewed
  organizer** until approval.
- A rejected name is hidden from players, including on private events that are
  already published. Those events keep running.
- After a rejection, a new name stays hidden and publishing stays closed until
  the operator approves it.
- Cancelling a draft that could not have been published makes it private and
  deletes its invite link, so cancelling never reveals it.
- A rejected name can be requested again, for example with proof. The queue and
  the email show the last rejection.
- Renaming an approved organization keeps the approved name in place until the
  new one is approved. Saving the approved name again withdraws the request.
- An on-demand event creates no sessions after a rejection, and players keep
  their place in line until its last start. Once a new name is approved, the line
  moves again when the next player joins. **Create session now** moves it sooner.
- Publishing an event that repeats at set times publishes every start time, so
  one that can't be published holds back the rest. The organizer sees which.
- A test event created with automatic start needs what publishing needs. It is
  private if created before approval and stays private. One created after
  approval is unlisted.

Approval means the name raised no concern. It does not verify identity. For
a known store or brand, ask for proof such as a message from its own domain.

Review covers organization names only. Nobody reviews event names, event
details or profile pictures. Profile pictures appear only to organization
members. To reverse an approval, [suspend the organization](#suspending-an-organization).

## Automatic checks

Organization, event, convention and ticket names that contain a slur are
refused when they are saved. The list in `model/nameChecks.ts` is short on
purpose. It holds words that are slurs in almost any name, because an
organizer cannot appeal a refusal. It misses some spellings, such as two words
run together. Reviewers must still read every organization name. Player names
are not checked.

A name that resembles a known brand or an already approved organization is not
refused. The queue and the email list a warning, so you can ask for proof. They also
warn about words that are a slur only in some names, such as "Kike".
The comparison ignores case, accents, spacing, repeated letters and lookalike
characters. Add brands to `KNOWN_NAMES` in the same file.

## Reviewing a request

All functions are internal. Run them from the Convex dashboard, or from the
repository root with
`pnpm --filter @paper-pairings/backend exec convex run <function> '<args>'`.
Add `--prod` for production. Do not paste an organization's name into a shell
command. The arguments never need it.

1. Run `organizationReviews:listPending`. It returns the oldest 100 requests.
   `approvedName` is set when an approved organization wants a new name.
2. Run `organizationReviews:approve` or `organizationReviews:reject`. Copy
   `organizationId` and `request` from the list and enter your name as
   `reviewer`. A rejection also needs a `reason`, which the organizer sees.

```json
{ "organizationId": "…", "request": 1, "reviewer": "Sam" }
```

`request` ties the decision to the name you read. If the organizer changed
it since, the call refuses and you list the queue again.

The `organizationReviews` table keeps each decision with its name, reviewer
and reason. Archiving an organization withdraws its request.

## Suspending an organization

Suspend an organization that was approved by mistake or misuses its approval.
Run `organizationReviews:suspend`. Every member sees the `reason`.

```json
{ "organizationId": "…", "reviewer": "Sam", "reason": "…" }
```

- Members lose access to the organization and its events at
  once. The Admin page shows members the reason.
- Its events leave public listings at once. Their pages, join codes and invite
  links stop working for everyone who has not entered. An organization with more
  than 64 events has the newest closed at once and the rest within seconds.
  Until then the older ones can still take an entry or a payment.
- Nobody can enter, buy a badge or start a checkout. A payment already under
  way is refunded when it arrives, or its card hold is released. Automatic
  waitlists stop moving. An unpaid waitlist offer still lapses, and that player
  must join the waitlist again.
- On-demand events create and start no sessions, so no held card is charged.
  Check-in deadlines stop. The line still closes after its last start, which
  releases the cards of everyone waiting in it. A session already created keeps
  its holds until its players withdraw or their banks drop them. A session that
  started before the suspension still charges its cards, but the money can't be
  paid out.
- Players who entered still see the event, marked **Suspended** without the
  organizer's name. They can withdraw. The event's normal refund deadline
  applies.
- Payouts stop. A payout that comes due shows as blocked.

Suspension does not cancel events or refund every player. Play stops in a
running event. Staff cannot open it, players cannot report results or submit
decklists, and pairing alerts and reminders stop. To refund everyone, reinstate the
organization and have an Owner cancel its events.

`organizationReviews:reinstate` takes `organizationId` and `reviewer` and
lifts all of this. Players who had yet to check in get their full time again, and an
on-demand event within its hours goes back to creating sessions. An Owner or Admin must retry any blocked payout and resend
any invitation email that was still waiting to go out. Alerts and reminders
missed during the suspension are not sent later. Both decisions are kept in the
`organizationReviews` table. Suspending again replaces the reason.

## Notification

Set `ORGANIZATION_REVIEW_EMAIL` on the Convex deployment to receive an email
for each new organization and rename. It uses `RESEND_API_KEY` and
`INVITATION_MAIL_FROM` from [invitation email](invitation-email.md#deployment-settings)
and does not depend on `INVITATION_MAIL_MODE`. It makes up to five attempts
over about 43 minutes, then logs an error in Convex.
Without the variable no email is sent, so check the queue yourself.

## Development

`pnpm --filter @paper-pairings/backend exec convex run devSeed:approveOrganization '{"organizationId":"…"}'`
approves an organization on a development deployment. The native E2E runner
does this for its own organization.

`reviewStatus` is a required field. Reset a pre-production database that holds
organizations created before this change.
