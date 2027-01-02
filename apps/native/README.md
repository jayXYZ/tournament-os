# @paper-pairings/native

The Expo (React Native) mobile app players use during tournaments. It shares the
Convex backend (`@paper-pairings/backend`) and platform-agnostic player hooks
(`@paper-pairings/core`) with the web app, and authenticates against the same
Clerk instance.

For an installable iPhone beta, follow the [TestFlight guide](../../docs/testflight.md).
The `build` script exports bundles for verification. Use `pnpm run testflight`
from this directory to build a signed beta, or `pnpm run testflight:update`
to send JavaScript and asset changes to installed betas. Upload the IPA locally with
Apple's tools so the upload credentials stay on your Mac.

## Supported platforms

Expo targets iOS and Android only. For a browser, run `pnpm dev:frontend`
from the repository root to start [apps/web](../web) on port 3000.
Use `pnpm build:web` for its production build. Native tests still use
`react-native-web` and `react-dom` to render components in jsdom.

Keep `platforms` in [app.json](app.json) and inherit it in
[app.config.ts](app.config.ts). Expo CLI 58 rejects an explicit
`expo export --platform web` before bundling.

## Stack

- **Expo SDK 58** + **expo-router** (file-based routing, `src/app`)
- **Clerk** (`@clerk/expo`) for auth, using the **prebuilt native components**
  (`<AuthView />` and, on iOS, `<UserProfileView />`) and a `SecureStore` token cache
- **Convex** (`ConvexProviderWithClerk`) for realtime data
- **Sentry** wired into the app (`_layout.tsx`) and Metro (`getSentryExpoConfig`)
- Shared workspace packages: `@paper-pairings/backend`, `@paper-pairings/core`

Clerk Expo 4 loads the prebuilt views from `@clerk/expo-native-components`.
Keep both packages installed and use the `@clerk/expo/native-components`
entry point. The `@clerk/expo` config plugin applies the native plugin.
The old Swift 6 patch for 3.4.6 is obsolete.

Rebuild both development clients when upgrading from SDK 56 or 57.
Use a clean checkout or back up local native edits before regenerating
the ignored projects. Clerk sets the iOS app deployment target to 17.0.
Before signing, check that the App ID and provisioning profile support
the Sign in with Apple entitlement enabled by Clerk's config plugin.
Android needs JDK 17, SDK Platform 37.0, Build Tools 37.0.0 and 36.0.0
and NDK 27.1.12297006. Set the Convex origin described below first.

## ⚠️ Requires a development build (not Expo Go)

The Clerk native UI components use native
modules and the `@clerk/expo` config plugin, so this app **cannot run in Expo
Go**. You need to compile a development build once:

```sh
pnpm install
pnpm --filter @paper-pairings/native ios       # expo run:ios  (builds + installs the dev client)
# or
pnpm --filter @paper-pairings/native android    # expo run:android
```

`expo run:ios` prebuilds the native `ios/` project and compiles it — the first
run takes a few minutes and needs Xcode (+ CocoaPods). It installs the dev
client and starts Metro.

After the dev build is installed on the simulator/device, day-to-day you only
need the Metro dev server (`expo start`, which opens in the dev client):

```sh
pnpm dev:native
```

Re-run `expo run:ios` only when native dependencies or config plugins change
(e.g. adding a new Expo module). `ios/` is generated and gitignored; if
`pod install` reports version mismatches after a dependency bump, regenerate
it with `pnpm --filter @paper-pairings/native exec expo prebuild --platform ios --clean`.
Xcode 27 refuses pod targets below iOS 15, so `app.config.ts` lifts them to
15.1 in the generated Podfile.

## Setup

1. Copy env and fill in values (defaults already point at the shared dev
   deployment / Clerk app):

   ```sh
   cp .env.example .env.local
   ```

   - `EXPO_PUBLIC_CONVEX_URL` — same as `apps/web`'s `VITE_CONVEX_URL`
   - `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` — same Clerk app as the web app

> Configure the Clerk session token with `convex` in its audience or provide
> a JWT template named `convex`. Native and web use the session token when its
> audience includes `convex` and the template otherwise.

Android prebuild requires `EXPO_PUBLIC_CONVEX_URL`. Use the same origin without
a trailing slash for the binary and JS. Regenerate the Android project and
rebuild when changing origins, including for development clients. A JS update alone cannot move
the [mutation retry guard](../../docs/native-socket-audit.md) to another host.

