# Pairing alerts and delivery capture

Player View observes the player's authorized match on every tab. A new
assignment gets one announcement, plus a six-second toast outside Match.
Focus or hover pauses the dismissal timer. No toast is saved. Pairings never produce email. The native push handler
leaves foreground announcements to Player View.

## What commits together

[Domain writers](../packages/backend/convex/model/outbox.ts) store
versioned facts with the transition. The document ID identifies the fact,
the stream version orders changes to the same entity, and a correlation ID
groups facts from a single mutation. The [organizer journal](audit-policy.md)
keeps its own audience and vocabulary. Rewind preserves facts about the
removed round. Hard deletion and test reset drain owned rows in batches.

Only live publication starts pairing delivery. The original round's
published seats and the registration's installation version bound the
audience. A new enrollment or Claim cannot inherit an earlier publication.
Each consumer stores its page cursor with the deliveries it creates. The
worker checks the current released Player View before handoff. A different
assignment, finished match, lost access, changed installation or elapsed
minute suppresses the attempt.

## Rehearse without sending

Use synthetic entries in an isolated test event. All functions below are
[internal](../packages/backend/convex/outbox.ts). The default is capture. A synthetic route takes precedence over a real installation for that registration’s pairing.

1. Before release, call `configureCapture` for each chosen registration with
   `enabled` true and `response` set to `accepted`, `temporary`, `permanent`
   or `uncertain`. Set `retryAfterMs` to simulate a provider delay. Changing
   the response preserves the synthetic installation. Disabling and
   re-enabling it rotates its version.
2. Publish and inspect `deliveryAttempts` for the captured table or bye.
   Each handoff uses the delivery ID as its stable key. Simulated acceptance
   stops retries. Use `receipt` with that ID and attempt to simulate
   `confirmed` or `undeliverable`. No outcome proves a real device received it.
3. Use `diagnostics` with the current epoch milliseconds in `now` for a
   bounded sample of queued, leased, sending, failed, suppressed and parked
   work. The sweep runs every 15 seconds. It resumes unfinished pages and
   reclaims abandoned leases. A temporary refusal gets one automatic retry
   after at least ten seconds within the publication minute. An uncertain
   handoff parks until a receipt resolves it.
4. For a definite failure, correct the simulated response and call `retry`
   with the original delivery ID. Provider delays, expiry and eligibility
   still apply. A parked or accepted delivery cannot be retried.

Without a reminder schedule, a capture event still records its adjusted
deadline fact without delivering reminders. To rehearse F16, register a
test installation and opt in without configuring external dispatch.
Captured attempts never contain provider tokens or rendered messages.

F15 handles [explicit invitations](invitation-email.md) through the shared leases
and attempt log. Email uses a separate adapter and never falls back from push.

The sweep also runs when there are no routes. It reads bounded indexed
ranges. Diagnostics report overdue page time only and show recent terminal
rows first. An operator cannot extend a pairing's one-minute lifetime.
Expired failures remain available for diagnosis.

The eight worker slots are shared across tournaments and channels. Workers
claim deliveries in due-time order. An invitation can hold a slot for up to
ten seconds while waiting for Resend. A backlog of slow invitations can
delay a pairing alert past its one-minute expiry. In-app updates continue
independently.

Before enabling Resend and live push together, rehearse a pairing release
with a backlog of invitations and simulated email timeouts. Measure the
oldest pending push and count expired alerts. If alerts expire, reserve
capacity for push before enabling both channels.

## Native push and result reminders

Use [the environment contract](environment.md#native-push-f16) for builds
and server settings. Push starts off. Allow it under Notifications,
enable the phone and save the account defaults. Device permission remains
independent. Choose a preferred phone there. An event override can mute an
account category, and a convention override never flows into tournaments.
Local quiet hours use an IANA zone and suppress alerts without replay.
Keep the backend time zone database dependency up to date.

A held first round gives active entrants a generic start notice. Automatic
first publication combines start and assignment. Only the first clock
start produces a round notice. The Player View subscription owns in-app
announcements. A focused Player View suppresses a matching foreground
banner when its in-app category is on. Other screens and push-only
categories retain the system alert. If the foreground handler cannot
verify account access within two seconds, it hides the notification.
The default preview omits event names and opponents. Detailed previews
may add the released table and a first name. A tap resolves the opaque
reference under the current account and release policy. A child event also
offers a web link if the viewer can open its convention. Rewind removes
the old target, and a finished assignment opens the selected History row.

Staff select an optional offset in tournament Settings. The scheduled
page runs at the base deadline plus the offset. A table extension can
move its own check later. Changes to the clock fact, extension revision
or empty-table revision invalidate earlier work. Reopening and shortening
can make a check due immediately. Due checks and handoff use current
seats, participation, release, outstanding result and adjusted clock.
A score, award, cancellation, rewind or empty table prevents handoff.
A new schedule retains the match’s logical notice and attempt budget.

## Receipts and operations

[Expo tickets and receipts](https://docs.expo.dev/push-notifications/sending-notifications/)
provide no idempotent replay guarantee. A single successful ticket ends
sends. A receipt confirms acceptance by APNs or FCM only. Check after 15
minutes, then up to three more hourly polls for missing receipts. Never
resend because a receipt is missing or negative. DeviceNotRegistered
retires only the exact installation and token version. A permanent ticket
rejection stops automatic sends for that notice. An operator retry after
definite non-acceptance can choose another eligible phone before expiry.
The next notice also uses the current eligible installation. HTTP 429 or an
explicit rate rejection uses the existing bounded retry and Retry-After.
An ambiguous failure, timeout or malformed ticket parks. Keep diagnostics
private. Only definite failures may be manually retried.

The server retains at most 12 installations per account. Disconnect,
sign-out and account switch revoke the private SecureStore binding. An
offline device must reconnect before the server can observe revocation.
On account deletion disable the identity and call internal push.purge with
the user ID to drain devices, settings and event overrides in batches.
The app has no general identity-deletion hook yet. Event reset/deletion
clears its own overrides, deliveries and attempts.

The controlled provider test simulates 2,048 tickets, eight parallel slots
and 100 ms per successful request. It completes in 25.6 seconds of virtual
time (80 tickets/s). This excludes database, scheduler and network overhead.
At 256 batches the entire average slot cycle must fit under roughly 234 ms
to finish in a minute. Measure this end to end with provider credentials
before rollout. Physical iOS and Android permission prompts, revocation,
background arrival, lock-screen privacy, cold-start/sign-in routing,
foreground announcements and real APNs/FCM receipts remain unverified.
