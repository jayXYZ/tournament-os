# Interrupting Player View on a local Convex socket

## December 19, 2026

Tested `a39843812d99363a5d231382a8bb3d874ed28650` on pilot base
`580ad0cab8f218c5d322c69e5ee9b9fcb5e7bb23`. Expo 56.0.23 served the
[standalone client](../apps/native/e2e/reconnect) to one virtual device
at a time. The [relay](../scripts/native-reconnect.mjs) terminated real
WebSockets and could withhold server frames after a new handshake. HTTP
stayed reachable. A separate staff client advanced the disposable event.

Both used the production ConvexClerkAuthProvider, PlayerConnectionProvider,
EventScreen, access and match subscriptions, score and drop controls and
HTTP writes. The client substitutes Clerk hooks and navigation context,
signs in as Player1 with locally signed test tokens and omits the app
shell, notification bridge and account setup. Convex verified the tokens
against a temporary public key. The player received no admin access.

| Device and client                                      | Initial opponent → round two | Preflight reads | Mutation POSTs | Accepted | Realtime writes |
| ------------------------------------------------------ | ---------------------------- | --------------: | -------------: | -------: | --------------: |
| iPhone 17 Pro, iOS 26.5, existing Layout Audit         | Player2 → Player3            |               2 |              1 |        1 |               0 |
| PaperPairings_API_36, Android 16, rebuilt Socket Audit | Player3 → Player4            |               2 |              1 |        1 |               0 |

Accessibility snapshots showed the opponent and score controls disappear
offline. Only **Last seen** round and table remained from the match.
History stayed empty through a connected socket awaiting server replies.
The drop dialog closed and stayed closed. The same pairing recovered 1–0.
An interrupted preflight sent no mutation. During reassignment the old
round remained marked stale until a fresh read showed a new opponent and
zero wins for both players. The accepted report appeared as **You win 2–0**
and **Reported by you** despite the lost HTTP reply. All four standings
rows disappeared offline and returned without another write. Both runs
passed `verify`. On Android the second round was published before the
preflight reconnect completed. A separate run let that reconnect finish
first, saw the retained 1–0 and disconnect warning, then submitted 2–0
manually with an ordinary response. One report arrived and succeeded.

### Why Android needs a rebuild

With `0fa467fa` and the installed Android Layout Audit client, one hold
sent two HTTP mutation POSTs when the relay closed the response after
success. The second arrived **before** socket recovery. Convex refused
the duplicate and stored one result. iOS sent one POST. The original
Layout Audit binaries (`com.layoutc4bf.audit`) have unknown source revisions.

Expo 56's default Android fetch sends repeatable byte arrays through
OkHttp. On failure after sending, OkHttp can retry a repeatable body on
another connection. Expo fetch exposes no per-request one-shot flag.
[Android player writes](../packages/tournament-core/src/player-fetch.android.ts)
use React Native 0.85's XHR-backed fetch for preflight queries and mutations.
Queries don't need the guard. They stay on this client because Expo's fetch
has a separate OkHttp client and connection pool, so moving them would make
the mutation open its own connection. Deck submissions and settings,
registration and consent changes have no preflight. If a pooled connection has
died, their mutation is the first request to find out and fails without a
retry.
The [prebuild plugin](../apps/native/plugins/with-convex-mutations.ts)
adds an interceptor to React Native's existing request builder. Only a
POST with a Convex-Client header at the configured origin's exact
`/api/mutation` endpoint gets a one-shot body. It leaves actions, query
bodies, unrelated clients and the general retry policy alone.

Repeated the round-one loss with identical `a3984381` JS on Android.
Layout Audit still sent two mutation POSTs. Socket Audit sent one. Both
recorded one acceptance and recovered the result. Two unrelated XHR
control calls (warmup, then a lost reply) produced three POSTs on both
Android clients and two on iOS. The tested arm64 debug APK SHA-256 was
`bd6361a931346d4bda8213e826d0f3528dad2222d7a35a78f9afcd6130fc4edb`.

Set `EXPO_PUBLIC_CONVEX_URL` to the same origin without a trailing slash at
Android prebuild and JS bundle time. Regenerate from a clean native project and rebuild after
changing the origin or plugin. An old development client, a Metro switch
to another origin or an over-the-air JS update can leave mutations outside
the guard. Keep updates on matching binaries. Recheck the RN builder hook,
the installed whatwg-fetch polyfill, Convex headers and paths on upgrades.
An offline JS export cannot verify generated Kotlin. The guard cannot
undo a committed request or prevent a manual resubmission or proxy retry.
Keep the transaction checks and review live state before retrying.

## Repeat the check

