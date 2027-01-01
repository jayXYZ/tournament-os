# Environment variables

The web and native apps each have a committed `.env.example`. Convex writes
its local deployment settings when you first link the backend.
`.env.local` files are gitignored and hold real values.

Use this guide to configure each environment. Check [delivery records](delivery-status.md)
for the workflows verified on a particular deployment.

The [delivery outbox](outbox.md) supports synthetic capture. Invitation email
defaults to off. See [invitation delivery](invitation-email.md) for the
Convex-only sender, receipt and sign-in configuration.

## Web app (`apps/web`)

Local: copy `apps/web/.env.example` to `apps/web/.env.local`.
Production: set in the Vercel project (except `VITE_CONVEX_URL`, see below).

| Variable                                                                                                                                   | Required    | Purpose                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_CONVEX_URL`                                                                                                                          | yes         | Convex deployment URL. Local: from `packages/backend/.env.local` after `pnpm dev:backend`. Production: injected by `convex deploy --cmd-url-env-var-name VITE_CONVEX_URL` in `apps/web/vercel.json` — do not set it manually in Vercel. |
| `VITE_WEB_APP_ORIGIN`                                                                                                                      | for sharing | Stable HTTPS origin for join links and QR codes, e.g. `https://events.example.com`. Use the same site as Convex `WEB_APP_ORIGIN` for that database.                                                                                     |
| `VITE_CLERK_PUBLISHABLE_KEY`                                                                                                               | yes         | Clerk publishable key, read implicitly by the Clerk SDK. Same Clerk app as native.                                                                                                                                                      |
| `CLERK_SECRET_KEY`                                                                                                                         | yes         | Clerk secret key for SSR/server functions. Server-only; never expose with a `VITE_` prefix.                                                                                                                                             |
| `VITE_CLERK_SIGN_IN_URL`, `VITE_CLERK_SIGN_UP_URL`, `VITE_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`, `VITE_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | no          | Clerk routing, read implicitly by the Clerk SDK (`/sign-in`, `/sign-up`, `/`, `/`).                                                                                                                                                     |
| `VITE_SENTRY_DSN`                                                                                                                          | no          | Web error reporting. Production builds do not start it yet; see [error-monitoring.md](./error-monitoring.md).                                                                                                                           |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`                                                                                        | no          | Build-time source-map upload; upload activates only when `SENTRY_AUTH_TOKEN` is set. Org/project are the Sentry URL slugs (not the DSN or token); the build fails fast on other values.                                                 |

Set the join origin at build time, including for preview builds. The target
must serve the same events. Omit paths, credentials, query strings and
fragments. A missing or invalid origin disables sharing and QR printing.
Only a loopback development server can use its own address when unset.

Tournaments and conventions require an IANA `timeZone`. Reset and reseed
pre-production databases containing either kind of event without that
field before applying this schema. Also reset any with a convention event in
a different zone from its convention. No migration is provided.

In event creation or settings, choose a saved venue or **Add a new venue**.
Saving the event adds the new address and zone to the organization's list.
For a correction, add a new venue and select it on each affected event.
Earlier events retain their snapshots. A child starts with the convention's
venue. The venue sets the time zone, shown below the start. A new venue asks
for its zone once. With **No venue**, a standalone event uses the browser
zone. Choose **Change** below the start to override it. API calls without a
venue or zone default to UTC on standalone creation. For a new child, omit
`venue` to inherit or send `null` to opt out. A child always uses its
convention's zone, so a saved venue must be in that zone. Always pair wall
times with their zone before submitting epoch milliseconds.

To repeat a tournament, open its organizer overview and choose **Copy
event**. The date defaults to one week later. A warning flags past starts
in the event zone and still allows a draft. Choose a different day
if the local start would be skipped or repeated. Changing the date resets
deadline suggestions. Review, edit or clear each one before choosing
**Create draft**. A blank decklist deadline accepts submissions until play
starts. A blank refund deadline uses the normal start cutoff. If the source
settings change during review, reopen the dialog.

