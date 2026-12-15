# F15 · Transactional email and personal invitation links

**Draft for review · Milestone 3 · Organizer web, sign-in and email**

An organizer chooses **Invite by email** to send a player a private
tournament link. That action sends one invitation. Registering, playing
six rounds and submitting results should not subscribe the player to a
stream of email.

## When to send email

**First version.** Send staff and personal tournament invitations when
an organizer explicitly chooses to send or resend one. A registration
change on its own sends no email. Pairings, round timer changes, scores
and result reminders never generate email, even if push is unavailable.
Use [F13's live alerts](F13-outbox.md) for pairings and its outbox for
invitation delivery. An email outage never blocks registration or play.

**Open decisions.** Leave automatic email off pending a decision on
each use case.

| Candidate                            | When it might help                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Registration confirmation            | A player wants a receipt for a confirmed seat. An application or pending payment does not qualify.                         |
| Waitlist promotion                   | A spot opens and the player needs to act. Explain whether they have a seat or still need to pay. Revisit with F19.         |
| Event cancellation or refund outcome | A player needs to change travel plans or know whether money was returned. Evaluate separately from routine status updates. |

If promotion also confirms the seat, send at most one message. For any
future refund email, use the [settled outcome](../../refund-recovery.md).
A queued refund alone cannot establish success.

## Invitation content

Send to one recipient with plain text and accessible HTML. Name the
organization and role for a staff invitation. Include **View tournament**
and explain approval or payment requirements for a player invitation.
Use a generic subject for private events. Omit other recipients, staff
notes, results and payment details.

## Invite staff

Extend [Invitations](../../../packages/backend/convex/organizations.ts).
Only Owner and Admin can invite Admin or Staff. Keep **Invitation pending**
separate from **Email queued**, **Accepted by mail provider** and **Email
failed**. Provide an explicit, rate-limited **Resend** for a pending
invitation. Editing a role never sends another email automatically.
Retire unsent copies with the old role. Revocation, acceptance or organization
archive stops further sends.

Keep [activation at sign-in](../../../packages/backend/convex/model/users.ts)
with the matching address and current role. Opening an email grants no
membership. An active member's role cannot change through this path.

## Invite one player

1. During registration, Owner, Admin or Staff chooses **Invite by email**
   in Registrations. Explain that **Enroll player** immediately seats a
   fee-exempt Guest. Sending a personal invitation creates no participant,
   application, seat, fee exemption or payment obligation.
2. Store one live invitation per tournament and normalized address. Show
   its delivery status, expiry, resend and revoke actions to authorized
   staff. **Proposed expiry** is seven days or registration closure,
   whichever comes first. Reissuing replaces the link. A round-one rewind
   never revives it.
3. Send a dedicated web link with an opaque invitation reference. Keep it
   separate from the [shared Invite Link](../../../packages/backend/convex/model/invites.ts)
   and QR code. Require sign-in before resolving private details. Restore
   the intended destination after sign-in. Check the current verified
   address, invitation version, tournament and expiry on every use.
   Opening the link never registers anyone, even when a mail client
   previews it automatically.
   Wrong accounts can switch accounts without learning the invited address.
   Forwarded, expired, revoked and unknown links grant nothing.
4. A valid link supplies only the event access needed for the usual
   **Register**, **Request to register** or checkout flow. Recheck at
   submission. Preserve rejection, capacity, badge requirements, approval,
   [Guest Claim](../../adr/0002-participant-identity-and-guest-claim.md)
   and existing payment rules. Show an existing entry without duplicating
   it. Revocation leaves existing entries intact. Defer named lists,
   invitation acceptance tracking and ordered promotion to F19.

## Delivery safeguards

For account notices resolve the current verified destination server-side.
Suppress missing, ambiguous or reassigned addresses. **Proposed scope**
excludes unsolicited mail to unclaimed enrollment contacts. Explicit
invitations go to the entered address without revealing account existence.
Verify the [identity-provider contract](../../../TODO.md#3-player-identity-and-admission)
before enabling delivery. Current sign-in ignores explicit false but accepts
a missing verification flag. Require positive verification for personal
access and verify staff activation on the release build.

Use the configured [web origin](../../environment.md) for links and keep
provider credentials server-side. Document sender, test mode and delivery
receipt configuration. Rate-limit send and resend using the existing
[limiter](../../rate-limiting.md). Keep addresses and links out of logs,
analytics and audit. Suppress permanent bounces. Show safe delivery failures
only to the appropriate managers. No bulk campaigns or live-money rollout.

## Acceptance tests

- [ ] Capture each template. Test changed role, duplicate send, explicit
      resend, revoke, archive, wrong account and unverified or absent email.
- [ ] Open a private link signed out, switch accounts, register, then
      replay. Rotate the shared link independently. Check a full event,
      rejection, required badge, existing guest seat and paid approval.
- [ ] Register, join a waitlist, confirm a seat and play several rounds.
      Verify no automatic email is queued. Disable push and repeat.
- [ ] Revoke an invitation or cancel the event before retry. Verify the
      stale link is never sent. Use test destinations only.