Use a fresh worktree with Node 24, pnpm, the locked dependencies and a
local convex-local-backend executable (tested precompiled-2026-12-17-eff3605).
Reserve unused loopback ports 49901–49904. Stop if any is occupied. Keep
local provider configuration out of the audit environment. Run from the
repository root in separate terminals.

```sh
FIELD_PORT=49901 FIELD_BACKEND=/absolute/path/to/convex-local-backend \
  node scripts/native-reconnect.mjs
```

Wait for **Ready**. The runner uses the isolated field-size database,
omits crons, creates four synthetic players and publishes round one.
Only the temporary backend gets the audit auth configuration. Start the
client with a disposable manifest derived from installed versions.

```sh
export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
export EXPO_PUBLIC_CONVEX_URL=http://127.0.0.1:49903
node apps/native/e2e/reconnect/prepare.cjs
# For the guarded Android build, with the Android SDK and JDK 17 available
(cd apps/native/e2e/reconnect && \
  ../../../../node_modules/.bin/expo prebuild --platform android --no-install && \
  cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --max-workers=2 --no-daemon)
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_NO_METRO_LAZY=1 \
  pnpm --filter @paper-pairings/native exec expo start e2e/reconnect \
  --localhost --dev-client --scheme exp+ppsocket49903 --port 49904 --max-workers 2
```

Use T3 device_list, then device_open and its pinned command for each
session. Preserve boot state. Use only idle isolated clients built for the checked-out Expo SDK.
On Android check that `com.paperpairings.socket49903` is absent before
installing the generated `android/app/build/outputs/apk/debug/app-debug.apk`.
Check `adb -s <serial> reverse --list` first. For each free port 49903 and
49904 use `adb -s <serial> reverse --no-rebind tcp:<port> tcp:<port>`.
Never replace a mapping or an existing app.

Open the audit package with
`exp+ppsocket49903://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A49904`
as a positional URL and `--no-test-ime`. For iOS or the Android baseline
use Layout Audit and replace the scheme with `exp+layoutc4bf`. Use
`--launch-url` on iOS. Dismiss any Expo menu. Start a new backend and
reopen the client for each run.

1. Wait for **live**. Add one win for You. Enter `down` in the runner.
   Inspect Match, then History. Enter `hold` and wait for **checking**.
   Inspect again before `up`. Wait for **live** after each `up`.
2. Open **Drop from event** without confirming. Use `down`, then `up`.
   Check the dialog stays closed. Return to Match and check 1–0.
3. Enter `preflight` and hold submit. The runner cuts the socket and delays
   the query reply by two seconds. Wait for offline and the delay, then
   use `up`. Check the warning and 1–0. Use `status` to check zero writes.
4. Enter `down`, then `next` once to score and advance as staff. Enter
   `hold`, inspect the stale table, then `up`. Check the opponent changes,
   the warning clears and both counts reset.
5. Enter 2–0. Arm `loss` and hold submit once. Check the backend logged
   success and `status` shows a completed match while disconnected.
   Enter `up`, inspect the result, then cycle `down` and `up` on Standings.
   Check the rows and enter `verify` for the table's write and read totals.
   Inspect the UI and request paths separately. For a shorter comparison
   run only the lost-response step in round one and use `status` instead.
6. Close your audit session. Uninstall only a temporary package you added,
   remove only your reverses with `adb -s <serial> reverse --remove tcp:<port>`,
   and close the panel without shutdown. Enter `quit` for database cleanup.
   Stop Metro and remove the generated package.json, android and .expo
   under apps/native/e2e/reconnect before repository checks.

These are foreground loopback observations on virtual devices. They do
not measure physical radio detection, suspension, transient frames between
snapshots, screen reader speech, real Clerk expiry, access revocation,
push or hosted services. Reassignment covered stale score clearing.
Deck policy and deadline changes, real account switches and the broader
registered-player rehearsal remain separate checks. No deployment is implied.

## Deck drafts and account changes

On December 19, 2026, both devices passed the deck rehearsal on
`75ba11173836fd4ed235d696ed3cf447f1f7ea3c`. This local integration includes
`159d5357b826f40b1a6659cc36eb83f32e0b8950` and #163. The iPhone 17 Pro
simulator ran iOS 26.5 with the existing Layout Audit client (unknown binary
revision). PaperPairings_API_36 ran Android 16 with the arm64 debug Socket
Audit APK built at `51d0366b8ecc48959f6cb4f97c2e513e1a1ced1e`, SHA-256
`e268f8a374b8dc8b9d0b262ca675b7aec3d56ec1f2a1a5bff64843690febaa98`.
Both ran the fixed JS through Expo 56.0.23 with Convex 1.52 and the local
backend above. The fix changes only the native editor clock and its tests.

