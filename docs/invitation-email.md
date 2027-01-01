# Invitation email

Only an explicit staff or personal invitation or resend creates one email
delivery. No subscription, automatic status messages, push fallback or
mail to enrollment contacts. Sending to a player leaves admission to the
normal web registration, approval and checkout paths. Changing a pending
staff role retires its old email. Choose Resend to send the new role.
The organization needs an [approved name](organization-review.md) before it
can send either kind, including when email is off.
Staff join at sign-in with the matching address and current role. Opening
the email never activates a membership.

## Named lists and acceptance

In tournament settings, choose **Invite only** and **Automatic waitlist**
independently before the first entry, including organizer enrollment.
After the first entry, even a cancellation leaves the settings locked.
Copies inherit these two settings. Lists, entries and queue positions stay
with the original event. With both off, full tournaments refuse new entries
and organizers promote waitlisted players manually.

Once the event is published and until it starts, go to **Registrations → Invite by email**. Enter an
address, optional player name and a list name such as “Finalists”. Choose
**Save to list without sending** to prepare a draft, then **Send invitation**
on a specific row. You can also send immediately. Sending needs registration to be open.
Until then you can prepare lists and revoke links. Filter by the exact
case-sensitive list name or clear the filter to see all rows. Removing an unsent draft deletes the row.
Revoke a sent link to replace it. An address can appear only once per event.
Keep these organizer-only names and addresses out of exports and logs.

Only explicit sends and resends use the existing mail channel. Do not
enable Invite only for a self-service event unless invitation delivery is
available. Players open the email on the web, sign in with the matching
verified address and choose **Accept invitation** with the displayed entry
action. The acceptance time is recorded when the submission commits,
including an application, waitlist ticket or checkout order. Check the
roster for the current admission and payment state. An email receipt or
link preview alone takes no seat. Neither accepting nor receiving an
invitation waives a fee. Resending rotates the link and preserves acceptance.
A fresh issue after revocation or expiry replaces the previous invitation
and its displayed acceptance. Revocation leaves existing entries and orders
intact. After cancellation, opening a current personal link keeps the
acceptance action available even when invitations are optional. Re-entry
into an invite-only event needs a live personal link. If a submission
reports a changed registration, review the current entry before trying
again. This applies even when invitations are optional. An old submission
cannot reopen a cancelled invitation entry or restore its erased answers.

A [qualifier](registration-fields.md) requires a complete submission before
the invitation can be accepted. Claim links an existing seat without a new
filing, invitation acceptance or fee. A player who deletes their answers
while waiting keeps their place. Promotion checks that the filing was
completed without reading the answers. A cancelled ticket or expired
payment offer ends that filing. A new attempt collects fresh answers.

## Automatic waitlist

- Each direct submission competes in database transaction order. At the
  last free seat, one confirms and the next waits. Outstanding unpaid offers
  count when deciding whether to issue another offer. Queued players take
  priority over new self-registration while a vacancy is being processed.
  List name, send time and original registration date give no preference.
- In Approval Mode all new applications need review, even at capacity.
  **Move to waitlist** at capacity approves the application for automatic
  promotion. Tickets follow that decision order. Use **Reject** to bar an
  entrant. Manual promotion cannot jump the automatic queue.
- Review **Waitlisted** in Registrations for ticket order. Players see their
  own ticket on web and native. Withdrawing loses priority. Re-entry uses
  a fresh ticket if still full. Refresh stale actions before retrying.
- A cancellation, removal, larger capacity or closed payment offer triggers
  a fresh check. The next eligible player confirms or receives a payable
  order. A missing account or newly failed badge gate cancels the ticket.
  Organizers can still enroll guests and import CSVs directly while there
  are seats and either no waiting tickets or registration is closed. An unpaid offer does not reserve a seat
  against an organizer enrollment.
- Tell players to check the event page. **No automatic email follows.**
  Pay on the web within 24 hours of an offer and before play starts, or by
  the last start of an on-demand event.
  Unpaid checkout expiry or failure ends the offer early. The next ticket
  advances. Only a successful payment that still qualifies can take a seat.
  Late or excess payments follow the existing [refund rules](payments.md).
- Closing registration pauses the queue. Tickets keep their order, nobody is
  promoted and unopened links stop working until registration reopens. An
  offer already made can still be paid until it expires.
- Starting play or cancelling the tournament retires the queue. Returning to
  Upcoming cannot restore tickets, offers or links from before the start.
  Registration stays closed until you open it. Reissue invitations as needed.
- For a [registration-only event](registration-only.md), promotion is free.
  Resolve all applications and tickets before closing. Cancelling the
  event retires the queue.

## Deployment settings

