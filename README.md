# Paper Pairings

Monorepo for Paper Pairings — organizer workspaces and event operations for Magic tournaments.

## Workspaces

- `apps/web` — TanStack Start web app (Clerk auth, Convex data). The primary app.
- `apps/native` — Expo player app for iOS and Android only. See the [development build guide](apps/native/README.md).
- `apps/broadcast` — static pages that OBS loads as browser sources. See [running a broadcast](docs/broadcast.md).
- `packages/backend` — Convex backend (schema, functions, generated API) shared by every app.
- `packages/tournament-core` — framework-agnostic tournament/organizer domain logic shared across apps.
- `packages/shared` — pure utilities shared by the backend and clients (match structure, fees, formatting).

## Getting started

Install dependencies from the repo root:

```bash
pnpm install
```

Copy each app's `.env.example` to `.env.local` and fill it in — see
[docs/environment.md](./docs/environment.md) for the full environment
contract, including the variables set on the Convex deployment itself.

Run the web app and the Convex backend together:

```bash
pnpm dev
```

Or individually:

```bash
pnpm dev:frontend   # apps/web (Vite, port 3000)
pnpm dev:backend    # packages/backend (convex dev)
pnpm dev:broadcast  # apps/broadcast (Vite, port 3001)
pnpm dev:native     # apps/native (Metro dev server; needs a dev build first)
```

## Scripts

- `pnpm check` — dependency check + format check + typecheck + lint + test
- `pnpm test` — run every workspace's unit/integration tests
- `pnpm test:e2e` — Playwright browser tests (see `apps/web/e2e/README.md`)
- `pnpm build` — build the web app and export the native bundles
- `pnpm check:performance` — rebuild and check [bundle budgets and signed-out routes](docs/performance.md)
- `pnpm start` — serve the built web app (`apps/web/dist` via srvx on :3000)
- `pnpm lint` — eslint over web, native, and backend
- `pnpm typecheck` — run workspace typecheck scripts; web/native TypeScript
  checks also run through their lint scripts
- `pnpm format` / `pnpm format:check` — prettier over the whole repo
- `pnpm db:wipe` — reset the dev Convex deployment (pre-production; safe)

## Roadmap and verification

See [TODO.md](./TODO.md) for priorities and open work, and
[delivery status](./docs/delivery-status.md) for the distinction between
branch implementation, merge to main, and deployment verification.
Use the [pilot checklist](docs/pilot-device-checks.md) for hardware checks
and [event rehearsals](docs/rehearsals.md) for competitive operations and
communications.

CI runs the performance checks in the production web build and iOS/Android
export jobs alongside `pnpm check`. Browser E2E runs separately against the
configured development backend. Neither builds nor unit tests establish
deployment readiness.

## Reference

- [Native player connectivity and offline limits](docs/native-reconnect.md)
- [Schedule convention events](docs/convention-schedules.md) and
  [invite people to a private convention](docs/convention-invites.md)
- [Approve and waitlist convention badges](docs/convention-badge-approval.md)
- [Add guests to a convention](docs/convention-guests.md)
- [Private organizer favorites](docs/organizer-favorites.md)
- [Import entrants from CSV](docs/entrant-import.md)
- [Export standings for prizes](docs/rehearsals.md#standings-csv)
- [Competitive rules and vocabulary](CONTEXT.md), [decklist checks](docs/decklist-legality.md)
  and [audit policy](docs/audit-policy.md)
- [Dependency advisories and exceptions](docs/dependency-advisories.md)
- [Native Maestro suite in CI](docs/native-e2e-ci.md)
- [Environment](docs/environment.md), [monitoring](docs/error-monitoring.md),
  [rate limits](docs/rate-limiting.md) and [user-facing errors](docs/user-facing-errors.md)
- [Registration-only events and roster downloads](docs/registration-only.md)
- [Payments](docs/payments.md), [refund recovery](docs/refund-recovery.md)
  and [organization archival](docs/organization-archive.md)
- [Qualifier registration fields and deletion](docs/registration-fields.md)
- [Visiting tournament staff](docs/event-staff.md)
- [Running a broadcast in OBS](docs/broadcast.md), [your own overlay page](docs/broadcast-own-page.md) and the [OBS trial](docs/obs-trial.md)
- [Pairing alerts and delivery capture](docs/outbox.md) and [invitation email](docs/invitation-email.md)
- [Web design conventions](docs/design/README.md), [architecture decisions](docs/adr/)
  and [refactor records](docs/refactors/README.md)
