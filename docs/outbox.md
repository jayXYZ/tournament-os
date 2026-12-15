# Pairing alerts and delivery capture

Player View observes the player's authorized match on every tab. A new
assignment gets one announcement, plus a six-second toast outside Match.
Focus or hover pauses the dismissal timer. No toast is saved. Pairings never produce email. A future push handler
must leave foreground announcements to Player View.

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
[internal](../packages/backend/convex/outbox.ts). The default is no destinations.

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

In a capture event, the deadline consumer records an outstanding-result
fact at the adjusted clock deadline. It checks the live clock, extension,
empty-table flag and score again. It sends no reminder. User preferences,
configurable offsets and physical device delivery belong to F16. F15
handles [explicit invitations](invitation-email.md) through the shared leases and attempt log. Email uses a separate adapter and never falls back from push.

The sweep also runs when there are no routes. It reads bounded indexed
ranges. Diagnostics report overdue page time only and show recent terminal
rows first. An operator cannot extend a pairing's one-minute lifetime.
Expired failures remain available for diagnosis.

The eight worker slots are shared across tournaments. Capture uses the
existing delivery leases for this limit to keep claiming, recovery and
attempt fencing in one transaction without a second queue. A large event
can delay another event's deliveries.

Capture treats both temporary and permanent refusals as definite. An ambiguous response
parks, so no older attempt can have an outstanding receipt when a retry
starts. Before enabling external push, F16 must validate that assumption
against its provider, measure throughput at capacity with the eight-worker
limit and define installation cleanup on account deletion.