At `51d0366b` the iOS preview initially said a banned card could go to
staff review after a fresh catalog arrived. The server already classified
the list as illegal with enforcement on. The device's minute clock still
preceded the release timestamp. The warning changed at the next minute.
At `75ba1117` both platforms showed the blocking warning in the release
minute. The [route tests](../apps/native/tests/player.test.tsx) cover
publication and nine-day expiry between ticks. Expiry used a simulated
clock. Neither the deadline nor the server's acceptance rules changed.
The web player and staff views had the same lag. A
[separate local check](delivery-status.md#web-deck-warnings-between-minute-ticks-2026-12-29)
on December 29 reproduced and fixed it. Both apps now share `useDeckClock`
from core. The device runs above predate that move and were not repeated.

### Repeat the deck rehearsal

Follow [the setup and cleanup above](#repeat-the-check) with
`FIELD_PORT=49901 node scripts/native-reconnect.mjs --deck` and the same
`FIELD_BACKEND`. Without the flag the match scenario still runs. Start a
fresh backend for each device. The [deck fixture](../scripts/native-deck.mjs)
keeps registration open, requires Standard lists and starts with enforcement
on and no catalog. Deck saves no longer read the server before they write, so
the current runner has no `preflight` command here and expects no HTTP reads.
The device runs above and the totals below used the earlier client, which did.
On January 2, 2027, an iOS 26.5 simulator passed the current runner at
`13afe5836` with no reads, three saves sent and two accepted. Android has not
been run this way.
Each runner command reads both players' lists directly.
Compare those reads and the relay counts with the visible controls. Enter
commands one at a time. After each socket cut use `hold`, inspect **checking**,
then enter `up` and wait for **live**.
The current runner also checks the ordered paths and outcomes, including
`DECKLIST_REFUSED`. The device runs above used the earlier verifier and
manual comparisons of the relay log and visible boards.

1. Open **Deck** as Player1. Revision 1 had 60 Island and a sideboard of
   one Badgermole Cub and two Forest. Edit and remove the Forest row.
   With `preflight` armed tap **Resubmit decklist** once. The socket dropped
   and the read reply waited two seconds. The 60/1 draft stayed local
   without a submit action through **checking**. After reconnect the
   disconnect warning appeared and the server still had revision 1.
   The current runner has no `preflight`. Enter `down` instead of saving,
   then reconnect through `hold`.
2. Arm `loss` and resubmit once. While disconnected, `status` showed
   revision 2, unverified, with 60 Island and one Cub. After reconnect
   **Review saved version** showed those boards and staff review because
   card data was unavailable. Choose **Keep my draft to replace this version**.
3. Enter `catalog` to publish the shared test fixture. Wait for the banned
   card warning. Resubmit once. Both devices showed **Submission blocked**
   and kept the draft. The accepted verdict remained unverified at revision
   2 while its current check was illegal.
4. Enter `down`, `correct`, `deadline`, then reconnect through `hold`.
   The local preview retained the Cub. Once live, resubmission was disabled.
   **Review latest version** showed the new deadline, a staff correction
   and the legal revision 3 with 60 Island and two Forest. Explicitly keep
   the draft to replace that version.
5. Enter `down`, `relax` and reconnect. The Cub warning remained but the
   draft could go to staff review. Resubmit once. The saved view and
   `status` agreed on revision 4, illegal, 60 Island and one Cub.
6. Edit and remove the Cub. Enter `down`, `close` and reconnect. Moving
   the deadline into the past froze the 60/0 draft and disabled resubmission.
   Enter `reopen` to clear the deadline and restore enforcement. The draft
   became editable again.
7. Enter `down` and tap **Switch player**. Neither offline nor **checking**
   showed the first player's draft. After `up`, open **Deck**. Player2 had
   61 Swamp and no sideboard at revision 1. Switch back and reopen **Deck**.
   Player1 had the saved 60/1, with no unsaved edit. Enter `verify`, then
   clean up as above.

On each platform the relay counted four `getMyDecklist` preflights, three
`submitMyDecklist` POSTs, two accepted writes and zero realtime writes.
There was no observed replay. These totals exclude setup, staff writes
and direct server reads. The default match runner also advanced from round
one to two in a separate command-line smoke check.

The correction used a separate staff HTTP client against the same API.
Account switches used synthetic hooks and distinct signed tokens on one
Convex client. This did not exercise the web UI, real account switching,
radio loss, background recovery or frames between accessibility snapshots.
Repeat the [physical checks](pilot-device-checks.md#player-workflow) for
focus, speech, larger text, rotation, keyboard and safe areas. No hosted
deployment or live card feed was involved.
