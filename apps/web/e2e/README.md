# Browser E2E tests

The main Playwright suite drives the web app in Chromium against the cloud
dev Convex deployment. The [broadcast rehearsal](#local-broadcast-rehearsal)
uses a disposable local backend.

For the **isolated responsive suite**, run
`pnpm --filter @paper-pairings/web test:layout` instead. It uses Chromium
and WebKit with synthetic data and in-memory request handling. See the
[setup and coverage](../../../docs/design/web-safe-areas.md).

## Local broadcast rehearsal

From the repository root, install Playwright Chromium and point
`FIELD_BACKEND` to the local Convex backend executable used by the
[field-size checks](../../../docs/performance.md).

```sh
FIELD_BACKEND=/absolute/path/to/convex-local-backend pnpm test:e2e broadcast
```

This explicit test filter selects a separate Playwright project. It serves
in-memory production-mode builds of the app routes and OBS client and
runs the checkout's functions on a disposable loopback database. The test
uses temporary signed identities in place of Clerk and a synthetic event.
No shared deployment or saved login is needed. The browser receives only
viewer tokens. Keep tracing, video and screenshots off to protect URLs.

The producer and helper use different accounts and browser contexts. The
helper claims a visiting Coverage assignment through the staff code flow.
The test tracks two tables through their official results on one OBS URL.
It also covers a second device, lost responses, network gaps, desk
takeover, consent withdrawal, score corrections and URL rotation. After
a Clear during an outage, the source must receive a fresh blank graphic
before the next Take. During a second outage, the desk changes a life
total. The source must recover the match and updated score on its own.

To measure the local control path, prefix the command with
`PP_BROADCAST_SAMPLES=1`. This adds 100 separate clicks, checks one HTTP
submission per click, distinct acknowledgements, consecutive revisions
and the matching graphic, and reports the time to the second animation
frame after the text changes. The test requires at least 95 of 100 within
one second. This is a single-workstation browser measurement. Use the
[crew rehearsal](../../../docs/broadcast.md#rehearse-the-show) for actual
sign-in, devices, OBS and camera timing.

## Running the cloud suite

```sh
pnpm test:e2e          # from the repo root or apps/web
```

The config starts `vite dev` on port 3000 if it isn't already running. If
backend code changed since the Convex dev process last pushed, run
`pnpm dev:backend` (or `pnpm --filter @paper-pairings/backend exec convex dev --once`
from the repo root) first so the
deployment matches the working tree.

Requirements:

- `apps/web/.env.local` with `VITE_CONVEX_URL` and Clerk development keys
  `VITE_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`
- `packages/backend/.env.local` with `CONVEX_DEPLOYMENT=dev:…` matching
  the web URL
- Convex CLI access to that dev deployment for the two-staff spec
- Chromium installed for Playwright (`pnpm exec playwright install chromium`)

## How auth works

Before requesting a ticket or creating an account, the signed-out browser
must connect to the configured Convex dev deployment and load the expected
Clerk development instance. This also checks a reused Vite server.

Sign-in is Google OAuth only, which can't be automated headlessly. The
`auth.setup.ts` project instead uses the Clerk Backend API to find or create
the `e2e-organizer@example.com` user, mints a sign-in ticket, activates the
session through `window.Clerk`, and saves the browser storage state to
`e2e/.auth/organizer.json` (gitignored) for the test projects.

## Card catalog and browser restart

Run this suite separately from the root with a current dev catalog. Check
`pnpm cards:status` first. An absent or delayed feed exercises the
[review fallback](../../../docs/decklist-legality.md#refresh-and-fallback)
instead of the enforcement expected here. The suite starts its own Vite
server on port 3128 with tracing off and never refreshes the catalog.
Both cases require the matching web and backend environment files above.
Avoid the Thursday 12:00 UTC refresh window since a release change can
invalidate an in-progress check.

```sh
pnpm --filter @paper-pairings/web exec playwright test --config playwright.catalog.config.ts
```

- Append `restart` to run only the signed-out check. It opens the free
  checker in a temporary Chromium profile, counts Convex query subscriptions
  and verifies the decoded IndexedDB record against the requested SHA-256.
  After closing Chromium, it launches a new process with that profile.
  The same legal and illegal previews must work with fresh metadata and no
  second preview query. The test removes the profile on exit.
- Append `standard` for the authenticated check. It needs dev CLI access,
  uses separate organizer and enrolled-player test sessions, and leaves
  one new free, unlisted test event open for inspection. It checks an
  unresolved name, a refused submission, a legal save and a reasoned staff
  correction. A read-only audit query verifies both saved revisions and
  the catalog version. Expect a `DECKLIST_REFUSED` error for Black Lotus.
  The test blocks single-name autocomplete during the correction.

The organizer and player accounts share limits with other browser runs.
Avoid concurrent use and let the [buckets](../../../docs/rate-limiting.md)
refill before retrying a rate-limited account. Keep tracing off for ticket
sign-in. Neither case uses the default suite's stored sessions.

## Two staff advancing play

Run `pnpm test:e2e organizer-two-staff` from the root. If Vite is already
on port 3000, check its revision first. Organizer setup and this spec
disable tracing to avoid recording sign-in tickets.

The organizer must be an active Owner of **E2E Test Organization**.
On first use the test uses the Convex CLI to check that
`INVITATION_MAIL_MODE` is unset before creating an in-app Staff invitation
for `e2e-scorekeeper@example.com`. It signs that account in with its own
Clerk ticket in an empty browser context. Each run checks active Staff membership.
If mail is configured, use an existing membership or a separate dev deployment
with mail disabled.

Each case creates a free four-player test event with two fixed Swiss rounds.
The owner advances while the scorekeeper holds the button or reviews the
same action. The spec checks publish → timer in round one, generate → publish
between rounds and complete round → finish at the end. It observes outgoing
Convex mutations and reloads the owner's board before and after each retry.
A read-only Convex query checks the order of the saved actions, who performed
each one and the standings count per round. Both finished events remain
available for inspection.

## Free registration approval

Run `pnpm test:e2e free-approval --trace off` from the root. The spec
uses a separate empty browser context and a development sign-in ticket
for each synthetic applicant. It inherits the organizer's Vite origin.
Keep tracing off to avoid recording tickets. Run one suite at a time per
checkout to avoid overwriting organizer state.

To reproduce the isolated development run, save this temporary config as
`apps/web/.cache/playwright.approval.local.ts` (create the directory if
needed). It refuses to reuse an existing server on port 4387.

```ts
import config from '../playwright.config'
const baseURL = 'http://localhost:4387'
export default {
  ...config,
  testDir: '../e2e',
  use: { ...config.use, baseURL, actionTimeout: 25000 },
  webServer: {
    command: 'cd .. && pnpm dev --port 4387 --strictPort',
    url: baseURL,
    timeout: 120000,
  },
}
```

From the root, run
`pnpm test:e2e free-approval --config .cache/playwright.approval.local.ts --trace off --max-failures=1`.
Remove the temporary config after the run, before linting.

Each case creates a free two-seat test event, enables approval in Settings
and opens registration. The organizer reviews named rows while the players
keep the event open. One case fills the event with an approved player and
a generated guest, checks that promotion is unavailable, then cancels the
player's seat and promotes the waitlisted applicant manually. The other
checks withdrawal and reapplication, then verifies that rejection survives
reload and only organizer approval admits the declined player.
Teardown cancels each event.

## Coverage

- `free-approval.spec.ts` — [free applications and organizer decisions](#free-registration-approval)
  including waitlisting, capacity, manual promotion and rejection reversal.
- `organizer-two-staff.spec.ts` — [concurrent holds and reviews](#two-staff-advancing-play)
  with separate Owner and Staff sessions.
- `organizer-happy-path.spec.ts` — create → publish → register → pair →
  report → complete, with real result entry each round.
- `organizer-corrections.spec.ts` — active-round result correction (and its
  audit-trail entry), a pairing rewind that reopens the previous round, and
  an organizer drop that produces a bye round and a "Dropped" standings row.
- `organizer-adjudication.spec.ts` — award a forfeit and a no-show, correct
  the result without reinstating the absent player, and disqualify a player
  with an open match. Check the original and corrected journal entries,
  named roster statuses and each final placement. Run both cases with
  `pnpm test:e2e organizer-adjudication --trace off`.
- `organizer-mid-round-drop.spec.ts` — a drop during an unreported match
  concedes it to the opponent immediately (required-wins–0, typed
  `match_conceded` audit event) and the round completes off the concession.
- `invite-links.spec.ts` — the `/join/<code>` route for both kinds of code:
  a public event's join link and QR dialog (no code during setup or after
  registration closes, and none admitting strangers once the event goes
  private), and a private event's invite link through the `?invite` param,
  with the QR dialog and the Regenerate and Disable confirmations.
- `enrollment-claim.spec.ts` — an organizer enrolls a player by email; the
  player opening the event page signed in is already registered (the
  root-level sign-in runs the Claim), and the roster shows the account's
  name in place of "Awaiting player details".
- `public-event-results.spec.ts` — a signed-out visitor's open event page
  while the organizer pairs, enters results, and completes a round: a held
  round shows nothing, and each released round, result, and the standings
  arrive without a reload.

This suite is separate from `pnpm check` and the current CI jobs. A passing
run exercises the configured development environment, not automatically the
release deployment. Paid approvals run in the separate [Stripe sandbox](#stripe-sandbox)
suite. Record the tested backend revision with any
deployment verification result.

## Test data

Tests create tournaments marked as test events under the "E2E Test
Organization" workspace. Finished, cancelled and unfinished test tournaments
accumulate in the dev deployment. Pre-production, that's acceptable;
`pnpm db:wipe` resets the deployment whenever wanted.

## Stripe sandbox

Run `pnpm test:e2e:stripe` from the repository root for the separate
[payments suite](../e2e-stripe/payments.spec.ts). It starts Vite on port
3017 and uses Chromium, Clerk development sign-in and a cloud Convex dev
deployment. The default browser suite and `pnpm check` exclude it.

1. Follow the [sandbox setup](../../../docs/payments.md#local-development).
   Keep snapshot deliveries running for the entire suite. Use a dev
   organization whose creator can manage payments and whose connected
   account shows **Payouts ready**. The suite refreshes that status through
   Connect. It does not automate onboarding.
2. In `apps/web/.env.local`, add `STRIPE_E2E_ACCOUNT_ID` (the platform
   sandbox's `acct_…` from Stripe, distinct from the payout recipient) and
   `STRIPE_E2E_ORGANIZATION_ID` (the dev organization's Convex document ID).
   The CLI must have access to the dev deployment in
   `packages/backend/.env.local`. The runner checks that the web URL matches,
   reads the deployment's test key in the Node worker and verifies the
   platform with Stripe before creating any fixtures. Keep all secret keys out of Vite.
   Start with the [platform permissions](../../../docs/payments.md#deployment-setup).
   The sandbox runner must also be able to retrieve the platform account,
   retrieve and expire Checkout Sessions, and list charges, transfers,
   refunds and events. Include Events read access for replay.
3. Run the suite, or select one case with
   `pnpm test:e2e:stripe -g abandoned`. Hosted Checkout may present a
   [challenge or a different form](https://docs.stripe.com/automated-testing).
   Run `STRIPE_E2E_MANUAL=1 pnpm test:e2e:stripe` for a visible browser and
   enter the test card printed for each payment within 150 seconds.

The suite exercises direct and approval-based registrations, decline,
expiration, badge purchase, player refunds, completion transfers and
duplicate webhook handling. It checks the configured success URL and maps
that exact redirect to the local Vite origin to preserve the Clerk session.
It does not test tunnel availability. The first delivery comes from Stripe.
For replay, the runner fetches the same event and signs a second delivery
with the dev endpoint secret.

Organizer operations use `convex run --identity` as the selected dev
organization's creator. Each case creates a regular unlisted event under
that organization because test events cannot charge. Teardown cancels
unfinished events, which can trigger sandbox refunds. Completed payouts,
cancelled events and Stripe test objects remain for inspection.

You can run the suite again immediately. Each worker calls the internal
`devSeed:prepareStripeE2E` mutation after checking the sandbox account and
payout readiness. If the development deployment predates this helper, sync
it once with `pnpm dev:backend`. The helper restores low
[fixture rate limits](../../../docs/rate-limiting.md#testing) before tests
start. Use separate dev deployments for concurrent runs.