Keep all settings on the [Convex deployment](environment.md). Leave external
delivery off until the Clerk and receipt checks below pass.

| Setting                 | Purpose                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `INVITATION_MAIL_MODE`  | Unset or unknown disables sending. `capture` renders locally without network I/O. `resend` enables the Resend adapter. |
| `WEB_APP_ORIGIN`        | Canonical HTTPS origin without a path. Required in capture and provider modes.                                         |
| `INVITATION_MAIL_FROM`  | Single sender on a verified domain for provider mode.                                                                  |
| `RESEND_API_KEY`        | Sending key restricted to that domain.                                                                                 |
| `RESEND_WEBHOOK_SECRET` | Signing secret for the provider receipt endpoint. Required for provider sends.                                         |

Configure a [signed webhook](https://resend.com/docs/webhooks/verify-webhooks-requests)
at `https://<deployment>.convex.site/invitations/receipts` for `email.delivered`,
`email.bounced`, `email.failed`, `email.suppressed` and `email.complained`.
Disable open and click tracking to avoid sharing private links with tracking
redirects. The [sender](https://resend.com/docs/api-reference/emails/send-email)
tags the delivery and attempt. The handler verifies the original body and
matches the tags and provider ID. [Permanent bounces](https://resend.com/docs/webhooks/emails/bounced),
complaints and provider suppressions block subsequent mail to the normalized
address across invitations. Keep provider payloads, links and addresses out
of logs and rehearsal evidence.

Recorded suppression survives account and event deletion. Use capture for
resettable test events. Deleting or resetting a test event removes its
delivery records, so a later bounce cannot be matched for local suppression.
Published non-test events retain their delivery records on cancellation.

There is no automatic suppression reset. Before lifting a suppression,
confirm consent and resolve the cause with the recipient and provider. Only then should a deployment operator
clear the provider suppression and the exact normalized address from
`invitationSuppressions` in the Convex dashboard.

## Rehearsal

Run the [standalone roster rehearsal](pilot-roster-rehearsal.md) locally
to check acceptance, waitlist promotion, private answers and CSV downloads.

1. Use synthetic addresses and `capture`. The organizer sees **Test capture only**.
   The [fixture tests](../packages/backend/convex/invitations.convex.spec.ts)
   inspect both formats at handoff and simulate provider responses and signed
   receipts. Capture stores no rendered body. With mail off, personal sends
   are unavailable and manual staff invitations show **Email not enabled**.
   Changing modes never turns a capture into external mail.
2. Verify the [Clerk adapter](../packages/tournament-core/src/convex-clerk-auth.ts)
   in release builds on web and native. Check both the session token with
   `aud` set to `convex` and the `convex` JWT template. Confirm the current
   primary email and a boolean `email_verified` reach Convex. Test verified,
   false, missing and changed addresses. Personal access and staff invitations
   issued or resent with mail enabled require `identity.emailVerified === true`,
   even after mail is disabled. Manual staff invitations made with mail off
   and Guest Claim retain the existing missing-flag policy. Explicit false
   never qualifies. No deployed token path was verified during implementation.
3. In an isolated provider rehearsal use test destinations only. Verify the
   sender, plain text, HTML, signed receipts, bounce suppression and that
   private subjects stay generic. Check the link fragment survives mail
   clients. Web moves it into same-tab session storage before monitoring
   starts. Follow sign-in, sign-up and account switching back to
   `/invitation`. Check narrow screens, keyboard and screen reader behavior.
4. Verify a resend rotates only the personal link. Try a full event, rejection,
   Guest Claim, badge gate and simulated paid approval. Start play,
   rewind and reopen registration. The old link must stay unavailable. Revocation leaves existing
   entries and payment orders intact.
5. Change the badge requirement and fill a seat from another session while the
   preview is open. Check the refreshed registration controls, then verify
   the player sees an existing entry and success feedback after submitting.

## Delivery behavior

The [outbox](outbox.md) stores invitation facts, leases and attempts.
Delivery uses the live invitation at handoff. An in-flight message cannot
be recalled. Later attempts recheck state and destination. Staff mail has
a 24-hour delivery window independent of pending membership. Personal links
last seven days at most. A scheduled mutation expires live subscriptions,
and private reads, writes and handoffs check the server clock independently.
A verified recipient with an entry can return through regular event access
after invitation closure. Replacing a link retires its old reference.

Provider acceptance is distinct from inbox delivery. Each provider request
uses the delivery and attempt IDs as its idempotency key. Definite rate limits
retry after one, five and thirty minutes or the provider delay if longer.
An ambiguous handoff parks for reconciliation. A separate explicit resend
creates a fresh delivery. No existing rows need migration or a reset.