## Layout

```
src/
  app/
    _layout.tsx          # Clerk + Convex providers, root Stack
    (tabs)/
      _layout.tsx        # Player tabs with history for Return to app
      life-tracker.tsx   # Full-screen life totals and optional round timer
      (settings)/
        _layout.tsx      # Settings stack with native back navigation
        settings.tsx     # Account, notification preferences and device permissions
        notifications.tsx # Account defaults or the open tournament's settings
      (home)/
        _layout.tsx      # Tournament tab keeps the list and event in one stack
        index.tsx        # Sign-in or active tournaments
        tournaments/[code].tsx # Join panel or Match, Standings, History and Deck
        notice.tsx       # Notification destination resolved for the viewer
        scan.tsx         # Full-screen QR scanner and manual code entry
        join/[code].tsx  # Scanned, typed and linked join codes
    dev/[action].tsx       # __DEV__-only session links for test runs
                           #   (see "Headless sign-in for test runs")
  components/
    life-tracker-start.tsx # Continue or New game, over the dimmed counters
    life-history.tsx     # Game ledger for each half of the tracker
    player-tabs.tsx      # Native iOS tabs
    player-tabs.android.tsx # Floating tabs with live blur on Android 12+
    player/              # Standings, history, drop confirmation and deck editing
    report-result-scoreboard.tsx # Game-win counts stepped by tapping the
                                 #   upper/lower half of each numeral, draws
                                 #   with confirmation, hold to submit wins
    join-event-view.tsx  # The join panel: event summary and the one action
                         #   deriveJoinAction (core) picks, or its status
    unverified-viewer-shell.tsx # Whole-screen recovery for the auth gate's
                         #   unverified state, shared by the player screens
    hold-button.tsx      # Native port of the web HoldButton (800ms sweep)
    round-timer-pill.tsx # App-bar timer pill, unmounted until the custom
                         #   header lands (iOS 26 glass wraps header items)
    toast.tsx            # One-at-a-time bottom toast (sonner stand-in)
  lib/
    life-history.ts      # Group taps and reconstruct both scores
    life-totals.ts       # Shared on-device game and archived games
    convex.ts            # ConvexReactClient singleton
    dev-session.ts       # Clerk half of the development session links
    palette.ts           # Native dark theme with a black background
    typography.ts        # Scoreboard numeral face (Geist), loaded without gating start
```

## Tournament tab

Tournament opens the home list until the player selects an event. Switching
tabs and returning to Tournament keeps the event and its selected page open.
Tapping Tournament again stays in the event. Use Back to return to the list.

The app keeps its black background under both system appearances. Wider
labels such as Standings get more room in the event tabs. At larger text
sizes the tabs can wrap into two rows. Match shows the opponent's
full name above the score, even when the column label is shortened. Tap the
upper or lower half of a score to change it. The oversized counters keep their
display size while the result preview scales with system text. After changing
text size, check the preview again before submitting.

When checking a build, try changing text size with an unsent score and with
a Deck draft. Check that you can still read the focused field above the
keyboard, switch to History and return to the same draft. Scroll to the last
control on each page and check that it clears the tab bar.

## Life tracker

The Life tracker tab opens with the counters dimmed and the tab bar showing.
Choose **Continue** or **New game** to start counting. Continue appears only if
a game is in progress. Either choice fades the dimming and animates the tab bar
away (iOS 17 and earlier hide it at once). Leaving the tab brings the choice
back. New game archives a game in progress without asking for confirmation.

## Life history

Choose **Life history** from either player's gear menu. The ledger opens on
that player's half with their own score on the left and their opponent's on the
right. The other player can keep counting or open their own copy of the ledger.

Each player's taps count as one net change until two seconds pass after their
last tap. The change amount fades over those two seconds. Each tap restores
its brightness, including taps that correct an overshoot. Returning to the
starting total within that window leaves no entry in the ledger.

Reset or New game starts a new game at 20–20 and archives the previous game if
it had life changes or an imported score. Use the arrows in Life history to
review previous games. Games stay on this device and work offline without
signing in.

The score on screen changes with each tap. The game is saved once taps pause
for 300 ms, at most two seconds into a run of taps, and at once when the
player leaves the app or resets the game. A failed save is tried again on the
next tap or on leaving. A crash can lose the taps since the last save.

