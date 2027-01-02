# Error monitoring

Web browser/SSR and native Sentry wiring is merged into `main` and inert
until DSNs are configured. Convex exception reporting is a separate
deployment integration. Code availability does not establish that any of
these environments is sending errors.

As of the 2026-10-28 documentation audit, a run of
`scripts/setup-error-monitoring.sh` for projects/DSNs had been reported, but
no environment-specific event receipt or source-map check was recorded. The
recorded Convex blocker was its Pro integration requirement; the audit did
not inspect the current team plan or dashboard configuration. See
[delivery status](delivery-status.md).

The setup script walks through projects, DSNs, source-map credentials, and
dashboard integrations. Completing that walkthrough is configuration work;
the verification steps below establish whether capture works.

## Web (`apps/web`) — `@sentry/tanstackstart-react`

Configured by `VITE_SENTRY_DSN` (build-time, same handling as
`VITE_CONVEX_URL`). Without it every piece below is a no-op. Production builds
do not start reporting yet, even with it set, as explained below.

- `src/instrument.client.ts` / `src/instrument.server.ts` — `Sentry.init`
  for the browser and the SSR server. Loaded first by the custom entries
  `src/client.tsx` and `src/server.ts`; the server entry also wraps the
  request handler with `wrapFetchWithSentry`. Both mask `?invite=` codes in
  every error, breadcrumb and trace (`src/lib/redact-invite-codes.ts`),
  because the code admits its holder to a private event.