Check the new draft's details for old dates or pasted links before
publishing. Use the new public code and generate a new invite link when
needed. Paid copies require an organization ready for payouts. A child
copy keeps its convention and its own venue. A closed convention cannot
accept a new child.

Use **City** on the schedule with format and start date. Enter the entire
city name. A location search includes places with the same city name across
regions. Check the full address before travelling. Continue through short
or empty pages while **Load more events** is available.

## Native app (`apps/native`)

Local: copy `apps/native/.env.example` to `apps/native/.env.local`.
Release builds: set in the EAS build environment. [TestFlight](testflight.md)
uses the **preview** environment with production APNs signing. The release
project is linked in `apps/native/app.json`. Set `EXPO_PUBLIC_EAS_PROJECT_ID`
only to select a separate development project. The EAS worker supplies
`EAS_BUILD_PROJECT_ID` automatically.

| Variable                                            | Required | Purpose                                                                                                                                                                 |
| --------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_CONVEX_URL`                            | yes      | Same Convex deployment URL as the web app's `VITE_CONVEX_URL`.                                                                                                          |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`                 | yes      | Publishable key from the same Clerk app as web.                                                                                                                         |
| `EXPO_PUBLIC_SENTRY_DSN`                            | no       | Enables native error reporting; see [error-monitoring.md](./error-monitoring.md).                                                                                       |
| `EXPO_PUBLIC_WEB_ORIGIN`                            | no       | Web app origin (e.g. `https://example.com`) for the pages the app hands off to the web: paying an entry fee and a convention's page. Unset, those buttons are left out. |
| `EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT`                 | no       | Leave unset. Only `sandbox` shows the [native tournament checkout](payments.md#native-tournament-checkout) in iOS and Android builds.                                   |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | no       | Build-time source-map/dSYM upload via the Sentry Expo plugin. Org/project are the Sentry URL slugs (not the DSN or token).                                              |

## Convex deployment (`packages/backend`)

These live on the Convex deployment itself, not in a local file: set them with
`pnpm --filter @paper-pairings/backend exec convex env set <NAME> <value>` from
the repo root (or in the Convex dashboard). They are declared with types in `convex/convex.config.ts` via
`defineApp({ env })`, so a deploy fails fast if a required variable is missing,
and functions read them through the typed `env` object from
`convex/_generated/server` instead of `process.env`.

| Variable                        | Required   | Purpose                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLERK_JWT_ISSUER_DOMAIN`       | yes        | Clerk JWT issuer URL (e.g. `https://<slug>.clerk.accounts.dev`), consumed by `convex/auth.config.ts`. Without it, every request is anonymous.                                                                                                                                                                                                                                                                  |
| `PROFILE_RESULTS_CURSOR_KEY`    | production | Secret encrypting profile-results pagination cursors. Dev/test deployments fall back to a source-baked constant (`convex/model/playerResults.ts`); production must set a real random secret.                                                                                                                                                                                                                   |
| `STRIPE_SECRET_KEY`             | payments   | Stripe API key for the platform account — use a [restricted key](https://docs.stripe.com/keys/restricted-api-keys) (`rk_…`) scoped to Connect accounts, Checkout Sessions, PaymentIntents (write), Charges and Refunds, and Transfers. Verify [charge fee expansion](payments.md#provider-rehearsal-still-required). Payment functions refuse with "Payments are not configured" when unset.                   |
| `STRIPE_WEBHOOK_SECRET`         | payments   | Signing secret for the Stripe snapshot webhook endpoint (`<deployment>.convex.site/stripe/events`). Dev: from `stripe listen --forward-to <dev-deployment>.convex.site/stripe/events`. Production: from the endpoint registered in the Stripe dashboard, subscribed to the snapshot events listed in [payments.md](./payments.md) (`refund.created` included; see [refund-recovery.md](./refund-recovery.md)). |
| `STRIPE_ACCOUNT_WEBHOOK_SECRET` | no         | Signing secret for the v2 thin-event destination (`<deployment>.convex.site/stripe/account-events`) that pushes connected-account capability changes. Dev: from `stripe listen --events … --forward-to …`. Unset, the capability snapshot refreshes only on onboarding return and manual refresh.                                                                                                              |
| `WEB_APP_ORIGIN`                | as needed  | Required for payments and invitations. Web app origin (e.g. `https://example.com`) used to build invitation links and Stripe redirect URLs — Connect onboarding return/refresh and Checkout success/cancel. Stripe requires HTTPS for Account Link URLs even in test mode, so local onboarding needs an HTTPS tunnel or a deployed preview.                                                                    |
| `ORGANIZATION_REVIEW_EMAIL`     | production | Address that receives a notice for each organization name awaiting [review](organization-review.md#notification). Needs `RESEND_API_KEY` and `INVITATION_MAIL_FROM`. Unset, check the queue yourself.                                                                                                                                                                                                          |
| `NATIVE_ENTRY_CHECKOUT`         | no         | Leave unset. Only `sandbox` accepts app returns with test keys. This is independent of the native build switch.                                                                                                                                                                                                                                                                                                |
| `PLATFORM_FEE_PERCENT`          | no         | Platform's cut as a percentage of the entry fee (default `5`). Feeds the fee math in `@paper-pairings/shared/payment-fees`; orders snapshot their breakdown at creation, so changes never reprice open orders.                                                                                                                                                                                                 |
| `STRIPE_FEE_PERCENT`            | no         | Estimated Stripe processing fee as a percentage (default `2.9`); part of the same snapshotted fee math.                                                                                                                                                                                                                                                                                                        |
| `STRIPE_FEE_FIXED_CENTS`        | no         | Estimated Stripe fixed fee per charge, in cents (default `30`); part of the same snapshotted fee math.                                                                                                                                                                                                                                                                                                         |

`packages/backend/.env.local` (`CONVEX_DEPLOYMENT`, `VITE_CONVEX_URL`, …) is
written by `pnpm dev:backend` when linking a dev deployment; it is machine-local
state, not part of the contract.

Production Vercel builds additionally need `CONVEX_DEPLOY_KEY` in the Vercel
project so the build command in `apps/web/vercel.json` can run `convex deploy`.
Select **TanStack Start** with `apps/web` as the root directory and include
files outside that directory for the pnpm workspace. Keep the build command
from `vercel.json` and leave the output directory override off. Vercel checks
for both `@tanstack/react-start` and `@tanstack/router-plugin` in the web
manifest. Keep preview and production credentials scoped to their targets.

With Vercel's system environment variables enabled, `VERCEL=1` activates
Nitro. Run `VERCEL=1 pnpm build:web` from the repository root to build the
function and static assets in `apps/web/.vercel/output` without deploying
Convex. A regular `pnpm build:web` keeps the `dist` layout used by `pnpm start`
and the performance checks. Verify sign-in and data access on the deployed URL.

### Clerk on a `vercel.app` domain

A production Clerk instance normally needs a `clerk.<domain>` DNS record, which
a `*.vercel.app` domain can't have. On production deployments, Clerk's SDK uses
`/__clerk` on the app's own origin instead, and `apps/web/src/server.ts`
forwards that path to Clerk. Preview deployments need development Clerk keys.
With live keys, a preview looks for Clerk's script on the missing `clerk.*`
host. Production also needs:

- The production domain in Clerk with its proxy URL set to
  `https://<project>.vercel.app/__clerk`.
- `CLERK_JWT_ISSUER_DOMAIN` on the production Convex deployment set to that same
  URL.
- Google OAuth credentials in the production Clerk instance. Clerk's shared
  credentials only work in development. Copy the redirect URI from Clerk's
  Google connection settings into the Google OAuth client.

Adding a custom domain in Vercel can make it the project's production URL. Pages
then stop loading Clerk's script from `/__clerk`. Plan to switch everything
together: change the domain in Clerk, update the publishable key, the Convex
issuer and Google's redirect URI, then redeploy. The publishable key is built
into the bundle, so changing it in Vercel does nothing until then.

## Stripe browser tests

For [sandbox E2E](../apps/web/e2e/README.md#stripe-sandbox), set
`STRIPE_E2E_ACCOUNT_ID` to the platform sandbox account ID and
`STRIPE_E2E_ORGANIZATION_ID` to the payouts-ready Convex organization ID
in the shell or `apps/web/.env.local`. Leave both unset for normal development.
The Playwright worker reads the Stripe test key and webhook signing secret
from the selected Convex dev deployment. Use `STRIPE_E2E_MANUAL=1` to
enter test cards yourself.

## Native E2E runner (`apps/native/e2e/run.mjs`)

Developer-machine settings, not part of any deployment's contract. The
runner reads its deployment selector (`CONVEX_DEPLOYMENT`, which must be
`dev:…`) and that deployment's URL (`VITE_CONVEX_URL`) from
`packages/backend/.env.local`; `CLERK_SECRET_KEY` (a development-instance
key) from the shell, then `apps/web/.env.local`; and `EXPO_PUBLIC_CONVEX_URL`
and `EXPO_PUBLIC_WEB_ORIGIN` from the shell, then `apps/native/.env.local`.
It refuses to run unless `EXPO_PUBLIC_CONVEX_URL` names the host of that
`VITE_CONVEX_URL` (or `<name>.convex.cloud` when the URL is absent) — the
deployment it is about to seed. A Metro started from a shell that exports a
different URL is not caught, so keep the URL in `.env.local` only. Optional
shell settings: `E2E_DEVICE` picks a booted simulator by UDID,
`E2E_METRO_URL` overrides `http://127.0.0.1:8081`, `MAESTRO_BIN` names a
Maestro binary other than `~/.maestro/bin/maestro`, and `JAVA_HOME` a JDK
other than one under `~/.maestro/jdk/`. Usage and prerequisites:
`apps/native/README.md`, "Device E2E (Maestro)".

Two more settings serve [CI](native-e2e-ci.md), which has no Convex login.
`E2E_CONVEX_DEPLOY_KEY` replaces that login for the Convex CLI. The runner
accepts it only if it is the key of the `dev:` deployment above, and it still
ignores `CONVEX_DEPLOY_KEY`. `E2E_JUNIT_REPORT` is a path for Maestro's JUnit
report. Treat that file as private, because failure messages can quote codes.

## Native push (F16)

The default is capture. No provider is needed for the web app, Player View,
or the [outbox rehearsal](outbox.md). Use separate Expo projects and
Convex deployments for development and release.

| Location      | Variable                       | Purpose                                                                             |
| ------------- | ------------------------------ | ----------------------------------------------------------------------------------- |
| Native build  | `EXPO_PUBLIC_EAS_PROJECT_ID`   | EAS project UUID for Expo token registration                                        |
| Native build  | `EXPO_PUBLIC_PUSH_ENVIRONMENT` | `development` (default) or `production`                                             |
| Android build | `GOOGLE_SERVICES_FILE`         | Path to the Firebase project's google-services.json for com.paperpairings.app       |
| Convex only   | `PUSH_ENVIRONMENT`             | Enable only the matching native environment                                         |
| Convex only   | `EXPO_ACCESS_TOKEN`            | Bearer token for Expo's enhanced push security. Keep it out of app config and logs. |

Follow [Expo SDK 58 notifications](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/)
and [credential setup](https://docs.expo.dev/push-notifications/push-notifications-setup/).
Enable push for the iOS App ID, provision APNs and rebuild with the push
entitlement. The notifications plugin uses the build's push environment
for `aps-environment`. Verify the signed app and provisioning profile match
before release. Configure FCM v1 credentials in EAS for Android. Enable
enhanced push security on the Expo project. Use signed development builds
on physical phones. Rebuild after adding the plugin or changing native
configuration. Convention handoff uses `EXPO_PUBLIC_WEB_ORIGIN`.

Only set **both** Convex variables after staging checks. Removing either
stops new external handoffs. Existing accepted previews cannot be recalled.
The server batches up to 16 devices per push request. Validate the one-minute
budget with realistic scheduler latency before enabling a large event.
An older deployment with F13 deliveries/attempts needs a pre-production
reset for the new required delivery fields. Do not migrate fixtures.
