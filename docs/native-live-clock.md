# Live round on the native Life Tracker

## December 19, 2026

Tested `f002c631d8310f986e31c40cbde469ad8af45e33` on pilot base
`361425fa` with Convex maintenance `9db6f7c8` (including the #163 socket
harness) and the deck rehearsal through `75ba1117`. Each device used a
fresh loopback Convex backend (`precompiled-2026-12-17-eff3605`), Convex
1.52.0, Expo 56.0.23 and an existing `com.layoutc4bf.audit` development
client of unknown binary revision.

| Accessibility snapshot or staff read | iPhone 17 Pro, iOS 26.5 simulator | PaperPairings_API_36, Android 16 emulator |
| ------------------------------------ | --------------------------------- | ----------------------------------------- |
| Loopback Cup, round 1                | Table 2 vs Player4                | Table 1 vs Player3                        |
| After the one-minute grant           | 10:55 with +1 min                 | 10:50 with +1 min                         |
| Paused base plus extension           | 591,829 + 60,000 ms → 10:52       | 586,266 + 60,000 ms → 10:47               |
| One-minute restart                   | 2:00 with +1 min                  | 2:00 with +1 min                          |
| Adjusted overtime                    | +0:05 → +0:07                     | +0:05 → +0:07                             |
| Match and reopened tracker           | +0:21 on both                     | +0:13 on both                             |
| Second Cup tracker                   | 58:05, no extension               | 58:59, no extension                       |

On both devices the clock stayed fixed through a tap while paused,
resumed counting down and retained the extension across restart. The
tracker showed 21 on top and 19 below through the clock tap, **Return to app**,
reopening and switching events. The two life taps were sequential.

The draft to turn off **Pairings published** stayed with Loopback Cup
while the tracker followed Second Cup. Each run verified three accepted
HTTP writes from the device, zero realtime writes and no registered push
devices. The first override affected only Loopback Cup. Enabling
**Round clock starts** in account defaults reached both events and kept
the override. **Use account defaults** removed it. The editors and independent
player queries agreed at each step.

Android also passed smoke checks with the original entry point. The default
runner went from live to **Last seen** and back to the same match after
`down` and `up`. In `--deck`, switching players changed the saved maindeck
from 60 Islands to 61 Swamps. These checks did not repeat the full fault
sequences.

On Node 24.24.0 and pnpm 11.9.0, `VITEST_MAX_WORKERS=2 pnpm check` passed
on the tested revision with unchanged timeouts (2,879 workspace tests and
six budget tests). The focused native run passed all 61 tests across
`life-tracker.test.tsx`, `offline-actions.test.tsx` and `android-tabs.test.tsx`.

After integrating the deck rehearsal at `55eb0d44`, the scoped patch was
unchanged. All 149 focused native tests passed across those three files,
`player.test.tsx` and `player-connection.test.tsx`. The device readings
above remain tied to `f002c631`.

## Repeat the check

Use Node 24, pnpm, locked dependencies and a clean worktree. Follow the
[socket audit](native-socket-audit.md#repeat-the-check) for the backend
executable, free ports 49901–49904, Android reverse mappings, device
commands and cleanup. Use an isolated development client built for the checked-out Expo SDK with the
tracker's native modules and disposable local totals. Keep credentials
and hosted configuration out of both terminals.

```sh
FIELD_PORT=49901 FIELD_BACKEND=/absolute/path/to/convex-local-backend \
  node scripts/native-reconnect.mjs --life
```

After **Ready**, run in a second terminal from the repository root.

```sh
export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
export EXPO_PUBLIC_CONVEX_URL=http://127.0.0.1:49903
node apps/native/e2e/reconnect/prepare.cjs --life
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_NO_METRO_LAZY=1 \
  pnpm --filter @paper-pairings/native exec expo start e2e/reconnect \
  --localhost --dev-client --scheme exp+layoutc4bf --port 49904 --max-workers 2
```

1. Connect Layout Audit as in the socket audit. Wait for **Life audit · live**
   and the first table. Open **Life** and choose **New game**. Enter `start` in
   the runner. Check the ten-minute clock appears. Increase top life and
   decrease bottom life.
2. Enter `extend`, then `pause`, observing each change before continuing.
   Compare the displayed time with `playerMs` rounded up to seconds.
   Tap the paused clock and check the time and totals again. Enter `resume`
   and watch the countdown. Enter `restart`. The new one-minute clock plus
   the retained minute should show 2:00.
   Enter `expire`. Staff move the base deadline 65 seconds into the past,
   putting the extended match five seconds into overtime. Watch it count up.
3. Choose **Player 2 settings → Return to app**. Compare Match with **Life →
   Continue** and check both totals. Choose **Prefs → Event notifications**.
   Under **In app**, turn off **Pairings published**. Leave the draft open.
4. Choose **Second**, wait for the new table, then **Life → Continue**. Check
   the new clock and totals. In **Prefs**, check that the draft still names
   Loopback Cup. Save, then enter `override` in the runner. Choose **Back** and
   reopen **Event notifications**. Check Second Cup still inherits pairings.
5. Choose **Back → Notifications**. Under **In app**, turn on **Round clock starts**.
   Save and enter `defaults`. Reopen Second Cup's event editor.
   Confirm both switches are on. Use **Back**, then **First**. Wait for the
   table, reopen event preferences and check pairings are still off.
6. Choose **Use account defaults**. Check both switches and enter `verify`.
   Check for three accepted writes. Restore the starting totals with the
   opposite taps. Close the app, enter `quit`, and clean up as in the socket
   audit. Use a new backend for the next device. Remove the generated
   manifest before preparing another mode.

The [client](../apps/native/e2e/reconnect/life.tsx) mounts the app's event,
tracker, Settings and notification screens with real Convex subscriptions.
The harness supplies tab buttons, route context and synthetic identity.
It stubs permission and device binding calls and excludes the notification
bridge. The [runner](../scripts/native-life.mjs) checks stored preferences
and reports timer inputs. Compare the visible clock and totals separately.

For a separate check of runner diagnostics, use a fresh fixture. Enter
`status` before `start` and look for an idle clock with null times. Enter
`start`, `expire`, then `extend` to grant the first minute in overtime.
The base stays negative while the player gets a fresh minute. While paused,
`expire` should leave the clock unchanged and ask you to resume. Check that
`restart` clears the overtime credit and retains the extension. Run
`node --test scripts/native-life.test.mjs` for the idle and late-grant
regressions without a device.

Simultaneous taps on a physical phone, full navigation on a merged release
build and provider delivery remain open. This check used no real accounts,
permission changes, device enrollment or shared services.
