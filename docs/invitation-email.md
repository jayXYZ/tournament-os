# Invitation email

Only an explicit staff or personal invitation or resend creates one email
delivery. No subscription, automatic status messages, push fallback or
mail to enrollment contacts. Sending to a player leaves admission to the
normal web registration, approval and checkout paths. Changing a pending
staff role retires its old email. Choose Resend to send the new role.
Staff join at sign-in with the matching address and current role. Opening
the email never activates a membership.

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
   Guest Claim, badge gate and simulated paid approval. Stop registration
   and rewind. The old link must stay unavailable. Revocation leaves existing
   entries and payment orders intact.
5. Change badge benefits and fill a seat from another session while the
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
