# Convex 1.52 pilot checks

## Workspace and recovery

On December 19, 2026, revision `159d5357b826f40b1a6659cc36eb83f32e0b8950`
included the Vite and Android changes at `7602204a` and `d7c1866f`.
Node 24.24.0 and pnpm 11.9.0 installed the frozen lockfile with lifecycle
scripts disabled. Convex moved from 1.42.0 to 1.52.0 across the catalog
and core peer. Its Node WebSocket dependency moved from 8.21.0 to 8.23.1.
The existing `ws` versions remain for other consumers. The set of package
names did not change. See [GHSA-qw8j-4xj7-6f28](https://github.com/advisories/GHSA-qw8j-4xj7-6f28)
for the reason for this update.

- `pnpm check:deps` passed. Native, web, core and backend resolved the
  same files for Convex, React, React DOM and React Native. Expo autolinking
  verification passed for iOS and Android. Expo 56.0.23, React 19.2.3,
  React Native 0.85.3 and the Clerk Expo 3.4.6 patch stayed in place.
- The focused player, registration and transport checks passed 51 backend,
  65 core, 89 native and 4 web tests.
- The [combined rehearsal](rehearsals.md#combined-local-rehearsal) used
  `precompiled-2026-12-17-eff3605` on loopback. Replay in a second empty
  instance matched 47 match records across eight rounds. Both instances
  reported cleanup.
- `pnpm check:performance` passed in 52 seconds, including offline SSR
  and both Hermes exports. `VITEST_MAX_WORKERS=2 pnpm check` passed in
  337 seconds with the original timeouts, six budget tests and 2,877
  workspace tests. Both exported bundles contained `1.52.0`,
  `Convex-Client` and `/api/mutation`. Neither contained the audit
  scheme, relay address or control path.

## Player reconnect

The [socket audit](native-socket-audit.md#repeat-the-check) used a fresh
four-player event for each device. Convex 1.52 still sends the
`Convex-Client` header on HTTP mutation POSTs to `/api/mutation`. The
Android build used this exact path on the loopback origin at port 49903.
Both runs observed `tournaments/player:getMyCurrentMatch` and
`tournaments/player:reportMyMatchResult` and passed `verify`.

| Virtual device and client                              | Preflight reads | Mutation POSTs | Accepted | Realtime writes | Control POSTs |
| ------------------------------------------------------ | --------------: | -------------: | -------: | --------------: | ------------: |
| iPhone 17 Pro, iOS 26.5, existing Layout Audit         |               2 |              1 |        1 |               0 |             2 |
| PaperPairings_API_36, Android 16, rebuilt Socket Audit |               2 |              1 |        1 |               0 |             3 |

On both devices the opponent and score controls disappeared offline.
History stayed empty while the relay held server frames. The drop dialog
closed and stayed closed. The interrupted preflight sent no mutation.
The 1–0 draft and warning returned with Player2. With round two published,
the old table remained marked **Last seen** until the live
read showed Player4, cleared the warning and reset both scores. After
the relay discarded the successful report response, the match was
complete while disconnected. Reconnecting showed **You win 2–0** and
**Reported by you**. All four standings rows disappeared offline and
returned without a replay.

Only the unrelated Android control retried its lost reply. The arm64
debug APK SHA-256 was
`6b1ea9a1c52cbd7383293d0739998b702340a67119e2bf78b732ce64191c101d`.
Expo prebuild recommended newer Expo and React Native versions and kept
the locked versions. The iOS client binary's source revision is unknown.
These foreground tests used synthetic identities and a standalone app.
They do not cover production binaries, physical devices, backgrounding,
hosted deployments or real providers.

## Refreshing Convex instructions

Run `pnpm --filter @paper-pairings/backend exec convex ai-files install`.
Convex 1.52 ships docs under `node_modules/convex/docs` and retires
unmodified generated guidelines. The local note in the tracked
[guidelines](../packages/backend/convex/_generated/ai/guidelines.md)
preserves the repository's rules. With the existing empty skill agent
list, the initial refresh wrote ignored backend instruction files and
changed only `guidelinesHash` to null in tracked state. A second run
left the tracked guidelines and state byte-identical. Neither run
refreshed the separately tracked skills or their lockfile.

## Dev-only E2E selectors

The separate compatibility change at
`0ea8ecc3be7cbb62efd6ccafce54f45d57ba095c` clears
`CONVEX_DEPLOY_CONFIG` and `VERCEL_OIDC_TOKEN` in the
[web](../apps/web/e2e/dev-deployment.ts) and
[native](../apps/native/e2e/run.mjs) CLI environments. Convex can
otherwise use them to obtain a deploy key before resolving
`CONVEX_DEPLOYMENT`. Set both to empty strings so dotenv cannot
restore them from project files.

A temporary in-memory check used the wrappers and the installed CLI's
environment loading and selection functions. It substituted synthetic
files, process environments, command execution and the OIDC exchange.
Before the change both runners reached the mocked exchange. Afterward
both selected `dev:synthetic-1` with competing shell and file values
and with competing file values alone. Both rejected a production selector
and an app URL mismatch. Native also refused a non-development Clerk issuer
before seeding. No real environment files, credentials or provider calls
were involved. Web type checking, targeted ESLint, native script syntax
and formatting passed. The full suite and device runs above predate
this E2E-only change.
