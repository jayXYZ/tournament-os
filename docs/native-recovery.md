# Native player recovery

These checks use local fixtures, simulated provider responses and DOM-backed
native controls in [the native tests](../apps/native/tests). Run them with
`VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/native test`. See also
[what the app retains while offline](native-reconnect.md).

| Workflow              | Cases checked locally                                                                                                                                                                                               | Test file                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Home and navigation   | Failed list keeps Scan available. Only an exhausted list shows the empty state. Recovered cards have a button role and open by public code. Lost event access clears the tab selection.                             | `life-tracker`, `player`                 |
| Sign-in               | A mismatched identity needs fresh verification. A failed sign-in sheet can close or retry. A failed enrollment check leaves navigation mounted and offers retry again after dismissal and foreground return.        | `player-connection`                      |
| Scanner               | Failed permission checks, requests, preview mounting and Settings handoff. Late grants lose to a newer denial. Manual entry can open Join or return to scanning.                                                    | `scanner`                                |
| Join                  | Pending resolution, missing code, cancelled registration, failed access and a different code. Retrying a lookup never registers the player.                                                                         | `offline-actions`                        |
| Registration privacy  | Lost access, a failed read or a session change closes private answers and deletion prompts. A late sharing refusal cannot update the next session.                                                                  | `offline-actions`, `registration-fields` |
| Payment returns       | After a failed cold lookup, Check event retries event access first. Interrupted returns, failed status checks, missing orders, revoked access and late responses never restart checkout.                            | `payment-return`                         |
| Event and Match       | Private link sign-in, failed access, a changed seat and a replaced notification pairing with read-only history. A failed match read cancels drop confirmation. Pending submissions stay locked through panel retry. | `player`                                 |
| Standings and History | Loading, failed reads, no released round, an empty round and an empty match log. Retry reloads the affected panel.                                                                                                  | `player`                                 |
| Deck                  | Pending, no submission, unavailable seat, draft retention on failed reads, pending saves and shared list revocation. A failed previous list lookup leaves the current deck usable.                                  | `player`                                 |
| Notifications         | Failed, pending and empty device lists leave account edits intact. Lost registration clears event edits.                                                                                                            | `offline-actions`                        |

The [native socket audit](native-socket-audit.md) separately checks real
WebSocket interruptions, delayed replies and lost report responses on an
iOS simulator and Android emulator with synthetic identities.

## Remaining checks

