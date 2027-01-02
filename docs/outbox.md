# Pairing alerts and delivery capture

A signed-in player hears about a new assignment while the app is open. On
the website that means [any page outside the organizer workspace](#alerts-on-the-website). On the phone it
means any tab of the event's Player View. Each gets one announcement, plus a
six-second toast outside Match. Focus or hover pauses the dismissal timer. No
toast is saved. Pairings never produce email. The native push handler leaves
foreground announcements to Player View.

## Alerts on the website

[PlayerAlerts](../apps/web/src/components/player-alerts/player-alerts.tsx) is
mounted once at the root for signed-in users. It reads and shows nothing under
`/admin`, so an organizer who is also playing hears about their own matches on
the player pages or their phone. It covers every event the player
is active in, with the four in-app categories: tournament start, pairings,
round clock and missing result. **View match** opens Match in that event's
player controller. An open controller reports whether Match is in view, so
pairings, start and clock alerts are then read to screen readers without a
toast. The missing result reminder still shows.

All events come from one query, `getMyAlerts`. It reads up to 64 confirmed,
active entries whose events haven't ended, earliest start first, and the
player's account settings once. For each event under way it also reads the
player's own seat, round and any settings they changed for that event.
It never reads the opponent, decklists or roster, and a held round says only
that pairings are pending. A hidden tab keeps the same subscription and shows
nothing. First load, reconnecting and returning to the tab set a baseline, so
what arrived in the meantime isn't replayed. A browser can freeze a hidden tab
without closing its socket. An update that was still waiting then arrives after
the return and alerts as new. Only a reconnect asks the server again.
Suspended events alert nobody, as with push. The alert rules are in
[useLiveAlert](../packages/tournament-core/src/pairing-alert.ts), shared with
the phone.

To add an alert:

1. Write a component that subscribes to its own state and returns an
   [AlertToast](../apps/web/src/components/player-alerts/alert-toast.tsx).
2. Pass a `PlayerAlert` while the alert is true, `null` once it isn't, and
   `undefined` while it can't tell, such as during a reconnect.
3. Set `persist` to keep it up until the player closes it or it is withdrawn.
   Set `deadline` to withdraw it at a given time.
4. Render the component in `PlayerAlerts`.

A new category also needs a switch in settings. The app has one `Toaster`, at
the root. Don't add another, because each would show every toast.

## What commits together

[Domain writers](../packages/backend/convex/model/outbox.ts) store
versioned facts with the transition. The document ID identifies the fact,
the stream version orders changes to the same entity, and a correlation ID
groups facts from a single mutation. The [organizer journal](audit-policy.md)
keeps its own audience and vocabulary. Rewind preserves facts about the
removed round. Hard deletion and test reset drain owned rows in batches.

Tournament registrations carry their latest fact version. A cut or rewind
appends one participation fact per changed player and advances the version
in the same registration patch. Other registration facts also update that
counter. Keep these writes together so a field-wide change needs no stream
lookup per player. **Reset existing pre-production databases** before
installing this change. Older registrations can have a fact history without
a stored version. Treating that missing counter as a new stream would reuse
version numbers.

Only live publication starts pairing delivery. The original round's
published seats and the registration's installation version bound the
audience. A new enrollment or Claim cannot inherit an earlier publication.
Each consumer stores its page cursor with the deliveries it creates. The
worker checks the current released Player View before handoff. A different
assignment, finished match, lost access, changed installation or elapsed
minute suppresses the attempt.

## Rehearse without sending

The [local rehearsal](rehearsals.md#milestone-3-rehearsal) runs these steps
on a disposable backend. To run them by hand, use synthetic entries in an
isolated test event. All functions below are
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
   work. While any lease is out, one check per channel runs as the next lease
   ends. It resends work whose worker was lost before the handoff and parks
   work lost after it. A sweep every five minutes resumes unfinished pages. A
   temporary refusal gets one automatic retry after at least ten seconds within
   the publication minute. An uncertain handoff parks until a receipt resolves
   it.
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
ranges, and it is only a backstop for scheduled work that failed outright.
A pairing alert lasts one minute, so don't rely on the sweep to rescue one.
Diagnostics report overdue page time only and show recent terminal rows
first. An operator cannot extend a pairing's one-minute lifetime.
Expired failures remain available for diagnosis.

The queue reserves 64 recipient leases for push and four for email across all
tournaments. Each channel claims due work in order and wakes its own
workers. Up to 16 push recipients share an Expo request. Each keeps
its own eligibility check, retry history and receipt. If the ticket count
differs from the number sent, the whole request is uncertain. If Expo
rejects a batch with HTTP 400 or 413, recipients with an unused retry
and enough time before expiry get another eligibility check and an
individual send. The recovery sweep checks both channels. A slow
invitation cannot take a push lease. Both channels still use the same
deployment and scheduler.

Before enabling Resend and live push together, rehearse simultaneous
pairing releases at 17, 128, 512 and 2,048 eligible devices with an
invitation backlog and simulated mail timeouts. For each publication,
group deliveries by `eventId`. Measure the first `deliveryAttempts.handoffAt`
per delivery relative to `domainEvents.occurredAt`. Report missing handoffs,
expired suppressions and provider receipt outcomes separately. Keep posted
pairings authoritative and reduce the supported field if alerts expire.

## Native push and result reminders

Use [the environment contract](environment.md#native-push-f16) for builds
and server settings. Push starts off. Allow it under Notifications,
enable the phone and save the account defaults. These are in the mobile app.
The website offers in-app alerts only, in account settings and per event
under **More**. Device permission remains independent. Choose a preferred
phone there. An event override can mute an account category, and a convention
override never flows into tournaments.

Without a draft, a held first round gives active entrants a generic
start notice, and automatic first publication combines start and
assignment. A draft event starts when its first draft is seated, which
sends no push, and its first round sends only the pairing. Only the
first clock start produces a round notice. On the phone the Player View
subscription owns in-app announcements. A focused Player View suppresses a
matching foreground banner when its in-app category is on. Other screens and
push-only categories retain the system alert. If the foreground handler
cannot verify account access within two seconds, it hides the
notification. The default preview omits event names and opponents.
Detailed previews may add the released table and a first name. A tap
resolves the opaque reference under the current account and release
policy. A child event also offers a web link if the viewer can open its
convention. Rewind removes the old target, and a finished assignment
opens the selected History row.

### A seat to check in to

An [on-demand event](plans/on-demand-line.md) gives its players seats with a
deadline to check in. Each deadline records one `check_in_started` fact naming
those players, and its job sends each of them one `check_in` push. That covers a
new seat, a check-in staff undid, check-in being turned on, and the end of a
suspension. The delivery has no round and expires at the deadline. Before handoff
the worker checks that the player still holds the seat, has that same deadline
and hasn't checked in.

It follows the **Tournament start** push switch. The app shows the banner even
while it is open. A tap opens the session, or the line once the seat is gone. The
message names neither the event nor its players.

### Result reminders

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

The controlled provider test simulates 250 ms per successful request with
64 push leases. A full field of 2,048 takes eight seconds of virtual time
and two full fields take 16 seconds. The separate queue test holds all
email leases while a pairing is dispatched. Neither measures production
scheduler, database or network latency. The [29 December capture](outbox-capture-2026-12-29.md)
records measured handoffs on merged main and the command to repeat them
on loopback. Earlier runs are the [pilot rerun through #152](delivery-status.md#timed-capture-through-152)
and the [17 December baseline](delivery-status.md#timed-outbox-capture).
Measure end to end before rollout.
Physical iOS and Android permission prompts, revocation,
background arrival, lock-screen privacy, cold-start/sign-in routing,
foreground announcements and real APNs/FCM receipts remain unverified.