- `src/lib/sentry-data-collection.ts` — what both runtimes may collect. See
  [what web reports contain](#what-web-reports-contain).
- `src/start.ts` — `sentryGlobalRequestMiddleware` (before Clerk, so auth
  failures are captured too) and `sentryGlobalFunctionMiddleware` for server
  functions.
- `src/router.tsx` — the default error component reports render/loader
  errors via `captureException`; browser-side navigation tracing comes from
  `tanstackRouterBrowserTracingIntegration`.
- `vite.config.ts` — the Sentry build plugin (source-map upload) activates
  only when `SENTRY_AUTH_TOKEN` is set, alongside `SENTRY_ORG` and
  `SENTRY_PROJECT`; a build without credentials is a plain build. With the
  token set, the config refuses to load unless org/project look like Sentry
  URL slugs (or a numeric project ID), and an upload failure fails the build
  instead of being logged and ignored. Pasting the DSN or the token into
  `SENTRY_PROJECT` / `SENTRY_ORG` is the usual mistake. The plugin removes the
  source maps it generated from the build output after uploading them.

**Production builds do not start web reporting yet.** `apps/web/package.json`
sets `"sideEffects": false`, so Vite drops the bare imports of both
`instrument` files even when `VITE_SENTRY_DSN` is set. Builds with
`@sentry/tanstackstart-react` 10.69.0 and 11.29.0 both do this. Keeping them
adds about 64 kB to entry JS, which puts both it and all client code slightly
over [their limits](performance.md#sentry-11-merged-with-main-at-30579f87-on-2026-12-30). Once
`instrument.server.ts` is kept, Sentry 11's plugin also loads it at startup in
Vercel builds that upload source maps. Fix this before running the checks under
[deployment verification](#deployment-verification-still-to-record).

### What web reports contain

Sentry 11 collects client IP addresses, cookies, request and response bodies,
database values and AI prompts by default. The shared settings turn those off,
along with URL queries and fragments. Queries can carry emails, and an
invitation link carries its reference in the fragment. Sentry replaces header
values with `[Filtered]` when the name matches the settings' deny list or its
own list of credentials. The deny list covers the usual client address
headers, names containing `-user`, and `referer`. Any other header is sent, so
add new private ones to the list.

Reports still contain error text, console output, other headers and URL paths.
Join codes and staff invitation links are part of the path. Mark private
controls with `data-sentry-block` for breadcrumbs and `data-sentry-element`
for performance traces. Sentry reports the slowest interaction separately,
with the control's `aria-label` or `title`, and `data-sentry-block` does not
hide those. The shared `beforeSendSpan` in `src/lib/redact-invite-codes.ts`
masks invite codes in them. Without it these reports would also carry the page
URL.

Both runtimes set `traceLifecycle: 'static'` to keep Sentry 10's tracing. Each
page load, navigation or server request sends one transaction. Redirects and
401 to 404 responses send none from the server. Browser requests and layout
shifts after a page's transaction ends are not traced. Sentry 11's default,
streaming, would report all of these. Sentry plans to remove the static mode in
a later major version, so review what streaming sends before that upgrade. With
static mode, a `beforeSendSpan` callback must be wrapped in
`Sentry.withStaticSpan`, or Sentry ignores it and invite codes are no longer
masked in interaction reports.

As in Sentry 10, Sentry adds no stack to messages or captured strings. The
server now drops an error that repeats the one before it, even from another
request, so event counts understate an outage. When an upgrade adds a
collection category, typecheck fails until the shared settings decide it.

## Native (`apps/native`) — `@sentry/react-native`

Enabled by `EXPO_PUBLIC_SENTRY_DSN`.

- `src/app/_layout.tsx` — `Sentry.init` before the root layout renders;
  the layout export is wrapped with `Sentry.wrap` when a DSN is present.
  It sends every error and 10% of performance traces.
- The SDK stays on Sentry 10 while web is on Sentry 11, so the bundle has
  extra copies of `@sentry/conventions`. On January 2, 2027 the latest
  release, 8.41.0, still depended on `@sentry/core` 10.78.2. Check again when
  upgrading.
- `metro.config.js` — built on `getSentryExpoConfig` (a superset of Expo's
  default config) so bundles carry the debug IDs symbolication needs.
- `app.config.ts` — the `@sentry/react-native` config plugin handles native-build
  source-map/dSYM upload, reading `SENTRY_ORG` / `SENTRY_PROJECT` /
  `SENTRY_AUTH_TOKEN` from the build environment. Prebuild disables automatic
  uploads when `SENTRY_PROJECT` is absent. Set the org and project as plain
  text in EAS. With `SENTRY_PROJECT` set, a missing token fails release
  builds. Regenerate local native projects after changing whether
  `SENTRY_PROJECT` is set. [EAS updates](testflight.md#update-an-installed-beta)
  don't upload source maps. After publishing one, run
  `pnpm exec sentry-expo-upload-sourcemaps dist` from `apps/native` with all
  three variables in `.env.local`. Verify JS and native-crash capture in a
  development or EAS build. This app requires Clerk's native modules as well
  and cannot run in Expo Go; see the
  [native README](../apps/native/README.md).

## Convex (`packages/backend`) — dashboard integration

Convex reports function exceptions to Sentry through a per-deployment
dashboard integration (Deployment Settings → Integrations → Exception
Reporting): paste a DSN from a Node.js-platform Sentry project. There is no
code side — Convex tags events with function name/type, request ID,
deployment, and the caller's identity automatically. **Requires Convex
Pro**; until the team is on Pro, Convex errors are visible only in the
dashboard logs page.

## Environment variables

| Variable                       | Where                                    | Purpose                                                                         |
| ------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------- |
| `VITE_SENTRY_DSN`              | `apps/web/.env.local`, Vercel            | web reporting (client + SSR)                                                    |
| `EXPO_PUBLIC_SENTRY_DSN`       | `apps/native/.env.local`, EAS            | native reporting                                                                |
| `SENTRY_ORG`, `SENTRY_PROJECT` | both `.env.local`s, Vercel, EAS          | source-map upload target (URL slugs, e.g. `my-org` / `my-org-web`; not the DSN) |
| `SENTRY_AUTH_TOKEN`            | both `.env.local`s (secret), Vercel, EAS | source-map upload auth                                                          |

DSNs are optional: without them, the apps build and run with reporting
disabled. Source-map upload credentials are separate from event capture.

## Deployment verification still to record

- Web browser: trigger a controlled exception on the intended deployment,
  confirm the event arrives in the expected project/environment, and check
  that its stack resolves to the source file and line for the deployed SHA.
- Web SSR: exercise a controlled server failure and confirm a separate
  server event with readable source locations. A browser event does not
  verify server instrumentation.
- Native: use a dev or release build on a named OS/device; verify JS capture
  and native crash reporting separately, including symbolication for that
  build. A Metro export does not run either path.
- Convex: after enabling the integration on the target deployment, trigger
  a controlled function exception and confirm its event and function/request
  metadata in the backend Sentry project.

Use a test environment for deliberate failures and remove temporary probes.
Record the deployment/build, revision, date, outcome, and issue reference in
[delivery status](delivery-status.md). Keep each surface open in roadmap
section 0 until its own check passes.
