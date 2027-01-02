# Native player connectivity

Use Life Tracker while the phone reconnects. The totals and history stay on
the device, including after sign-out. Check with staff before acting on an
old table assignment. If a submission was interrupted, check the current
result, registration or saved version before trying again. A request might
have reached the server even when the phone lost its response.

## What stays available

| Surface                    | During a connection gap                                                                                                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold start, Home and links | Show connection status instead of an empty roster or a missing event. The tab navigator stays mounted. Convex reconnects automatically. After eight seconds checking a session, offer a retry and instructions to reopen the app if account loading stalls.                                   |
| Open tournament            | A previously verified active player may see a **Last seen** round and table for an upcoming match. Hide the opponent, results, standings, history, shared lists, notification handoffs and tournament clock. A hold or Bye provides no table.                                                 |
| Report and drop            | Keep counts in memory for the same seat, pairing and match structure. Require a fresh match before reporting or dropping. Discard open confirmations. The live result confirms the score. Native omits the web success toast.                                                                 |
| Deck                       | An already open draft can use locally available card previews and the last known editing window. Hide saved versions, exceptions, deadline claims and submission controls. A known closed window stays closed. On return check the current revision, deadline and legality before submitting. |
| Join and payment           | Wait for current access, registration and order data. No offline registration, withdrawal, Claim or payment handoff. Checkout remains on the web.                                                                                                                                             |
| Settings                   | Hide account details, device records and notification controls. Keep mounted notification drafts for the same account or event registration. Device permissions remain in system settings.                                                                                                    |

On launch, a boot screen covers the app until the session is verified or
refused, for at most eight seconds. After three seconds it offers Life
Tracker. A link straight to Life Tracker skips it. It never returns while
the app is running, so later gaps show the connection status above. On the
signed-out home screen its logo moves into place beside the name. Anywhere
else, or with reduced motion on, it fades out.

A cold link keeps its tournament code until the app verifies a session.
A system prompt that briefly makes iOS inactive leaves the current view
alone. On return from the background, an open iOS Clerk profile can continue
verification while the same connected session refreshes. A disconnect or
account change closes it. Android details close when live access ends.
The sign-in sheet belongs to the live signed-out screen. If a disconnect
closes it during sign-in, reopen **Sign in** after reconnecting to continue
any pending Clerk steps.

Opening Life Tracker or Settings stops the hidden round clock and the
**Standings**, **History** and **Deck** subscriptions. Coming back reads them
again from the top and turns off **Find my row**. Leaving **Deck** for another
event tab ends its subscriptions too. An open draft keeps the **Deck** panel
and the last saved version it needs offline.

The previous-deck picker closes on disconnect. A copy already made into
the open editor follows the local draft rules above. A registration-only
event stays on the roster screen. Hide seat status, ticket numbers, payment
offers and saved answers until access is live again. Reopen registration
details or start cancellation again to review the current record.
[Convention schedule warnings](convention-schedules.md) and parent links
stay hidden until the current viewer has live access again.

Unsubmitted registration answers can survive a gap in the mounted form
for the same session, event, invite, field configuration and admission
revision. The fields are hidden during the gap. Discard them on loss of
access, a new admission or a switch to Claim. A Claim sends only the seat
request with the applicable invite and revision. It never submits form
answers or falls back to ordinary registration. Personal invitations still
require the web flow.

Only the existing active subscriptions and mounted editors supply private
data. There is no private disk snapshot or new queue. Leaving an editor,
losing registration or changing accounts or sessions can discard work.
A sign-out or session mismatch clears access to the prior viewer's reads.
A server-side revocation made while disconnected cannot be observed until
communication resumes. The device-local life ledger and public card preview
cache follow their existing retention rules.

## How the app resumes

The Convex client can retain subscription results through a
disconnect. Its socket becomes connected and increments its connection count
before server updates arrive. The app requests a new `users.viewerSubject`
observation on that same socket at startup, on reconnect, on return to the
foreground while signed in and when rechecking the session. It waits for
the authenticated subject to match Clerk, or for an anonymous answer when
signed out. The counter changes the subscription key and grants no access.

A return from the background is the one check that doesn't close the screen
first. If this session was live on the same socket before the app left, and
that socket is still connected, the app stays live for up to three seconds
while the observation is pending. Mounted screens and their subscriptions
carry on. A different viewer, an error, a disconnect, a new socket, a lost
token or a session change ends live access at once, as before. So does the
three-second limit, because a socket can die in the background without the app
noticing. Returning again doesn't extend the limit, and only a matching answer
restores live access. During the check the app treats pairing changes as a
silent baseline, suppresses foreground notification banners, hides the payment
screen and disables both checkout and the button that pays on the web. Reports
and drops keep their own authenticated preflight, and a deck submission is
checked by the server as it saves.

During any other check, once Clerk and Convex agree on a signed-in session,
Home subscribes to its tournament list and draws it only after the answer.
Each query still enforces its own permissions.
Ship the query with the backend before using this native build. Recheck
socket ordering, query retention and token refresh on Convex upgrades.

