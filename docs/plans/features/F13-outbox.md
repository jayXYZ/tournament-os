# F13 · Pairing alerts and reliable delivery

**Draft for review · Milestone 3 · Convex and Player View**

A player is checking the standings on their phone when staff publish
round four. A toast appears.

> **Round 4 · Table 7** · View match

Tapping **View match** opens the pairing. If the player keeps reading,
the toast fades and the table number stays available on **Match**.
Once they know where to go, there's nothing to file, mark as read or
look up later. **Pairings never generate email.**

## What the player sees

1. **Generate pairings.** Staff can review and print the pairings.
   While they are held, players see **Waiting for pairings**.
2. **Publish pairings.** Players can find their tables. This triggers
   the pairing alert, whether staff publish manually or automatically.
3. **Start the round.** Once players are seated, staff start the clock.
   The countdown appears without repeating the pairing alert. A pause,
   resume or restart belongs to the same round.

For example, staff publish at 2:55 PM and start the round at 3:00 PM.
Players get their table at 2:55 PM. A 50-minute clock reaches zero at 3:50 PM.
If staff run an untimed round, players still get their pairings and can
report results normally.

## Toast behavior

- When the player's assignment becomes visible, show one brief toast
  over the current tab. For a bye, say **Round 4 · You have a bye**.
  If the player is already looking at their match, update it in place.
  Announce the change once without moving focus or interrupting a draft.
- Opening the app or reconnecting shows the current match directly.
  Never replay earlier alerts. Dismiss the toast when the player opens
  the pairing, the match finishes, access changes or the round is rewound.
- Keep outstanding actions such as **Report result** on the match itself.
  Clear the action as soon as either player or staff enters the result.
  A timer or score change can update the screen silently.

Use the live match data already available in the
[web controller](../../../apps/web/src/components/player-controller/player-controller.tsx)
and [native tournament screen](../../../apps/native/src/app/tournaments/%5Bcode%5D.tsx).
Show the toast at the screen level so it reaches someone on Standings.
Use the match ID to avoid repeating it on a tab switch or refresh.
No inbox, unread count or saved dismissal history. Leave a notification
icon out of the first version unless testing shows players miss the toast.

## What the server keeps

Suppose the player has opted into [native push](F16-push.md) and put
their phone away. A delivery attempt fails. Before the retry, staff
rewind round four and pair it again. The player now belongs at table 12.
The server needs to know which delivery failed so it can discard the
table 7 alert and send the new assignment once.

The outbox stores work for external delivery. The in-app toast needs no
delivery record or retry. A foreground push for the same assignment
must not cause a second alert. [F15](F15-email.md) defines the separate
cases where email is appropriate. Never fall back to email when push
fails or the player misses a toast.

### Record the transition once

In the mutation that changes the domain state, append a typed event and
schedule its processing. A refusal, rollback or unchanged retry emits
nothing. Keep the [organizer journal](../../audit-policy.md) and its role
filters intact. Never poll it for work. A single journal line may cover
several facts and a provider callback may have no journal entry at all.

Recording a change does not automatically notify anyone. For example,
a result cancels pending reminders for both players.

| Producer                                                                                                                              | Facts to record                                                                                                        | Delivery rule                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Roster](../../../packages/backend/convex/model/roster.ts), late entry, badges and checkout                                           | Application, decision, payment requested, confirmation, withdrawal, removal and participation changes                  | Target the affected entry. Distinguish approval awaiting payment from a seat. |
| [Progression](../../../packages/backend/convex/model/progression.ts) and [pairing](../../../packages/backend/convex/model/pairing.ts) | Tournament start, pairing generation and publication, round completion, rewind, tournament completion and cancellation | Only publication triggers the pairing alert.                                  |
| [Timer](../../../packages/backend/convex/model/timer.ts) and [table state](../../../packages/backend/convex/model/tournaments.ts)     | Round start (clock begins ticking), timer changes, extensions, empty or reopened table and reminder due                | Schedule reminders from the clock and adjust them when it changes.            |
| [Results](../../../packages/backend/convex/model/matchResults.ts)                                                                     | Initial and replacement results, including awards, automatic outcomes and concessions                                  | Use the committed revision. Retire outstanding prompts for both seats.        |
| [F15](F15-email.md)                                                                                                                   | Invitation issue, resend, replacement or revocation                                                                    | Send only on explicit request. Suppress superseded or revoked invitations.    |