Use the [live round rehearsal](../../docs/native-live-clock.md) to check
the tracker clock, retained totals and notification preferences across two
local events on iOS and Android.

## Headless sign-in for test runs

Sign-in is Google OAuth through Clerk's native `AuthView`, which a test runner
cannot drive. Development builds accept two session links instead
(`src/app/dev/[action].tsx`):

- `paperpairings://dev/sign-in?ticket=<ticket>` ends any current session,
  redeems a Clerk sign-in ticket (`signIn.create({ strategy: "ticket" })`,
  then `setActive`), waits until Convex answers for the new session, and
  returns to the screen it opened over, or home. The link's screen stays up
  and says why if the ticket fails, Convex refuses the session, or Clerk drops
  it during the wait and can't be asked about it.
- `paperpairings://dev/sign-out` ends the session the same way, without the
  wait.

Links run one at a time. Afterwards `src/lib/dev-session.ts` keeps the app on
the link's session, or signed out, if a late response from Clerk changes it.
A sign-out or sign-in from anywhere else ends that.
[The sign-in record](../../docs/delivery-status.md#session-link-sign-in-race-2026-12-29)
explains why. After upgrading `@clerk/expo`, run
`tests/session-link-clerk.test.tsx`. It loads Clerk's own sync code by path.

Mint a ticket with the Clerk Backend API and `CLERK_SECRET_KEY` from
`apps/web/.env.local` (development instance only), as the web `verify` skill
does: `POST https://api.clerk.com/v1/sign_in_tokens` with `{ "user_id": … }`.
Tickets are single-use credentials: the route never logs, stores, or shows
one. A release build (`__DEV__` false) sends either link home and does nothing.

## Local preview restart

Use an idle simulator or emulator with the Paper Pairings development client
already installed. The [standalone Expo project](e2e/preview-restart/index.tsx)
loads the production `nativePreview` adapter and core without mounting the
player app, signing in or contacting a backend. It redirects `Paths.cache`
within its own JS runtime to a fresh subdirectory of the real Expo cache.
The synthetic gzip file stays there until the OS evicts it.

From the repository root after `pnpm install`, start a separate Metro server.
Keep this process running through both launches. The UUID selects the same
test directory on each launch. IPv4 first keeps Metro reachable at the
link's `127.0.0.1` address if localhost also resolves to `::1`.
Disabling lazy bundling avoids resolving the
dynamic filesystem import relative to the nested project.

```sh
NODE_OPTIONS=--dns-result-order=ipv4first PREVIEW_RUN=$(uuidgen) \
  EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 EXPO_NO_METRO_LAZY=1 CI=1 \
  pnpm --filter @paper-pairings/native exec expo start e2e/preview-restart \
  --localhost --dev-client --scheme exp+paper-pairings-native --port 8097
```

1. On Android only, check `adb -s <serial> reverse --list` for conflicts,
   then run `adb -s <serial> reverse tcp:8097 tcp:8097`.
2. Open the development client with
   `exp+paper-pairings-native://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8097`.
   Record the app PID, UUID and SHA-256. Require **PASS cold**, file absent
   before loading, one pull and 48 matching bytes afterward.
3. Quit the app from the iOS app switcher or force stop it in Android's
   app settings. Open the same link again. Check for a different process ID
   with `ps -A -o pid,comm | grep '[P]aperPairings.app/PaperPairings$'`
   on the simulator host (match the simulator UUID in the path) or
   `adb -s <serial> shell pidof com.paperpairings.app` on Android.
   A JS reload does not qualify. Require **PASS warm** with the same UUID,
   hash, 48 matching bytes and card, file present before loading and zero
   pulls. A warm pull returns null so a fallback cannot supply the card.
4. Stop Metro, remove only the reverse you added with
   `adb -s <serial> reverse --remove tcp:8097` and shut down any devices
   you started. Restart Metro with a new UUID for another pair of launches.

## Device E2E (Maestro)

The join, scanner and player flows run on an iOS simulator or Android
emulator with [Maestro](https://maestro.dev). The runner in `e2e/run.mjs`
drives one flow per scenario in `e2e/flows/`. Use a dedicated test device
with no personal session. Session links sign out the current account.
Keep Maestro output and artifacts private. They can include sign-in links
and invite codes.

```sh
pnpm dev:native                                  # Metro, in its own terminal
pnpm --filter @paper-pairings/native e2e:ios     # every flow
pnpm --filter @paper-pairings/native e2e:ios 06-badge-gated.yaml 14-signed-out-then-sign-in.yaml
pnpm --filter @paper-pairings/native e2e:ios 10-private-invite.yaml 21-scan-typed.yaml

# Android example with an installed development build and Metro on port 8081
adb -s emulator-5554 reverse tcp:8081 tcp:8081
E2E_DEVICE=emulator-5554 pnpm --filter @paper-pairings/native exec node e2e/run.mjs
```

Each run:

1. finds or creates the Clerk users `e2e-native-player@example.com` and
   `e2e-native-newcomer@example.com` (never registered for anything, so the
   scanner flows can reach home's empty state);
2. seeds a fresh organization and its events on the dev deployment named by
   `packages/backend/.env.local` (it refuses anything but a `dev:`
   deployment, pins the CLI to it by clearing deploy keys and Vercel OIDC
   exchange inputs other than CI's matching `E2E_CONVEX_DEPLOY_KEY`, and requires a Clerk development issuer), through
   the public mutations called with
   `convex run --identity`, plus `devSeed:markOrganizationPayoutsReady`, a
   stand-in Stripe account that paid events need and that refuses to run
   off a Clerk development instance or with a live Stripe key;
3. serves single-use sign-in tickets on a loopback port for the flows'
   sign-in step. `CLERK_SECRET_KEY`, from `apps/web/.env.local` or the
   shell, stays in the runner: Maestro and `xcrun` run with an environment
   stripped of it and of every other variable whose name reads as a
   credential, and of those the Convex CLI keeps only its own `CONVEX_*`
   variables (minus the deployment selectors, which the runner pins);
4. runs `maestro test` against the selected device, with the camera
   permission allowed on every launch unless a flow sets
   `CAMERA_PERMISSION` (`deny` or `unset`; `flows/subflows/launch.yaml`).
   On iOS, the test launch hides Expo’s floating Tools button, which can
   cover the scanner button on a fresh install.

Before requesting a ticket, the shared setup waits for signed-out home,
signing out first if needed. This keeps the previous account’s home from
satisfying the next sign-in wait. Flows 10 and 14 sign in over a join screen
and wait for the same code to resolve again.

Flows 10 and 21 each register the player in a different fresh private event.
Flow 10 checks the Public Code signed out and as a signed-in stranger before
joining by Invite Link. Flow 21 types a dashed invite in the scanner, joins,
returns home and types that event’s Public Code to use “Open the event”.
Both scanner paths must return home with one Back action. After a successful
run the runner checks each selected private seat for confirmed entry and
active participation. The Public Code must then admit that player and stay
hidden from anonymous viewers.

Prerequisites:

- **iOS** — Xcode with a booted iPhone simulator (`xcrun simctl boot <udid>`; pick one
  with `E2E_DEVICE=<udid>` when several are booted) and the dev client
  installed on it (`pnpm --filter @paper-pairings/native ios`). The scanner
  added `expo-camera` and `expo-haptics`, so a dev client built before them
  needs a rebuild (`expo prebuild --clean --platform ios`, then the same
  command).
- **Android** — Boot an emulator with the development build installed.
  Set `E2E_DEVICE` to its serial and reverse the Metro port on that device.
  Use a dedicated test emulator. The camera permission flow clears the
  Android app's local data before sign-in to reset Expo's permission history.
  Release any active UI automation session first. Maestro needs exclusive
  access to Android's UI automation service. `26-android-cold-start`
  also clears local data, before each of its ten cold starts, so the
  launcher shows its server list instead of reopening the last bundle.
  It fails if the client skips straight to the app, and adds about three
  minutes to a full run.
  Rebuild the client after changing the react-native-screens version.
  This flow does nothing on iOS.
- Metro running on `http://127.0.0.1:8081` (override with `E2E_METRO_URL`).
  Start Metro and the runner with the same `EXPO_PUBLIC_WEB_ORIGIN` and
  `EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT` (shell, then native `.env.local`).
- Maestro, installed per user, never into the repo:
  `curl -Ls "https://get.maestro.mobile.dev" | bash` (puts it under
  `~/.maestro`; set `MAESTRO_BIN` to use another). Maestro needs Java 17+;
  without a system JDK, unpack one under `~/.maestro/jdk/` and the runner
  sets `JAVA_HOME` from it.
- `apps/web/.env.local` with the development `CLERK_SECRET_KEY`, and a
  logged-in Convex CLI for the dev deployment, with this branch's functions
  pushed (`pnpm --filter @paper-pairings/backend exec convex dev --once`).

Maintainers can also run the iOS suite on GitHub with the opt-in
[native-e2e workflow](../../docs/native-e2e-ci.md). It publishes only flow
names, results and the fixed text a failed flow was looking for, so debug a
failure with a local run.

Runs accumulate organizations named `E2E Native Join <run id>` in the dev
deployment; `pnpm db:wipe` clears them. Seeded paid events use a stand-in
Stripe account (`devSeed:markOrganizationPayoutsReady`). Checkout charges
the platform account, so with the deployment's test-mode key they can take
a test payment; only a payout to the stand-in fails, and the seed refuses a
deployment with a live key. No flow taps a payment or retry button.
The scanner flows cover its entry points, the
permission explainer and refused state, and typed codes. Scanning a real
QR code, the scan lock and re-arm, haptics and the torch still need a
physical phone. The Stripe round trip is separate. Results are recorded in
[delivery status](../../docs/delivery-status.md).

### Synthetic payment returns

Use the dedicated development setup above. The runner still seeds events
and signs in test players. For a focused run, select
`03-paid.yaml 04-paid-approval.yaml 24-scan-paid.yaml 25-payment-return.yaml`.
Keep the backend switch `NATIVE_ENTRY_CHECKOUT` unset throughout.

- Leave the app switch unset for the default run. With a web origin,
  expect web payment only. Without one, expect the unavailable message.
- For the opt-in run, set only the app switch
  `EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT=sandbox` in both terminals.
  Restart Metro with a fresh cache (`pnpm --filter @paper-pairings/native exec expo start --clear`)
  whenever the switch changes, including when you unset it afterward.
  Expect the priced Stripe button alongside any configured web handoff.
  Approval must still offer no payment.

Flow 24 types the paid Public Code with camera access denied. Without an
open checkout, ordinary and cancellation links must leave Join on top.
Back returns to the scanner and Close returns home.

Flow 25 stops the app before each link so the development client must
reopen the same Metro bundle. If Expo shows its launcher, the flow taps
the configured Metro URL to preserve the pending link. If the client reuses
a cached server, set `E2E_METRO_URL` to the URL shown in the launcher before
running the suite. With checkout off, both links lead home. Home alone
cannot distinguish a dropped link from a redirect, so run both modes.
With the app switch on, the ordinary link prompts for sign-in. After the
session link, expect **No payment found** for the fresh paid event.
The signed-in cold launch with `cancelled=true` must show the same result.
Each time, **Back to event** leads to the paid event and one native Back
leads home. Replaying the link in a running app tests a different path.

After a successful run selecting 03, 24 or 25, the runner verifies the
seeded event ID and checks that the player has no registration or payment
order. These links do not exercise a matching browser session, Stripe
redirects, wallets or settlement. See the separate
[native sandbox checklist](../../docs/payments.md#native-tournament-checkout).

## Monorepo notes

- The repo uses `nodeLinker: hoisted` (set in `pnpm-workspace.yaml`) —
  Expo/Metro's recommended pnpm layout.
- `metro.config.js` uses `getSentryExpoConfig` with browser replay and
  feedback excluded from native bundles. Expo detects the monorepo.
- Metro evaluates a module when one of its exports is first used
  (`inlineRequires`). Code that must run at launch belongs in
  `src/app/_layout.tsx` or a bare `import "./file"`.
- Android icons come from a subset of Material Symbols. To add one, add it to
  `src/lib/android-symbols.ts` and run `node scripts/subset-symbols.mjs`,
  which needs `brew install harfbuzz`. iOS uses SF Symbols.

## Delivery and next steps

The event opens on Match. Standings shows the last released completed
round. History includes unreported matches and the drop action. Deck appears
for events collecting lists. Drafts live in memory for this registration
until the screen closes or access changes.

### Recovering from a failed read

Use **Retry** to reload a failed panel. After an interrupted submission,
check the current registration, result or saved deck before submitting again.
**Retry account setup** runs the sign-in check and can claim an enrollment.
If you dismiss that warning, switch away from the app and return to see
the retry option again. A failed enrollment lookup or a server refusal
needs an explicit retry. If a connection failure interrupted automatic
sign-in, the app can try setup again after a new socket verifies the same
session and the enrollment lookup finishes.

**Back to tournaments** leaves the event and any scanner
under it. Leaving an editor can discard local changes.

**Check saved answers** reloads private registration details with sharing
and deletion controls closed. If previous decklists fail to load, cancel the
picker to keep working with the current list.

On a [sandbox checkout return](../../docs/payments.md#native-tournament-checkout),
**Check event** retries the event lookup. A visible registration-only event
opens its roster screen. A hidden or missing event gives signed-out players
the same sign-in prompt. **Check payment status** refreshes the order
without starting checkout. Wait for confirmation if you just paid.
**Retry payment** starts another checkout attempt for the current order.

See the [recovery checks and gaps](../../docs/native-recovery.md) and
[offline behavior](../../docs/native-reconnect.md).

### Registered player rehearsal

For the [deck reconnect rehearsal](../../docs/native-socket-audit.md#deck-drafts-and-account-changes),
use the isolated socket runner with `--deck`. It checks the deck portion of
step 3 with synthetic accounts, a separate staff API client and a local card
fixture. Rehearse the web UI and score entry separately.

For an offline comparison of missed rounds, double losses and DQs, see the
[History and Standings replay](../../docs/native-adjudication.md).

Run `pnpm --filter @paper-pairings/native test` for isolated route tests
with mocked providers and React Native Web primitives. On an isolated dev
setup meeting the Maestro prerequisites above, run
`pnpm --filter @paper-pairings/native e2e:ios 02-approval.yaml 22-deck.yaml 23-held-drop.yaml`.
The last two flows use fresh events to avoid changing the join fixtures.
For `22-deck`, check `pnpm cards:status` from the repository root first.
Run `pnpm cards:refresh` if the development catalog is missing or delayed.
After Maestro passes, the runner checks both submission verdicts in the
Standard event's audit log. Both revisions must be legal with enforcement
on and contain 60 maindeck cards. The resubmission must remove the single
sideboard card. A save accepted for staff review fails this check.

For each platform, repeat at large text and with VoiceOver or TalkBack.
Check focus after adding/removing a card, modal dismissal and tab changes,
quantity labels, keyboard dismissal by dragging or switching tabs, rotation,
and safe-area clearance for the last action. Also rehearse the following
with an organizer and the same account on web.

1. Approve the pending application, seat a meeting, then publish a round
   with an extension. Enter a partial score and switch tabs. Verify the same
   counts and adjusted clock on return. Rewind and re-pair. Check for a fresh
   score, then report a draw, correct it and compare both result views.
2. Hold a cut and compare standings and history before and after release.
   Check a bye and final results. On fresh entries, drop between rounds,
   after reporting and mid-match. Replace a held pairing under an open
   dialog, then double-tap a fresh confirmation. Check one audit transition.
3. Disconnect after sending a list. Reconnect and compare the saved boards.
   Correct the list on web, change the deadline and swap accounts mid-edit.
   Check the draft survives refusals but never reaches another registration.
   With F4 integrated, repeat with enforcement on, invalid cards, a settings
   change and unavailable card data. With F6 integrated, repeat the partial
   score and navigation cases including its no-game choice.

The [iOS simulators](../../docs/delivery-status.md#ios-and-web) and
[Android emulator](../../docs/delivery-status.md#android-and-web-2026-12-13)
passed the cross-client checks. The 23 Maestro flows at those revisions
passed on iOS and across runs on Android. Those runs predate the synthetic
payment returns. Both platforms were sampled at large text sizes.
Use the [physical-device checklist](../../docs/pilot-device-checks.md)
for the remaining accessibility, keyboard and hardware checks.

Free/approval joining at `/join/<code>`, the web payment hand-off
(`EXPO_PUBLIC_WEB_ORIGIN`), and the QR scanner (`/scan`, opened from home)
merged in PR #51. The [iOS simulator](../../docs/delivery-status.md#native-qr-scanner-on-the-ios-simulator-2026-11-04)
and [Android emulator](../../docs/delivery-status.md#android-font-changes-and-maestro)
exercised scanner flows. Physical camera checks and universal links remain
open. [Native tournament Checkout](../../docs/payments.md#native-tournament-checkout)
is disabled by default. Keep the web handoff configured. Native returns
still need sandbox, wallet and physical device verification.

Run `pnpm build:native` from the repository root to export the same iOS
and Android bundles as CI. Verify device behavior and Sentry capture
separately and record those checks in
[delivery status](../../docs/delivery-status.md).