A token refresh can fail during a longer outage. As long as Clerk still
reports the same signed-in user and session, the app can retain the last
mounted event and drafts while authenticated queries are skipped. If token
refresh fails before the socket detects an outage, the app checks the
subject on that socket. Convex can clear authentication itself on token
failure, so an anonymous reply can mean the socket survived the outage.
The app keeps the form while the probe is pending. An anonymous reply
allows one eight-second authentication attempt on the original socket.
If the original socket drops, the first replacement needing authentication
gets one final eight-second attempt. Further socket changes and a token
without a matching viewer cannot extend that deadline, even offline.
A different viewer, session change, failed probe or recovery timeout
discards the retained state. Live controls still require a fresh matching
identity and current event access. A resolved denial takes effect immediately.

The Player View rules in [CONTEXT.md](../CONTEXT.md) still apply. A fresh
match observation establishes the pairing alert baseline silently.
`useMatchDuringReconnect` can retain an old score form while that
observation is pending. Only the raw observation enables reporting,
opponent access, dropping or the clock. A new assignment during normal
connected play can still announce once.

Report and drop use the existing authenticated HTTP preflight and server
transaction. Deck submission goes straight to that transaction, which checks
the seat, the saved revision and the deadline together. Registration,
withdrawal, Claim, sharing or withdrawing consent, deleting answers and
notification preference changes also use bounded HTTP on native. They check
that the Clerk token belongs to the viewer who opened the form, without a
separate request, and wait for a new socket read after acceptance. The server
verifies that token when it runs the change. Checkout still asks the server
first. A lost response, a timeout or a change of connection during preflight
never schedules an app replay. Android's HTTP transport can independently
retry a POST. Rebuild Android
with the target Convex origin to apply the mutation guard. See the
[loopback socket checks and build requirements](native-socket-audit.md)
and the [Convex 1.52 results](convex-pilot-checks.md#player-reconnect).
The existing push installation binding, refresh and detachment lifecycle
still uses Convex realtime mutations and may finish after reconnection.
A refresh runs at launch, on return from the background and when the device
token changes. It sends nothing if the account, permission, environment and
device token match what the server accepted within the last hour.
External checkout and OS permission prompts have their own lifetimes.
During an access check, the app suppresses foreground notification banners.
Automatic sign-in can claim a guest entry. If transport interrupted setup,
a new verified socket and a current guest lookup permit a fresh setup
attempt. If a Guest entry appears during setup, the app checks whether
it still needs claiming once setup succeeds. A new Guest cannot bypass
the wait for a fresh connection after a transport failure. A server refusal
requires the player to tap **Retry account setup**. Recovery never resends
an explicit Claim, registration, consent or competitive action. As on web, automatic
setup observes a change from no Guest to a Guest. If consecutive enrollments
leave that signal continuously true, use the explicit Claim flow.

These signals describe the app's connection to Convex. A radio outage can
precede socket failure detection. The app cannot guarantee immediate
revocation, payment completion or delivery of a request already in flight.

## Local verification on 2026-12-18

Implementation `d8e058a749cff14e268b462f01f200dbd3ceebe0` was tested on
pilot base `67c47fb3025d67c3c857b62e0b312193c93a6046`.
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type and
lint checks and all 2,342 tests (174 shared, 1,081 backend, 505 core,
109 native and 473 web).

The native tests use DOM-backed controls, simulated Clerk and Convex observations and local
fixtures. They cover cold startup, the retry deadline, foreground return,
sign-out and account swaps, a stale table, loss of access, report locks,
draft recovery, notification edits and payment handoff visibility. Core
tests use stubbed HTTP responses and a simulated subscription refresh.
The isolated Convex test checks anonymous and distinct signed-in observations
without creating user profiles.

The fixtures do not exercise real socket timing, device suspension, native
screen readers, payment processing or push delivery. No simulator, hosted
backend, credentials or deployment were used for these checks.

### Combined registration and reconnect checks on 2026-12-18

Tested merge `fe855980317588b7edc36d5e0aeebba56630aa35` combines native
`f424bbe958eb65750c765bf76361350b0bb4e827` with the pinned registration-only
revision `f3cad74abe3f7f4d26e4fa4200cd0c0d47289a07`. Pilot base
`67c47fb3025d67c3c857b62e0b312193c93a6046` was already present.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependencies, formatting, types,
lint and all 2,492 tests (174 shared, 1,169 backend, 510 core, 125 native
and 514 web). Focused runs also passed the 125 native tests, 374 core
join-action and player-write tests and 158 backend tests for registration,
invitations, waitlists, guest enrollment, decklists and viewer identity.

Synthetic fixtures exercised an offline viewer switch, a mismatched subject
on resume, a changed admission revision, a revoked Claim, private answer
replacement and loss of access, cancellation review, previous-deck selection
and local Life Tracker use. HTTP tests blocked a sharing decision while
offline and rejected the prior viewer’s decision on reconnect. The local
fixture limits above apply to this revision too. These checks do not establish
deployment or real-device behavior.

### Local admission integration on 2026-12-18

Tested `132e390e969a95422fd183ed35d72a33caa926b0` after merging pilot
`a91630252095aa15a821d63a2573a8747204749d` and then registration-only
`1f05a3726ec4272eb861aaa60a44b8e034371ed0`. The focused native, core
and backend runs passed 110, 405 and 144 tests respectively.
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,537 tests.

The released standings fixture now distinguishes an empty placement list
from an outage, a pending refresh and a hold. Captured HTTP bodies showed
that the invite and admission revision reached registration and private
answers stayed out of Claim, consent and identity checks. A viewer change
after simulated consent acceptance prevented confirmation on the new
account. It cannot undo an accepted decision. Fee observation and eligibility
logic matched the pinned revision. The same local fixture limits apply.

### Pilot base through #132 on 2026-12-18

After merging pilot `e835dbf7658cd7007c7a404a19b2c860235c4fd0` into the
local admission integration, `VITEST_MAX_WORKERS=2 pnpm check` passed on
`4eaa40ab30f9cdad401bb493192d8d5782f57d56` with 2,540 tests. The merge
kept automatic and reviewed standings coverage for successive rewinds.
The registration-only dependency is in this tested branch and was still
outside that pilot base. The same local fixture limits apply.

### Session recovery checks on 2026-12-18

`VITEST_MAX_WORKERS=2 pnpm check` passed on
`db8c18e7c3207c6fc1c08e5f99d83d1e7a9b3767` with 2,550 tests and the
original timeouts. Focused runs passed 135 native, 406 core and nine web
account-setup tests. Simulated token loss covered a 90-second gap, a fresh
handshake, skipped seat queries and a failed recovery. DOM fixtures checked
Android account dismissal, the iOS profile across a background return,
device permission failure and cold links. No device or real token expiry
was exercised.

On `968bbb0116b9071b1ed1d4a8b32855b2fe695ea9`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,555 tests with
unchanged timeouts. Focused runs passed 115 native tests, 12 core write
tests and nine web account-setup tests. Synthetic cases covered token loss
before socket disconnect, a denied probe, Settings during revalidation and
Guest enrollment while the previous setup response was pending. The same
local fixture limits apply.

On `c9a6d9caf3c7ed40a36b087e5a72f378494fd7d9`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,558 tests with unchanged
timeouts. The 139 focused native, core and web tests included a Guest
arriving during a failed setup request and the Notifications sign-in sheet
closing offline and reopening manually on return. The regression cases
failed before the fixes. These were local fixtures with a simulated Clerk
view.

On `518cd66211bb2523fc5398ca1577473ea4dd2bac`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,565 tests with unchanged
timeouts. The 123 focused native tests included recovery on a surviving
socket, loss of that socket during recovery, timeout, viewer replacement,
sign-out and a pending Clerk task on a notification link. The fixtures
simulated authentication and socket ordering. They do not measure radio
outages or actual token timing.

On `fc3525f7dec3db063f4640952326902a588fc2d3`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,568 tests with unchanged
timeouts. The 126 focused native tests included four socket replacements
sharing one final handshake, a transient authenticated verdict before the
viewer matched and a deadline expiring offline. These cases used synthetic
auth transitions and a simulated clock.

### Local roster integration through #141 on 2026-12-18

Merge `15e35741074c15015e192f042f746b76072aace3` combines reconnect
`833e95ed6dcd0a80c22751baed14ee2ccfefe30f` and the local standalone
roster pin `42df61ad7b7c65d3e2858442e344ec4cd1109a38`.
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,638 tests
with unchanged timeouts. Separate runs passed 152 native, 516 core and
340 backend tests, including all 11 field-size cases with one worker.
The rehearsal guide, recovery script and field-size suite match the pin.

DOM fixtures checked that resizing text kept the offline deck draft
and left both score controls disabled while a pairing refreshed. Roster
details disappeared offline and returned without reopening cancellation.
A private form kept the original Publisher ID in memory and trimmed it
only for submission. These local checks used synthetic data. They did
not exercise device keyboards, real authentication or a hosted rehearsal.

### Pilot integration through #142 on 2026-12-18

After merging pilot `3bd4c98f654fde0cafa7edeb63ad627522486508`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,651 tests on
`f6f29828c2feac47a2e99c4e65e0d60bc4e0c79e` with unchanged timeouts.
Focused runs passed 154 native, 517 core, 331 backend and nine web
account-setup tests. Four replacement sockets shared the same final
deadline both with and without an earlier attempt on the original socket.

A separate local route check used the app’s connection provider with
simulated identity, socket and access responses. A private closed roster
offered sign-in without disclosing the event, hid the title and entry
while access refreshed, then showed the denial without registering or
withdrawing. The same synthetic fixture limits apply.