Store an immutable event ID, kind and schema version, occurrence time,
owning entity, relevant IDs, transition version and a correlation ID for
one operation. Use the real round ID and result revision. A round number,
table, timestamp or registration status can recur. Give repeated transitions
without revisions a monotonic version. Keep contact details, tokens, card
text, private notes and rendered messages out of events.

The existing [organizer journal](../../../apps/web/src/components/organizer-workspace/tournament-manager/audit-event-text.ts)
labels `round_started` as “Paired round …” because the code records it
when generating pairings. Use the first [timer start](../../../packages/backend/convex/model/timer.ts)
for the start of a timed round. If completing a round publishes held
pairings, skip the live assignment alert.

### Deliver independently

1. Track each consumer's progress separately. Page through indexed targets
   in bounded batches, committing the next cursor with the delivery rows.
   Resume after interruption. Preserve the eligible audience at the change
   using versioned membership or immutable seat records. Recheck current
   eligibility before sending. A later entry or Claim cannot inherit a
   backlog. Never copy the roster into an event.
2. Create one logical delivery per notice, recipient and channel. Bind push
   attempts to a specific installation and token version. Enforce uniqueness
   in the mutation. Key each pairing alert by the round ID and registration
   for both manual and automatic publication. A replacement round has a
   new ID. Email and push failures cannot block in-app updates,
   audit, analytics or monitoring.
3. A worker claims due work with an expiring lease and attempt number.
   Re-read ownership, current state, release policy, destination, preference
   and expiry immediately before handoff. Suppress obsolete work with a
   reason. Render from allowed fields only. Make external calls in internal
   actions with bounded concurrency. No network calls in the domain mutation.
4. Record each attempt separately with time, safe outcome, provider reference
   and next retry. Fence late workers by lease version. Reconcile duplicate
   and out-of-order receipts against the same delivery. Provider acceptance
   stops sends. Show delivery confirmation only if the provider supplies it.
   A late failure must never revive a superseded notice.
5. **Proposed retry budget.** For a pairing push, retry a definite
   temporary failure once within the first minute. Skip it if the player
   has already reported or the assignment has changed. For invitations,
   retry after one, five and 30 minutes. Respect provider delays and stop
   at expiry, permanent refusal or exhaustion. Reclaim abandoned leases. If
   acceptance is uncertain, reconcile by stable provider key or retry with
   that same key only under a provider deduplication guarantee. Otherwise
   park for review. Never promise exactly-once arrival on a device.

Recover due retries, expired leases and incomplete fan-out with a bounded
scheduled sweep. Index work by state and due time so recovery never depends
on scanning history. A delayed notice expires when its underlying action
or transition no longer applies, even with retries left.

Expose bounded internal diagnostics for backlog age, retries, suppressions,
parked and failed deliveries. Allow an operator to recheck and retry a
definite failure using the original key and live gates. Keep diagnostics
out of public responses and event journals. Disable dispatch during reset
or deletion, purge owned rows in batches and make late jobs harmless.
Use a capture adapter by default for tests and rehearsals.

## Acceptance tests

- [ ] Publish a held round while the player reads Standings on web and
      native. Verify one accessible toast, the correct destination and
      zero email jobs. Let it fade and find the table again on Match.
- [ ] Publish five minutes before starting the clock. Verify the timer
      counts from round start and the pairing alert fires only at publication.
      Pause, resume and restart the clock. Repeat without a timer.
- [ ] Check automatic release, a bye, a player already viewing Match,
      repeated publication, foreground push, reconnect and tab changes.
      No duplicate, obsolete or hidden pairing appears.
- [ ] Fail the table 7 push, rewind and re-pair at table 12. Run the old
      retry. Only the new assignment can be sent. Repeat with push off
      and verify the in-app experience still works without any email.
- [ ] Report a result while a reminder is queued. Verify both players'
      prompts clear. Switch accounts or revoke access with a toast visible.
- [ ] Force a rollback, interrupt a multi-page delivery, race workers and
      replay receipts. Check recipient sets, retry limits, uncertain sends,
      redaction and cleanup with a controlled clock.