Verify on isolated iOS and Android builds that large text, screen readers,
keyboard movement, safe areas, camera permissions and stack dismissal work
together. Check Continue and Scan instead with the keyboard open on a short
screen, and Retry above Android’s floating tabs. Return from Join and from
Settings to check the camera permission refresh. Exercise Clerk’s native
sign-in and iOS profile sheets, physical network loss and notification links on
those builds. React error boundaries can handle render failures but cannot
recover from a native process crash.
The [sandbox and hardware checkout checks](pilot-device-checks.md#native-tournament-checkout)
remain open. No device, hosted service, payment or push delivery was used
for this record.

## Local verification on 2026-12-18

Implementation `c9d687ec17b332714f888355c161b772107d1074` builds on the pinned
reconnect commit `f424bbe958eb65750c765bf76361350b0bb4e827`. The targeted
native suite passed all 122 tests. `VITEST_MAX_WORKERS=2 pnpm check` passed
dependency, formatting, type and lint checks and all 2,355 tests (174 shared,
1,081 backend, 505 core, 122 native and 473 web).

## Combined preparation on 2026-12-18

The recovery branch started at `db34158a6ac8470b2ec8889684f9082172fdf0ca`.
Fetched dev `67c47fb3025d67c3c857b62e0b312193c93a6046` was already present.
Merge `684c41b54ab4ac7f9d4b243d270ba63bfb9e244e` added the pinned checkout
branch at `f1414b075dd1348446d2ebc2c5eab918b87b32bd`.

At `d0f4ac929803d2159cb6dbb30a58130c98dd316f`, focused runs with two Vitest
workers passed 104 native tests across seven files and 20 core tests in
`player-writes` and `payment-return`. These tests simulated the browser,
account changes, interrupted responses and HTTP requests. They did not
measure performance or enable native checkout in any build or deployment.

On that same implementation, `VITEST_MAX_WORKERS=2 pnpm check` passed the
dependency, formatting, type and lint checks and all 2,619 tests (174 shared,
1,209 backend, 522 core, 166 native and 548 web). Commit `805f63e5` added
only documentation to that implementation.

## Recovery follow-up on 2026-12-18

At `7ac4797c2c7fcc1313a062f640fd8fb0e265fa87`, native type checking and
lint passed. With two Vitest workers, all 167 native tests passed, including
142 in the focused player, connection, scanner, offline actions, payment
return, life tracker and registration fields files. All 20 core tests in
`player-writes` and `payment-return` passed. These checks cover the actions
and state transitions. Keyboard and text layout still need device checks.

## Checkout integration on 2026-12-18

Local merge `b89ddbce1bf0cd44aad29f53b9bf090abe456916` combines recovery
`f05a440d` with checkout `f267905d24323cb9fc76728bba7405a5c2ed700f`.
Focused runs with two Vitest workers passed 165 tests across nine native
files, 20 core payment-return and player-write tests, and 49 backend
checkout and fee tests. The new payment-return case simulates a failed
order read during checkout. After the offer expires, checking status
shows the expiry and a late response cannot open a browser or repeat the
request. These results use synthetic data and simulated provider responses.

At `981d7a4bcced23e72e2a30f58acf363c2b4e6e20`, the full check passed
2,647 tests. The same 234 focused tests passed again on that revision.

## Local integration through #141 on 2026-12-18

Merge `7b8cd05c5dfd9010b47aa9929ff99bcc2de1bbba` preserves recovery
`981d7a4b` and checkout candidate `aed50404c4ef1245b67539831356611e34cc6df0`.
The diff against that candidate covers 28 files in the native app and this
guide. Native checkout remains disabled by default.

With two Vitest workers, 204 focused tests across ten native files passed.
They cover the scanner and score layouts, drafts across skipped reads,
released standings with no placements, and checkout after an admission
revision changes. Account setup tests distinguish a transport failure
followed by a verified replacement socket from a server refusal requiring
manual retry. The full `VITEST_MAX_WORKERS=2 pnpm check` passed dependency,
format, type and lint checks and 2,774 tests (174 shared, 1,274 backend,
528 core, 215 native and 583 web). Timeouts were unchanged.

These are synthetic local checks. The obsolete-pairing test starts at the
event screen. The complete notification route and the device checks above
remain open, including scanner keyboard movement, banner height and account
sheet dismissal. No build or deployment was changed.

## Local integration through #142 on 2026-12-18

Merge `02bcdc1052eef6966692d77e17a855d912d7d4de` preserves recovery
`83c3838a` and checkout `aa617f50cb067627f66b33336d54c0a30d3c8e68`.
With two Vitest workers, 205 tests across ten focused native files and
393 core tests in `join-action`, `payment-return` and `player-writes` passed.

The private roster fixture checks the generic sign-in prompt, the closed
registration after sign-in, a hidden title and details during a connection
check, and loss of access without a registration or withdrawal request.
Back to tournaments stays available during recovery. The public closed
roster offers sign-in to check an existing registration. Native checkout
remains opt-in. These fixtures do not exercise a device or live provider.

## Local integration through #145 on 2026-12-18

Merge `3b1ce4c138b69bbb093c4d2f88957b87331fd213` preserves recovery
`94b562e9` and checkout `aa07be503079928ce29f536e8cb9bf15011ee136`.
With two Vitest workers, 226 focused native tests, 393 core tests in
`join-action`, `payment-return` and `player-writes`, and 43 backend
checkout tests passed.

Synthetic cold returns cover a failed event lookup followed by either a
visible standalone roster or a hidden event. Both avoid order reads and
checkout. A separate test withdraws event access while the payment retry
is visible and checks that the retry disappears without another order read.
The route tests simulate redirects. Native navigation, provider timing and
device layout still require isolated device checks.

## Integration after #146 on 2026-12-18

At `8a73f472`, `7b587458` and `7e3b73cf`, all 662 focused tests above passed.
`VITEST_MAX_WORKERS=2 pnpm check` passed at each revision with unchanged
timeouts and 2,826 tests (174 shared, 1,279 backend, 529 core, 237 native
and 607 web).

The Home test failed without the tournament card button role and passed
after `7b587458` restored it. Merge `7e3b73cf7d2381d2ea49ce5fbfd611fde62a050d`
added dev at `ef22c561` without changing the file tree. The diff against
dev matched the diff from `aa07be50` to `7b587458` byte for byte.
