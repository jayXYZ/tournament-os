# Bundle budgets and route checks

On the final integration branch, record `git rev-parse HEAD`, use Node 24
and pnpm 11.9.0, and run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm check:performance
```

The last command runs the same two checks as the [build jobs](../.github/workflows/test.yml).
Use `pnpm perf:web` or `pnpm perf:native` to repeat just one. Each rebuilds
the corresponding app through its normal build script and replaces its local
`dist`. Never deploy these artifacts. The [runner](../scripts/performance/run.mjs)
uses a loopback Convex URL and dummy Clerk values for `clerk.invalid`,
ignores app dotenv files, disables Sentry uploads and isolates Metro's
transform cache. Omitting the URL lets Vite remove most routes. A reused
Metro transform can also retain a previous build's environment.

The runner has no backend, so the server's reads for `/` and the event page
([server-prefetch.ts](../apps/web/src/lib/server-prefetch.ts)) fail and the
HTML sizes below are for pages without events. With a backend, each of those
pages waits up to one second for its public data and includes it in the HTML.

## Local baseline on 2026-12-17

Revision `9f79a2489d274bf2c76337085f8caea30dff69e0`, macOS 27.2.1 arm64,
Node 24.24.0, pnpm 11.9.0. Each pair below is **measured / inclusive limit**.
All sizes are bytes. These are regression thresholds for this build profile.
They do not establish a user-facing performance target.

### Web

| Client assets                  |                   Raw |              Gzip |     Files |
| ------------------------------ | --------------------: | ----------------: | --------: |
| Entry JS                       | 1,133,127 / 1,200,000 | 352,461 / 375,000 |   38 / 44 |
| Entry CSS                      |     182,545 / 195,000 |   29,302 / 32,000 |     1 / 3 |
| Other entry references (fonts) |     153,676 / 170,000 |                 — |         — |
| All client JS and CSS          | 2,539,552 / 2,700,000 | 779,958 / 830,000 | 147 / 165 |
| Tournament finder (`/`)        |       28,738 / 35,000 |   11,491 / 15,000 |   14 / 18 |
| Tournament details             |     200,587 / 220,000 |   63,936 / 71,000 |   25 / 30 |
| Player controller              |       49,577 / 58,000 |   20,377 / 24,000 |   22 / 26 |
| Decklist                       |       46,108 / 54,000 |   18,077 / 22,000 |   14 / 18 |
| Organizer pairings             |      99,648 / 112,000 |   38,686 / 44,000 |   32 / 37 |
| Organizer settings             |     293,265 / 320,000 |  94,930 / 104,000 |   36 / 41 |
| Lazy Markdown editor           |     639,682 / 690,000 | 195,362 / 210,000 |     3 / 6 |

Vite still warned about the 692.24 kB entry chunk. The [December audit](repository-audit-2026-12-17.md#verification-ledger)
reported one chunk on an earlier build. These limits cover the dependencies
as well, so moving code between static chunks cannot hide growth.

The Vite client manifest identifies assets across hash changes. Entry includes
all static imports and both extracted and URL-referenced styles. Fonts count
as references even though browsers can select a subset. Route rows measure
additional JS and CSS over entry, including both organizer layouts. Each
graph counts a file once and sums per-file gzip sizes. The editor is a separate
dynamic import measured over entry. Rows can share files. Do not sum them.
The client total covers other routes too. Server code, source maps and public
icons are outside this graph.

### Signed-out server rendering

| Path                               | Largest HTML / limit | First request (ms) | Warm median (ms) |
| ---------------------------------- | -------------------: | -----------------: | ---------------: |
| `/`                                |      39,562 / 45,000 |            1,280.2 |              2.9 |
| `/tournaments/demo`                |      19,307 / 23,000 |               44.3 |              1.9 |
| `/tournaments/demo/play`           |      20,759 / 24,000 |                6.0 |              1.6 |
| `/tournaments/demo/decklist`       |      20,079 / 24,000 |                3.8 |              1.3 |
| `/admin/tournaments/demo/pairings` |      19,760 / 23,000 |                9.5 |              1.6 |
| `/admin/tournaments/demo/settings` |      20,170 / 24,000 |               12.6 |              0.9 |

The built server module took 273.2 ms to import. In one Node process the
runner calls the handler in table order, with outbound fetch blocked. Only
the tournament finder (`/`) pays the first request cost for the whole app. The next five
requests per path supply the warm median. Durations include consuming the
body. CI checks HTTP 200, expected shell text, the route module preload and maximum
UTF-8 HTML size. Timings vary with host load and are informational. For a
timing investigation, repeat on the same idle host and compare several fresh
runs of each revision. This covers loading states and the organizer sign-in
gate. Browser hydration, signed-in work, network and data latency remain unmeasured.

### Expo exports

| Platform |        Hermes bytecode |     Referenced assets |
| -------- | ---------------------: | --------------------: |
| iOS      | 9,672,111 / 10,000,000 | 1,680,627 / 1,800,000 |
| Android  | 9,858,715 / 10,200,000 | 2,634,990 / 2,800,000 |

Expo's `metadata.json` selects each platform's Hermes file and unique asset
paths. Both bundles must contain the offline configuration. Export size
excludes the native binary and store packaging. **No native startup was
measured.** Record cold and warm launch to usable screen separately on named
physical devices with the release build ID before setting latency targets.

### Regression proof

On the same revision, the clean run passed. In separate temporary copies of
the output, appending zero-filled padding to the file selected by the manifest or
Expo metadata produced the following failures. Each checker exited 1.
The real build directories and thresholds were unchanged.

| Artifact                   | Added bytes |  Reported bytes / limit |
| -------------------------- | ----------: | ----------------------: |
| Client entry JS            |     100,000 |   1,233,127 / 1,200,000 |
| Player controller route JS |      10,000 |         59,577 / 58,000 |
| iOS Hermes                 |     500,000 | 10,172,111 / 10,000,000 |

## Intermediate pilot integration on 2026-12-18

`pnpm check:performance` passed locally at `2daa41792ff2015215fb81cc6436b6b56dbc77bc`
after merging `dev/pilot-readiness` through #112 (`5d3a1099`). All 19 pilot
merges from #94 through #112 were present. The December 17 baseline already
included #94–100, so the changes below cover #101–112. Same machine, Node
24.24.0 and pnpm 11.9.0, with the offline profile above. No deployment or
device launch. Repeat on the final integration revision before release.

Each size is in bytes. Changes are relative to `9f79a248`. The original
limits still apply.

| Asset                            |            Raw / limit | Raw change |      Gzip / limit | Gzip change | Files / limit |
| -------------------------------- | ---------------------: | ---------: | ----------------: | ----------: | ------------: |
| Entry JS                         |  1,135,356 / 1,200,000 |     +2,229 | 353,063 / 375,000 |        +602 |       37 / 44 |
| Entry CSS                        |      182,898 / 195,000 |       +353 |   29,371 / 32,000 |         +69 |         1 / 3 |
| Other entry assets               |      153,676 / 170,000 |          0 |                 — |           — |             — |
| All client JS + CSS              |  2,564,920 / 2,700,000 |    +25,368 | 789,061 / 830,000 |      +9,103 |     148 / 165 |
| /                                |        28,699 / 35,000 |        -39 |   11,474 / 15,000 |         -17 |       14 / 18 |
| /tournaments/demo                |      202,360 / 220,000 |     +1,773 |   64,371 / 71,000 |        +435 |       25 / 30 |
| /tournaments/demo/play           |        50,840 / 58,000 |     +1,263 |   20,623 / 24,000 |        +246 |       22 / 26 |
| /tournaments/demo/decklist       |        48,934 / 54,000 |     +2,826 |   18,762 / 22,000 |        +685 |       14 / 18 |
| /admin/tournaments/demo/pairings |       99,622 / 112,000 |        -26 |   38,679 / 44,000 |          -7 |       32 / 37 |
| /admin/tournaments/demo/settings |      295,373 / 320,000 |     +2,108 |  96,063 / 104,000 |      +1,133 |       37 / 41 |
| Markdown editor                  |      639,682 / 690,000 |          0 | 195,362 / 210,000 |           0 |         3 / 6 |
| iOS Hermes                       | 9,680,184 / 10,000,000 |     +8,073 |                 — |           — |             — |
| iOS assets                       |  1,680,627 / 1,800,000 |          0 |                 — |           — |             — |
| Android Hermes                   | 9,866,149 / 10,200,000 |     +7,434 |                 — |           — |             — |
| Android assets                   |  2,634,990 / 2,800,000 |          0 |                 — |           — |             — |

Total client JS and CSS grew by 1.0% raw and 1.2% gzip. Decklist had the
largest raw increase among the six routes and retains 5,066 bytes of room.
Settings added one file. The entry graph lost one file. Vite still warned
about the 694.18 kB entry chunk. Hermes grew by 8,073 bytes on iOS
and 7,434 bytes on Android. Native asset totals stayed flat. No budget
required a change.

All six signed-out shells and preload checks passed. Each HTML maximum fell
by 122 bytes except organizer settings, which fell by 6. The server import
took 356.8 ms, the first request to `/` 2,138.5 ms and warm medians
2.4–8.4 ms. These timings were higher than the baseline. The run used
reduced scheduling priority on a busy host, so it cannot isolate a latency
regression. Compare repeated idle-host runs before drawing a timing conclusion.

## Combined dependency check on 2026-12-18

Tested `c3f6bf77f25c48de97ae3e684517d2a31fb64866` locally on macOS 27.2.1
arm64 with Node 24.24.0 and pnpm 11.9.0. From `180605b0` the branch merged
these revisions in order, reaching `52661972`. This is preparation for
integration. A later dev revision needs a fresh run.

| Source                             | Pinned commit                              |
| ---------------------------------- | ------------------------------------------ |
| dev/pilot-readiness                | `67c47fb3025d67c3c857b62e0b312193c93a6046` |
| fix/pilot-native-recovery          | `805f63e5367b19b1e72e95dd960120006673e871` |
| fix/pilot-registration-refund-note | `5de0d72b59cfacb96745bb37f5e683f0421a6509` |
| test/pilot-android-startup         | `5e0d2c48d3d0cdf19db679af4c532fb480c05c84` |
| test/pilot-maestro-private-join    | `e52a9a158ade622f3b8900844f0c43ec1dae43d8` |
| test/pilot-operations-rehearsal    | `03e2205b3ae9fcdb433e07eed91167398d9e11bd` |

### Pairings regression

At `c52a1bac` the runner explicitly set `EXPO_OFFLINE=1` after clearing
inherited Expo settings. The first web check failed at 113,984 raw bytes
for pairings, 1,984 over the 112,000 limit. The table deck check only
needed the catalog freshness test, but its import pulled in a 3,058-byte
legality module with card validation and issue messages.

Moving the unchanged freshness test next to the catalog age threshold
removed that dependency from pairings. The route shed 3,101 raw bytes,
1,402 gzip bytes and one file. Entry JS grew by 19 raw bytes and 22 gzip
bytes. Total client code shrank by 221 raw bytes and 330 gzip bytes.
No limits, route coverage or interaction behavior changed.

### Measurements against #112

Both `c3f6bf77` and the test-only follow-up `77e8a803` passed
`pnpm check:performance`. The tables use the second run and compare it
with `2daa4179`, including all intervening dev and dependency changes.
The first run had identical web sizes and native asset totals. Hermes
bytecode varied slightly, measuring 9,737,195 bytes on iOS and 9,923,635
on Android in the first run.
Pairings has 1,117 raw bytes of headroom and decklist has 1,495.
Vite still warned about the 691.13 kB entry chunk.

| Asset                              |            Raw / limit | Raw change |      Gzip / limit | Gzip change | Files / limit |
| ---------------------------------- | ---------------------: | ---------: | ----------------: | ----------: | ------------: |
| Entry JS                           |  1,164,644 / 1,200,000 |    +29,288 | 364,185 / 375,000 |     +11,122 |       41 / 44 |
| Entry CSS                          |      188,647 / 195,000 |     +5,749 |   30,649 / 32,000 |      +1,278 |         1 / 3 |
| Other entry assets                 |      153,676 / 170,000 |          0 |                 — |           — |             — |
| All client JS + CSS                |  2,634,061 / 2,700,000 |    +69,141 | 812,161 / 830,000 |     +23,100 |     153 / 165 |
| `/`                                |        29,546 / 35,000 |       +847 |   11,863 / 15,000 |        +389 |       14 / 18 |
| `/tournaments/demo`                |      208,170 / 220,000 |     +5,810 |   66,686 / 71,000 |      +2,315 |       26 / 30 |
| `/tournaments/demo/play`           |        54,819 / 58,000 |     +3,979 |   22,448 / 24,000 |      +1,825 |       23 / 26 |
| `/tournaments/demo/decklist`       |        52,505 / 54,000 |     +3,571 |   19,774 / 22,000 |      +1,012 |       14 / 18 |
| `/admin/tournaments/demo/pairings` |      110,883 / 112,000 |    +11,261 |   42,065 / 44,000 |      +3,386 |       32 / 37 |
| `/admin/tournaments/demo/settings` |      302,260 / 320,000 |     +6,887 |  97,957 / 104,000 |      +1,894 |       36 / 41 |
| Markdown editor                    |      639,694 / 690,000 |        +12 | 195,364 / 210,000 |          +2 |         3 / 6 |
| iOS Hermes                         | 9,737,303 / 10,000,000 |    +57,119 |                 — |           — |             — |
| iOS assets                         |  1,680,627 / 1,800,000 |          0 |                 — |           — |             — |
| Android Hermes                     | 9,922,717 / 10,200,000 |    +56,568 |                 — |           — |             — |
| Android assets                     |  2,634,990 / 2,800,000 |          0 |                 — |           — |             — |

All six signed-out responses passed their shell and preload checks.
The server module took 186.6 ms to import. Timings are informational.

| Path                               |    HTML / limit | Change in bytes | First request (ms) | Warm median (ms) |
| ---------------------------------- | --------------: | --------------: | -----------------: | ---------------: |
| `/`                                | 40,194 / 45,000 |            +754 |             1122.8 |              3.0 |
| `/tournaments/demo`                | 19,881 / 23,000 |            +696 |               37.3 |              1.7 |
| `/tournaments/demo/play`           | 21,366 / 24,000 |            +729 |                4.9 |              1.2 |
| `/tournaments/demo/decklist`       | 20,578 / 24,000 |            +621 |                3.6 |              1.2 |
| `/admin/tournaments/demo/pairings` | 20,196 / 23,000 |            +558 |               11.0 |              1.0 |
| `/admin/tournaments/demo/settings` | 20,598 / 24,000 |            +434 |                9.9 |              0.9 |

### Verification scope

- Focused Vitest runs passed 55 shared, 212 web, 103 native and 82 backend
  tests. Coverage included freshness boundaries, delayed and expired catalog
  warnings in the table dialog, deck editing, legality, connection recovery
  and registration payment states.
- The standings keyboard runner passed eight Chromium cases for 17 and
  2,048 players in both themes and both views.
- The in-memory [layout suites](design/web-accessibility.md) ran sequentially.
  Chromium 151.0.7922.34 and WebKit 26.5 passed `test:layout` for 42 states
  at 11 sizes in both themes. Both passed `test:layout --focus` and
  `test:motion` at three sizes in both themes with reduced and standard motion.
- `test:accessibility` passed 84 Chromium scans at 390 and 1,440 CSS pixels.
  Axe found no violations. ARIA references and tab contrast still require
  manual review. These automated checks do not cover real screen readers.
- The initial `VITEST_MAX_WORKERS=2 pnpm check` failed despite passing
  assertions. Radix dispatched a deferred focus event after the deck-check
  test's jsdom environment had closed. Commit
  `77e8a80301c6aad6a11028e8b785131fe914e1d3` waits for that timer before
  tearing down the test DOM. This changed only test cleanup. The three
  pairings suites passed all 22 tests on three consecutive runs.
- The first full check on `77e8a803` also exited 1. All assertions passed,
  but Vitest reported the same unhandled Radix FocusScope `dispatchEvent`
  error in `convention-manager/settings/venue.test.tsx`. Its four tests
  passed in isolation. On the same revision, an unchanged rerun of
  `VITEST_MAX_WORKERS=2 pnpm check` passed all 2,631 workspace tests and
  four budget tests. The venue teardown issue remains open for a separate
  fix and combined recheck. Focused tests overlap the workspace total.

All checks used local synthetic fixtures and offline builds. No deployment,
real payment, external delivery, Sentry upload or device launch occurred.
The native measurements cover exports only.

## Combined dialog teardown recheck on 2026-12-18

The budget branch at `cdb52fa9ce4c0d814b9be2f236e04e4dad1dd5df`
already contained `dev/pilot-readiness` at `67c47fb3025d67c3c857b62e0b312193c93a6046`.
Merging `test/pilot-dialog-teardown` at `66c5e4203786464136dc60ff0910a79750c361bf`
produced the tested revision `fea86aa440ed46ef89cf232dc96bba80c0045d04`.

- A single Vitest run with two workers passed 158 tests across 19 web
  suites. It included the 16 updated dialog suites, the new cleanup tests
  with real and fake timers, the deck check and tournament creation.
- Two consecutive `VITEST_MAX_WORKERS=2 pnpm check` runs passed on that
  same revision. Each passed 2,633 workspace tests (175 shared, 1,210
  backend, 522 core, 166 native and 560 web) and four budget tests.
  The focused tests overlap these totals. Neither run reported an
  unhandled focus event in the venue or deck-check suite.

These local checks used Node 24.24.0, pnpm 11.9.0 and synthetic fixtures.
The earlier failures remain recorded above. The changes since `77e8a803`
were confined to tests, test support and documentation. No budgets changed.
The browser results remain specific to `c3f6bf77` and the performance
results to `c3f6bf77` and `77e8a803`. This recheck did not repeat those
measurements or exercise a deployment or physical device.

## Pilot build through #147 and #134 on 2026-12-18

At `0d30d896597415cf152a7cf4ca7a27c29f7d22c2`, the branch included
`dev/pilot-readiness` at `5e6be044fae2e93594faf55eeb80f04178247cdc`.
The offline `pnpm check:performance` run passed on macOS arm64, Node
24.24.0 and pnpm 11.9.0 with the original limits. Pairings was closest
to its raw limit, with 850 bytes left. Vite still warned about the
693.28 kB entry chunk.

| Client or export                   |          Bytes / limit |      Gzip / limit | Files / limit | SSR HTML / limit |
| ---------------------------------- | ---------------------: | ----------------: | ------------: | ---------------: |
| Entry JS                           |  1,167,265 / 1,200,000 | 365,118 / 375,000 |       41 / 44 |                — |
| Entry CSS                          |      189,583 / 195,000 |   30,723 / 32,000 |         1 / 3 |                — |
| Other entry assets                 |      153,676 / 170,000 |                 — |             — |                — |
| All client JS + CSS                |  2,648,360 / 2,700,000 | 816,968 / 830,000 |     153 / 165 |                — |
| `/`                                |        29,546 / 35,000 |   11,867 / 15,000 |       14 / 18 |  40,348 / 45,000 |
| `/tournaments/demo`                |      209,366 / 220,000 |   67,081 / 71,000 |       26 / 30 |  19,881 / 23,000 |
| `/tournaments/demo/play`           |        55,724 / 58,000 |   22,813 / 24,000 |       23 / 26 |  21,366 / 24,000 |
| `/tournaments/demo/decklist`       |        52,582 / 54,000 |   19,803 / 22,000 |       14 / 18 |  20,578 / 24,000 |
| `/admin/tournaments/demo/pairings` |      111,150 / 112,000 |   42,138 / 44,000 |       32 / 37 |  20,196 / 23,000 |
| `/admin/tournaments/demo/settings` |      302,536 / 320,000 |  98,045 / 104,000 |       36 / 41 |  20,598 / 24,000 |
| Markdown editor                    |      639,751 / 690,000 | 195,396 / 210,000 |         3 / 6 |                — |
| iOS Hermes                         | 9,750,109 / 10,000,000 |                 — |             — |                — |
| iOS assets                         |  1,680,627 / 1,800,000 |                 — |             — |                — |
| Android Hermes                     | 9,937,531 / 10,200,000 |                 — |             — |                — |
| Android assets                     |  2,634,990 / 2,800,000 |                 — |             — |                — |

All six signed-out shells and route links passed. Server import took
229.1 ms, the first request to `/` 1,065.3 ms and warm medians 0.9–3.1 ms.
In separate temporary copies, the same padding checks as the original
[regression proof](#regression-proof) each exited 1. The entry measured
1,267,265 bytes, the player controller 65,724 and iOS Hermes 10,250,109.

The subsequent test-only commit `b9d1d81654ca1f65fa68515b32f78ad632175e29`
uses the shared dialog cleanup helper for deck checks. Focused runs passed
55 shared, 242 web, 220 native, 393 core and 208 backend tests. These
included catalog freshness, table deck checks, native connection recovery,
registration, checkout and repeat cancellation with synthetic fixtures.

On that same test revision, `VITEST_MAX_WORKERS=2 pnpm check` passed
2,843 workspace tests and four budget tests. The focused counts overlap
those totals. The local browser runs finished on December 19.

- Chromium 151.0.7922.34 and WebKit 26.5 passed all 42 layout states
  at 11 sizes in both themes. Focus and motion passed in both engines
  at three sizes with both motion preferences and themes.
- Chromium passed the standings keyboard checks for 17 and 2,048 players
  in both views and themes, including the mixed standings review.
  The accessibility suite passed at 390 and 1,440 CSS pixels. ARIA
  references and tab contrast still warrant manual review.

These runs used local fixtures and synthetic configuration. They did
not measure authenticated traffic, screen reader behavior or physical
device startup. No deployment or Sentry upload was involved.

## SSR regression recheck on 2026-12-19

At `992279dbadece6ebf45f73a7ea48613bbcaa67e1`, the runner required a
module preload for each route's JS file. The new test rejects HTTP errors,
missing shell text, a missing or incorrect preload and HTML that exceeds
the UTF-8 byte limit. An ordinary link to the same file cannot satisfy
the preload check.

On the same local Node 24 setup, `pnpm check:performance` passed all six
routes and both offline exports. All byte and file counts matched the
`0d30d896` table, including the HTML maxima. The three temporary padding
tests again exited 1. `VITEST_MAX_WORKERS=2 pnpm check` passed all 2,843
workspace tests and five budget tests. No app code changed in this recheck.

## Seven-route check on 2026-12-19

At `75f9a5dea190db0c9bddd52a78041788b04f8f81`, `pnpm check:performance`
passed on macOS arm64 with Node 24.24.0 and pnpm 11.9.0. Organizer
overview was the second largest measured route after settings. It now
has a separate budget that includes both organizer layouts.

| Path                      |       Raw / limit |    Gzip / limit | Files / limit | SSR HTML / limit |
| ------------------------- | ----------------: | --------------: | ------------: | ---------------: |
| `/admin/tournaments/demo` | 285,600 / 300,000 | 92,431 / 97,000 |       32 / 36 |  20,113 / 23,000 |

The new ceilings allow about 5% growth in JS and CSS, four more files
and 14% growth in the sign-in shell. All existing limits stayed fixed.
The six earlier routes, entry, editor, client totals and native assets
matched the `0d30d896` table. Both offline Hermes exports varied by one
byte from that run. iOS measured 9,750,110 / 10,000,000 and Android
9,937,532 / 10,200,000. These are export sizes only.

All seven signed-out shells passed. Server import took 162.8 ms, the first
request to `/` took 1,102.7 ms and warm medians ranged from 0.9 to 2.9 ms.
Padding a temporary overview chunk by 15,000 bytes failed at 300,600
bytes. Entry, player and iOS padding also failed as expected at 1,267,265,
65,724 and 10,250,110 bytes. Each check exited 1.

`VITEST_MAX_WORKERS=2 pnpm check` passed 2,843 workspace tests and
six budget tests. The added manifest fixture checks that both organizer
layouts count toward the route and that eager imports fail the lazy check.
Browser results remain tied to `b9d1d816`. Only checks and documentation
changed since then.

## Main after #175 on 2026-12-29

`main` at `242273298f741f18e0bcd9500a0981e80a8ef4f7` failed. Entry CSS
measured 196,122 bytes, 1,122 over its 195,000 limit, so the web runner
stopped before the signed-out route checks. The
[Linux web build](https://github.com/jayXYZ/tournament-os/actions/runs/52114219953)
failed with the same total. Every other client budget passed, as did both
native exports. Gzipped entry CSS measured 31,820 bytes, 180 under its limit.

#175 added 6,791 bytes of entry CSS to the 189,331 at `ae3f389e`. About a
third was the event list's narrow-screen layout, which every page
downloaded from `app.css`. Commit
`d5d482ecb1cc3e3e83f8a5feb7ea84c59e3b4955` moves those rules unchanged into
a stylesheet imported by the event list. Entry CSS fell by 2,233 bytes. The
finder (`/`) now counts the 2,300-byte file as its own, which cut its room
from 3,154 raw bytes to 854. No limits changed.

`pnpm check:performance` passed on `d5d482ec`, the measured revision below.
It ran on macOS 27.2.1 arm64 with Node 24.24.0 and pnpm 11.9.0 after a
frozen install. Each cell shows **measured / limit (remaining)**.

| Asset                              | Raw on `main` |                          Raw bytes |                 Gzip bytes |          Files |
| ---------------------------------- | ------------: | ---------------------------------: | -------------------------: | -------------: |
| Entry JS                           |     1,180,676 |     1,180,725 / 1,200,000 (19,275) | 356,381 / 375,000 (18,619) |    2 / 44 (42) |
| Entry CSS                          |       196,122 |          193,889 / 195,000 (1,111) |      31,541 / 32,000 (459) |      1 / 3 (2) |
| Other entry assets                 |       146,868 |         146,868 / 170,000 (23,132) |                          — |              — |
| All client JS + CSS                |     2,638,192 |     2,638,308 / 2,700,000 (61,692) | 804,925 / 830,000 (25,075) | 117 / 165 (48) |
| `/`                                |        31,846 |              34,146 / 35,000 (854) |    13,089 / 15,000 (1,911) |    14 / 18 (4) |
| `/tournaments/demo`                |       206,321 |         206,321 / 220,000 (13,679) |    65,610 / 71,000 (5,390) |    26 / 30 (4) |
| `/tournaments/demo/play`           |        52,469 |            52,469 / 58,000 (5,531) |    21,904 / 24,000 (2,096) |    23 / 26 (3) |
| `/tournaments/demo/decklist`       |        50,615 |            50,615 / 54,000 (3,385) |    19,315 / 22,000 (2,685) |    14 / 18 (4) |
| `/admin/tournaments/demo`          |       281,067 |         281,067 / 300,000 (18,933) |    91,830 / 97,000 (5,170) |    34 / 36 (2) |
| `/admin/tournaments/demo/pairings` |       108,978 |          108,978 / 112,000 (3,022) |    42,703 / 44,000 (1,297) |    34 / 37 (3) |
| `/admin/tournaments/demo/settings` |       296,756 |         296,756 / 320,000 (23,244) |   97,016 / 104,000 (6,984) |    38 / 41 (3) |
| Markdown editor                    |       623,773 |         623,773 / 690,000 (66,227) | 192,214 / 210,000 (17,786) |      3 / 6 (3) |
| iOS Hermes                         |     9,018,693 |   9,018,694 / 10,000,000 (981,306) |                          — |              — |
| iOS assets                         |     1,680,627 |    1,680,627 / 1,800,000 (119,373) |                          — |              — |
| Android Hermes                     |     9,105,681 | 9,105,681 / 10,200,000 (1,094,319) |                          — |              — |
| Android assets                     |     2,634,990 |    2,634,990 / 2,800,000 (165,010) |                          — |              — |

Entry CSS has the least gzip room at 459 bytes. The finder has 854 raw
bytes left, entry CSS 1,111 and pairings 3,022. Vite still warned about
the 1,179.67 kB entry chunk.

All seven signed-out shells and preload checks passed. The server module
took 560.1 ms to import. The host was busy, so these timings cannot show
a latency change.

| Path                               | HTML / limit (remaining) | First request (ms) | Warm median (ms) |
| ---------------------------------- | -----------------------: | -----------------: | ---------------: |
| `/`                                |  36,874 / 45,000 (8,126) |              676.1 |              7.5 |
| `/tournaments/demo`                |  15,535 / 23,000 (7,465) |              121.5 |              4.0 |
| `/tournaments/demo/play`           |  17,002 / 24,000 (6,998) |               11.3 |              2.1 |
| `/tournaments/demo/decklist`       |  16,229 / 24,000 (7,771) |                9.6 |              2.0 |
| `/admin/tournaments/demo`          |  15,927 / 23,000 (7,073) |               26.3 |              3.6 |
| `/admin/tournaments/demo/pairings` |  15,986 / 23,000 (7,014) |               13.0 |              2.4 |
| `/admin/tournaments/demo/settings` |  16,412 / 24,000 (7,588) |               12.3 |              1.9 |

On the same revision:

- The parts of `VITEST_MAX_WORKERS=2 pnpm check` passed in two parallel
  groups, `pnpm test` beside the dependency, format, type and lint checks.
  The tests comprised 2,901 workspace tests (175 shared, 1,299 backend,
  530 core, 244 native and 653 web) and 15 Node tests.
- `test:layout` passed 43 states at 11 sizes in both themes in Chromium
  and WebKit. Before and after the move, the event lists on `/` and
  `/admin` had identical element geometry, display, font size, padding and
  color at nine widths from 320 to 1,440 pixels in both engines. The
  convention page uses the same list, but its fixture has no events.
- The layout build puts all routes in one bundle. In the production build,
  server HTML for `/`, `/admin` and a convention page linked the new
  stylesheet. No browser test navigated between pages of that build.

These were local offline builds with synthetic fixtures. No release
candidate was designated, and nothing was deployed or run on a device.
Repeat the check on the release candidate.

## Dependency refresh on 2026-12-29

`pnpm check:performance` passed on `ae0e15334bcaac8c47c2a1501ad57db7f0151810`,
which refreshes the dependencies and holds `radix-ui` at 1.4.3. It ran on
macOS arm64 with Node 26.13.1 and pnpm 11.9.0. These assets have the least
room, in raw bytes.

| Asset                              |      Measured / limit | Remaining |
| ---------------------------------- | --------------------: | --------: |
| `/`                                |       34,752 / 35,000 |       248 |
| Entry CSS                          |     193,843 / 195,000 |     1,157 |
| `/admin/tournaments/demo/pairings` |     109,807 / 112,000 |     2,193 |
| `/tournaments/demo`                |     217,784 / 220,000 |     2,216 |
| Entry JS                           | 1,181,686 / 1,200,000 |    18,314 |
| All client JS + CSS                | 2,655,875 / 2,700,000 |    44,125 |

Before the rebase onto `fda4339f`, `radix-ui` 1.10.1 failed three limits.
Entry JS reached 1,233,225 bytes, all client JS and CSS 2,709,857, and `/`
35,096. Releases 1.6.7, 1.7.0 and 1.8.0 failed on `/` alone. The `~1.4.3`
range in `apps/web/package.json` allows 1.4 patches but stops `pnpm update`
from taking a newer minor. To take one, first free room on `/` or agree new
limits. No limits changed.

These numbers predate the bundle changes below. See the
[measurements after merging them](#dependency-refresh-after-merging-main-on-2026-12-30).

## Sentry 11 web upgrade on 2026-12-29

`pnpm check:performance` passed with `@sentry/tanstackstart-react` 11.29.0
on top of `main` at `fda4339f`. The Sentry 10 column is `5ca5667a`. Both ran
on macOS arm64 with Node 26.13.1 and pnpm 11.9.0. No limits changed.

| Asset            | Sentry 10.69.0 | Sentry 11.29.0 / limit (remaining) |
| ---------------- | -------------: | ---------------------------------: |
| Entry JS, raw    |      1,180,725 |      1,198,526 / 1,200,000 (1,474) |
| Entry JS, gzip   |        355,801 |         362,008 / 375,000 (12,992) |
| All client, raw  |      2,638,308 |     2,656,655 / 2,700,000 (43,345) |
| All client, gzip |        804,136 |         810,658 / 830,000 (19,342) |
| iOS Hermes       |      9,018,693 |   9,219,851 / 10,000,000 (780,149) |
| Android Hermes   |      9,105,682 |   9,323,443 / 10,200,000 (876,557) |

Entry JS had 19,275 raw bytes left before. It then joined the finder (854) and
entry CSS (1,157) as the tightest limits. The upgrade added nothing to entry
CSS or to any route's raw size. #179, also between those revisions, added 546
bytes to all client code and removed 46 from entry CSS.

These builds leave out `Sentry.init`, as production does.
[Keeping it](error-monitoring.md#web-appsweb--sentrytanstackstart-react) puts
entry JS at 1,262,581 bytes, or 1,241,084 with Sentry 10.69.0. Both exceeded the
limit at the time.

Native still uses `@sentry/react-native` 8.28.1 on Sentry 10. Its bundles grew
because the web packages now claim the top-level `@sentry/conventions`, so
each Sentry 10 package installs its own copy of the older one. A React Native
SDK on Sentry 11 would share a copy again. Native assets did not change.

## Organizer code out of the entry on 2026-12-29

The registrations route used `isRegistrationFilter` in `validateSearch`, and
`admin.tsx` used `readSidebarCookie` in its loader. Both run in the entry
bundle, and both helpers were exported from component files. Every visitor
therefore downloaded the organizer registrations view, TanStack Table, the
date picker, the organizer sidebar and the Radix code they use. This was
already true at the December 17 baseline, so no limit had caught it.

Commit `0258a572` moves each helper into its own file. The table compares
`main` at `964c5969` with `0258a572`, both built on macOS 27.2.1 arm64 with
Node 24.24.0 and pnpm 11.9.0. `pnpm perf:web` passed on both.

### Total JS per page

This is what a first visit downloads, the entry plus the route and its
layouts. It is the number to use for user impact.

| Page                    | Raw before | Raw after | Gzip before | Gzip after | Gzip change |   Files |
| ----------------------- | ---------: | --------: | ----------: | ---------: | ----------: | ------: |
| Tournament finder       |  1,208,175 | 1,088,893 |     370,554 |    348,084 |     -22,470 | 15 → 49 |
| Tournament details      |  1,382,628 | 1,119,553 |     423,648 |    357,295 |     -66,353 | 28 → 56 |
| Player match page       |  1,228,771 |   961,325 |     379,962 |    311,819 |     -68,143 | 25 → 53 |
| Decklist                |  1,226,948 |   953,418 |     377,380 |    306,574 |     -70,806 | 16 → 40 |
| Sign in                 |  1,177,441 |   808,652 |     358,620 |    251,498 |    -107,122 |   4 → 4 |
| Organizer event list    |  1,397,944 | 1,315,920 |     428,073 |    418,738 |      -9,335 | 29 → 71 |
| Organizer overview      |  1,457,402 | 1,238,352 |     449,913 |    400,289 |     -49,624 | 36 → 77 |
| Organizer pairings      |  1,283,396 | 1,239,544 |     399,989 |    405,431 |      +5,442 | 35 → 86 |
| Organizer registrations |  1,232,477 | 1,249,895 |     380,863 |    407,831 |     +26,968 | 25 → 87 |
| Organizer standings     |  1,260,046 | 1,189,779 |     391,558 |    387,199 |      -4,359 | 28 → 75 |
| Organizer settings      |  1,473,557 | 1,263,335 |     455,289 |    408,097 |     -47,192 | 40 → 82 |

Every other route's gzip total fell. Across all 35 routes, only organizer
pairings and registrations grew. They need nearly all the code that moved,
and many small files compress less well than one large file. Their file
counts rose from 35 to 86 and from 25 to 87. The server sends module preload
links for these files, so the browser requests them together. No load time
was measured.

### Budgets

The route and Markdown editor rows count only code outside the entry. They
rose because shared code moved out of the entry, even where the page's total
fell.

| Asset                                   |        Raw before → after / limit | Gzip before → after / limit | Files before → after / limit |
| --------------------------------------- | --------------------------------: | --------------------------: | ---------------------------: |
| Entry JS                                |     1,176,339 → 807,550 / 940,000 | 357,990 → 250,867 / 292,000 |                   2 → 2 / 44 |
| Entry CSS                               |       193,247 → 193,247 / 195,000 |    31,508 → 31,508 / 32,000 |                    1 → 1 / 3 |
| Other entry assets                      |       146,868 → 146,868 / 170,000 |                           — |                            — |
| All client JS + CSS                     | 2,633,603 → 2,659,389 / 2,780,000 | 806,902 → 836,755 / 875,000 |              117 → 179 / 195 |
| `/`                                     |        34,136 → 283,643 / 306,000 |   13,116 → 97,769 / 106,000 |                 14 → 48 / 54 |
| `/tournaments/demo`                     |       206,289 → 312,003 / 337,000 |  65,658 → 106,428 / 115,000 |                 26 → 54 / 60 |
| `/tournaments/demo/play`                |        52,432 → 153,775 / 168,000 |    21,972 → 60,952 / 67,000 |                 23 → 51 / 57 |
| `/tournaments/demo/decklist`            |        50,609 → 145,868 / 160,000 |    19,390 → 55,707 / 61,500 |                 14 → 38 / 44 |
| `/admin/tournaments/demo`               |       281,063 → 430,802 / 457,000 |  91,923 → 149,422 / 158,500 |                 34 → 75 / 82 |
| `/admin/tournaments/demo/pairings`      |       108,882 → 433,819 / 464,000 |  42,747 → 155,312 / 166,000 |                 34 → 85 / 93 |
| `/admin/tournaments/demo/registrations` |        56,138 → 442,345 / 473,000 |  22,873 → 156,964 / 168,000 |                 23 → 85 / 93 |
| `/admin/tournaments/demo/settings`      |       297,218 → 455,785 / 488,000 |  97,299 → 157,230 / 168,000 |                 38 → 80 / 88 |
| Markdown editor                         |       623,747 → 682,114 / 730,000 | 192,203 → 214,617 / 230,000 |                  3 → 10 / 13 |

- **Entry JS** dropped from 1,200,000 to 940,000 raw and 375,000 to 292,000
  gzip. A trial merge of #177 (`79338d45`), #205 (`cd7ba797`) and #206
  (`7588851a`) onto `964c5969` measured 1,210,788 raw bytes without this
  change and 886,307 raw, 273,935 gzip with it. The limits allow about 6%
  over that. Most of the current 132,450 bytes of room is for those three
  PRs, which add 78,757 bytes to the smaller entry. Lower the limit if they
  don't merge.
- **Route, editor and client total** limits allow 4–10% more bytes than the
  new measurements and 6–16 more files, or 3 for the editor. The trial merge
  fits all of them.
- **Organizer registrations** had no row, and most of its view was hidden in
  the entry. It now has one.
- **HTML** grew by 2.7–6 KB per page from the added preload links. The
  pairings limit rose from 23,000 to 25,000, and the new registrations row
  uses the same value. The other HTML limits did not change.

| Path                                    | HTML before | HTML after / limit |
| --------------------------------------- | ----------: | -----------------: |
| `/`                                     |      36,781 |    40,705 / 45,000 |
| `/tournaments/demo`                     |      15,532 |    18,826 / 23,000 |
| `/tournaments/demo/play`                |      16,999 |    20,217 / 24,000 |
| `/tournaments/demo/decklist`            |      16,226 |    18,908 / 24,000 |
| `/admin/tournaments/demo`               |      15,924 |    20,708 / 23,000 |
| `/admin/tournaments/demo/pairings`      |      15,983 |    21,941 / 25,000 |
| `/admin/tournaments/demo/registrations` |           — |    22,007 / 25,000 |
| `/admin/tournaments/demo/settings`      |      16,409 |    21,277 / 24,000 |

The web check now also fails if text from the registrations view or the
sidebar appears in an entry chunk, or is missing from its own route. The
`964c5969` build fails that check.

### Options not taken

- Moving `paymentReturnSearch` out of `payment-return.tsx` cut the entry by
  another 50,142 raw and about 14,300 gzip bytes. It made most pages larger
  on gzip, including tournament details by about 4,000 bytes, because nearly
  every page needs the button and toast code that moved.
- Rolldown's `codeSplitting` groups can merge small chunks. Merging with
  `entriesAware` and a 5,000-byte threshold put lazy code back in the entry,
  which reached 1,235,807 bytes. Grouping only the UI primitives or icons
  split the entry into 26 files. The build keeps the default chunking.

### Browser check

A production build of the `0258a572` code ran in Chromium against the dev
Convex deployment. The registrations page loaded and `?status=waitlisted` applied the filter.
Navigation between the finder, organizer pages and player pages loaded every
chunk without a failed request or page error. The sidebar state survived a
reload.

`?status=bogus` broke the page, and did so on `964c5969` too. The router
merges validated values over the raw URL, so the unknown filter still reached
Convex. The route now returns an explicit `undefined`, and the page shows the
full list.

On `0258a572`, the parts of `pnpm check` passed in two parallel groups with
3,042 workspace tests (175 shared, 1,320 backend, 538 core, 330
native and 679 web) and 44 Node tests. Nothing was deployed.

## Sentry 11 merged with main on 2026-12-30

`pnpm perf:web` and `pnpm perf:native` passed on the merge of `7588851a` and
`main` at `f3fa2b8c`, built on macOS arm64 with Node 26.13.1 and pnpm 11.9.0.
No limits changed.

| Asset               |            Raw / limit |      Gzip / limit |
| ------------------- | ---------------------: | ----------------: |
| Entry JS            |      877,155 / 940,000 | 273,277 / 292,000 |
| Entry CSS           |      193,549 / 195,000 |   31,513 / 32,000 |
| All client JS + CSS |  2,708,070 / 2,780,000 | 849,878 / 875,000 |
| iOS Hermes          | 9,259,024 / 10,000,000 |                 — |
| Android Hermes      | 9,363,434 / 10,200,000 |                 — |

A separate build that kept `Sentry.init` had 941,254 raw and 295,612 gzip
bytes of entry JS. That is 1,254 and 3,612 over the limits.

## Markdown typography out of the entry CSS on 2026-12-30

Entry CSS caused 25 of the 29 failed pull request runs before this change
and had 1,451 bytes left. Every page downloaded the Tailwind Typography rules,
which only event details, convention details and the details editor use.

Commit `a02c082e` moves them to a stylesheet imported by
`markdown-content.tsx`. Both sides were built on macOS 27.2.1 arm64 with
Node 26.13.1 and pnpm 11.9.0.

| Asset               | Raw before → after / limit        | Gzip before → after / limit |
| ------------------- | --------------------------------- | --------------------------- |
| Entry CSS           | 193,549 → 172,697 / 183,000       | 31,577 → 28,793 / 30,500    |
| `/tournaments/demo` | 269,008 → 289,981 / 337,000       | 89,393 → 91,995 / 115,000   |
| Markdown editor     | 655,439 → 676,412 / 730,000       | 204,353 → 206,562 / 230,000 |
| All client JS + CSS | 2,690,300 → 2,690,511 / 2,780,000 | 844,189 → 843,618 / 875,000 |

The entry CSS limits dropped from 195,000 raw and 32,000 gzip to about 6%
over the new size. No other limit changed.

The rules now sit in the `components` layer, so utilities such as
`max-w-none` override them in either load order. Computed styles for every
element of a sample document matched the old build in Chromium and WebKit, at
two widths, in both themes and in both load orders. In Chromium against the
dev deployment, the details editor and the public event page both rendered
the styles.

## Sentry 11 merged with main at 30579f87 on 2026-12-30

`pnpm perf:web` and `pnpm perf:native` passed on the merge of `150169c8` and
`main` at `30579f87`, built on macOS 27.2.1 arm64 with Node 26.13.1 and pnpm
11.9.0. This includes the typography change above and on-demand events. No
limits changed.

| Asset               |            Raw / limit |      Gzip / limit |
| ------------------- | ---------------------: | ----------------: |
| Entry JS            |      880,515 / 940,000 | 274,392 / 292,000 |
| Entry CSS           |      172,650 / 183,000 |   28,787 / 30,500 |
| All client JS + CSS |  2,723,058 / 2,780,000 | 855,435 / 875,000 |
| iOS Hermes          | 9,270,817 / 10,000,000 |                 — |
| Android Hermes      | 9,375,110 / 10,200,000 |                 — |

A separate build that kept `Sentry.init` exceeded four limits:

| Asset               | Raw (over limit by) | Gzip (over limit by) |
| ------------------- | ------------------: | -------------------: |
| Entry JS            |     944,607 (4,607) |      296,697 (4,697) |
| All client JS + CSS |   2,786,710 (6,710) |      877,553 (2,553) |

## Dependency refresh after merging main on 2026-12-30

Merge commit `b6ca5dc768e7dc4e9940c93e5d4cffd3d223be5e` combines the refreshed
dependencies with everything above, including Sentry 11.29.0. `pnpm perf:web`
and `pnpm perf:native` passed on macOS 27.2.1 arm64 with Node 26.13.1 and pnpm
11.9.0. No limits changed.

| Asset               |            Raw / limit |      Gzip / limit |
| ------------------- | ---------------------: | ----------------: |
| Entry JS            |      879,961 / 940,000 | 275,086 / 292,000 |
| Entry CSS           |      172,650 / 183,000 |   28,787 / 30,500 |
| `/`                 |      250,488 / 306,000 |  85,153 / 106,000 |
| `/tournaments/demo` |      301,407 / 337,000 |  96,213 / 115,000 |
| Markdown editor     |      690,760 / 730,000 | 211,403 / 230,000 |
| All client JS + CSS |  2,737,622 / 2,780,000 | 861,540 / 875,000 |
| iOS Hermes          | 9,279,443 / 10,000,000 |                 — |
| Android Hermes      | 9,377,081 / 10,200,000 |                 — |

`/` now has room for a newer `radix-ui`, but 1.10.1 has not been measured
against the current limits. All client code has 42,378 raw bytes left.

## Ten small reductions on 2026-12-31

All before figures are from `44c0669d` and all after figures from `8bbc9074`, on
macOS 27.2.0 arm64. `pnpm check:performance` passed on both.

| Asset               |    Raw before → after | Gzip before → after | New limit (raw / gzip) |
| ------------------- | --------------------: | ------------------: | ---------------------: |
| `/tournaments/demo` |     303,232 → 120,102 |     97,152 → 47,035 |       160,000 / 62,000 |
| iOS assets          |   1,680,627 → 120,775 |                   — |                130,000 |
| Android assets      | 2,655,530 → 1,095,678 |                   — |              1,170,000 |
| All client JS + CSS | 2,760,145 → 2,761,363 |   867,389 → 867,713 |              unchanged |

The event page loads the Markdown renderer only for an event with a
description. Such a page still downloads the same code in a second step and
keeps its loading card until that code arrives. Event data loads in the
browser, so the server never rendered descriptions before this change either.
The native app ships one weight of Geist. Its package root requires every
weight and Metro includes each one.

Database figures come from an isolated local backend holding one event with
300 players and 150 tables, by mounting the real components and reading each
function's reported `databaseIoReadBytes`. Reads that scan the field grow in
proportion to its size.

| Trigger                                              |                Before |              After |
| ---------------------------------------------------- | --------------------: | -----------------: |
| Registrations page, closed flagged-list panel        | 37 runs, 32,138,243 B |            no read |
| Registrations page, closed missing-list panel        |             178,525 B |            no read |
| Match page, deck status                              |             202,266 B |            3,848 B |
| Pairings, one reported result                        |             372,228 B |          193,580 B |
| Recent activity, 60 results                          |    78 runs, 624,102 B | 60 runs, 342,329 B |
| Recent activity, one timer pause after those results |     12 runs, 72,865 B |     1 run, 5,618 B |
| Registrations list and search, one reported result   |             498,346 B |            no read |
| Attendance with check-in off, one timer start        |             180,273 B |            1,625 B |
| Paid order, five minutes on screen                   |      5 runs, 11,060 B |     1 run, 2,212 B |
| Match screen and life tracker, one timer resume      |      2 runs, 14,928 B |     1 run, 7,464 B |

Opening a panel or the drop dialog reads what it shows. The two decklist
panels read the same amount as before while open. The drop dialog read
4,695 bytes. Player labels have their own subscription of about 180,000 bytes,
which reruns when the roster changes and not when a result comes in.

The branch then merged `main` at `82790b5b`, which opens a player dialog from
every name in the tournament manager. The rows below repeat the same event on
that `main` and on the merged code.

| Trigger                                            | `82790b5b` |    Merged |
| -------------------------------------------------- | ---------: | --------: |
| Pairings, one reported result                      |  374,386 B | 194,842 B |
| Registrations list and search, one reported result |  500,386 B |   no read |
| Player dialog, open                                |    5,054 B |   2,285 B |
| Player dialog, that player's own result            |    5,665 B |   no read |
| Player dialog, another table's result              |    no read |   no read |

Dropping from the player dialog uses the same drop dialog, which read
4,665 bytes on the merged code.

## Temporal polyfill removed on 2027-01-01

Before figures are from `b2efe677`. After figures are from the change that
added this section, on top of it. Both used macOS 27.2.0 arm64 and Node 26.13.1,
which CI does not. `pnpm perf:web` passed on both.

| Asset                              |    Raw before → after | Gzip before → after | New limit (raw / gzip) |
| ---------------------------------- | --------------------: | ------------------: | ---------------------: |
| All client JS + CSS                | 2,736,376 → 2,577,786 |   857,527 → 812,884 |              unchanged |
| `/admin/tournaments/demo/settings` |     463,413 → 304,832 |   158,489 → 113,931 |      340,000 / 127,000 |

Three files used `@js-temporal/polyfill` to convert venue times and add days.
Any page that imported one of them downloaded about 160 kB. `Intl` and a few
lines in [venue-time.ts](../apps/web/src/lib/venue-time.ts) now do the same work.
The polyfill is a development dependency, and the tests compare both in eight
zones, including around their clock changes.

The other measured routes did not load the polyfill, so their sizes and limits
stay. Pages without a limit, such as creating a tournament and convention
settings, did load it.

## Long lists at 2,048 players on 2027-01-02

Before figures are from `ab8b17a4`. After figures are from the change that
added this section, on top of it. Both used macOS 27.2.0 arm64, Node 26.13.1 and
Playwright Chromium 161.0.8219.4 at 390 × 844 with the CPU slowed four times.
[bench.mjs](../scripts/large-lists/bench.mjs) ran twice on each revision in
turn. Each figure is the lower and higher of the two medians. Other work was
running on the computer, so compare the columns, not the absolute times.

| List              | Main thread before (ms) | After (ms) | Layout and style before (ms) | After (ms) |
| ----------------- | ----------------------: | ---------: | ---------------------------: | ---------: |
| Standings         |                 755–809 |    393–474 |                      510–556 |    184–227 |
| Public matches    |                 318–347 |    150–172 |                      202–218 |      54–61 |
| Player meeting    |                 366–368 |    146–183 |                      217–221 |      55–69 |
| Draft seating     |                 358–385 |    151–176 |                      228–244 |      59–68 |
| Public decklists  |                 283–301 |    175–181 |                      121–128 |         21 |
| Missing decklists |                 243–264 |     96–101 |                      133–134 |      10–11 |
| Flagged decklists |                 347–348 |    116–119 |                      193–194 |         13 |

This covers showing the list with data already loaded, not the network. The
flagged decklists now load 25 at a time, so their row is the cost once staff
have loaded all 2,048.

The [page probe](#pages-in-chromium) also ran twice on `c6284843` and twice on
this change merged with it, at loads of 4–9 and 9–13. Each figure is the lower
and higher of the two runs, at 2,048 players.

| Public page                             | Before (ms) | After (ms) |
| --------------------------------------- | ----------: | ---------: |
| Pairings shown, median                  |     701–706 |    519–565 |
| Standings shown, median                 |     454–455 |    294–348 |
| Clear the pairings search, median       |         152 |         16 |
| Expand a standing, median               |          80 |      40–56 |
| Move between standings, median          |       24–32 |      24–32 |
| Move between standings, 95th percentile |          40 |     72–120 |

The cleared search box now responds first and the rows follow, so 16 ms is the
box alone. A jump to the far end of the standings is slower because the browser
draws rows it had skipped.

The player meeting has pages of 100. The others keep every row on the page and
let the browser skip groups outside the view. A first version used
`@tanstack/react-virtual`. It was faster for the last three lists (114–128,
66–73 and 77–79 ms), but added 50 kB, put `/tournaments/demo` over its limit,
and lost browser Find and, when a list grew past 100 rows, keyboard focus.

`pnpm check:performance` passes with no limit changed. Against `382ef473`, the
later `main` this change was merged with, total client JS and CSS went from
2,582,637 to 2,587,262 bytes, and `/tournaments/demo` from 251,673 to 254,299.

## Core package and chunk groups on 2027-01-02

The entry still held code few pages need. The alerts on every page imported
one hook from a file that also loaded the card catalog, with its gzip, hashing
and IndexedDB code. Two routes' `validateSearch` came from view files. The
account setup dialog was part of the root.

Before figures are `ab8b17a4`. After figures are the whole pull request that
added this section, on top of it, before `71a069b8` was merged in from `main`.
That merge moved each web figure by less than 0.1%. Both used macOS 27.2.0
arm64, Node 26.13.1 and pnpm 11.9.0. `pnpm perf:web` and `pnpm perf:native`
passed there on both revisions. CI uses Linux and Node 24.

### What changed

- `@paper-pairings/core` declares `"sideEffects": false`. The card catalog and
  player writes moved to `@paper-pairings/core/card-catalog` and
  `/player-writes`. `useMyAlerts` has its own file.
- `paymentReturnSearch`, the tournament lifecycle values and the Markdown
  typography classes have files without components.
- The account setup dialog, the date filter's calendar and the convention
  page's Markdown renderer load when needed. Account setup still blocks the
  page while its dialog downloads, and offers a reload or sign-out if that
  fails.
- Styles for the hold button, progress bar, roster, decklist editor and
  Markdown editor load with their component.
- Three chunk groups in [vite.config.ts](../apps/web/vite.config.ts) merge
  small lazy chunks.

### Total JS and CSS per page

The entry plus the route and its layouts. All 36 production routes fell on
gzip, by 3.3 to 84.9 kB. No route loads more files than before.

| Page                    |    Raw before → after | Gzip before → after | Files   |
| ----------------------- | --------------------: | ------------------: | ------- |
| Tournament finder       | 1,308,388 → 1,201,420 |   388,563 → 351,742 | 45 → 23 |
| Tournament details      | 1,173,608 → 1,149,027 |   348,339 → 336,428 | 46 → 30 |
| Player match page       | 1,165,519 → 1,155,299 |   346,448 → 339,630 | 43 → 31 |
| Decklist                | 1,156,069 → 1,142,434 |   340,430 → 334,223 | 30 → 20 |
| Player settings         | 1,121,170 → 1,116,710 |   327,736 → 324,416 | 20 → 18 |
| Convention details      | 1,502,042 → 1,218,241 |   442,724 → 357,868 | 54 → 28 |
| Sign in                 |   1,055,765 → 900,876 |   302,665 → 252,748 | 5 → 4   |
| Organizer event list    | 1,340,169 → 1,231,199 |   399,118 → 361,271 | 55 → 30 |
| Organizer overview      | 1,234,446 → 1,204,681 |   371,997 → 357,931 | 57 → 39 |
| Organizer pairings      | 1,472,511 → 1,373,296 |   451,067 → 415,463 | 82 → 53 |
| Organizer registrations | 1,462,508 → 1,354,676 |   445,477 → 407,355 | 77 → 50 |
| Organizer standings     | 1,429,344 → 1,324,948 |   436,249 → 399,950 | 75 → 50 |
| Organizer settings      | 1,361,062 → 1,325,042 |   416,193 → 398,369 | 75 → 47 |

A convention with a description loads its Markdown renderer in a second step.
Opening a date filter loads the calendar.

### Budgets

Route rows count only code outside the entry. Most rose because shared code
left the entry, while every page total above fell. The convention row is new
and catches its Markdown renderer loading up front again.

| Asset                                   |        Raw before → after / limit | Gzip before → after / limit | Files before → after / limit |
| --------------------------------------- | --------------------------------: | --------------------------: | ---------------------------: |
| Entry JS                                |       887,043 → 736,053 / 850,000 | 273,906 → 224,823 / 262,000 |                    2 → 1 / 4 |
| Entry CSS                               |       167,763 → 163,940 / 174,000 |    28,163 → 27,377 / 29,000 |                    1 → 1 / 3 |
| All client JS + CSS                     | 2,585,085 → 2,574,358 / 2,780,000 | 814,565 → 804,438 / 875,000 |              169 → 138 / 150 |
| `/`                                     |       253,582 → 301,427 / 325,000 |   86,494 → 99,542 / 107,000 |                 42 → 21 / 27 |
| `/tournaments/demo`                     |       118,802 → 249,034 / 270,000 |    46,270 → 84,228 / 91,000 |                 43 → 28 / 34 |
| `/tournaments/demo/play`                |       110,713 → 255,306 / 276,000 |    44,379 → 87,430 / 94,500 |                 40 → 29 / 35 |
| `/tournaments/demo/decklist`            |       101,263 → 242,441 / 262,000 |    38,361 → 82,023 / 88,500 |                 27 → 18 / 24 |
| `/conventions/demo`                     |       447,236 → 318,248 / 342,000 | 140,655 → 105,668 / 114,000 |                 51 → 26 / 32 |
| `/admin/tournaments/demo`               |       179,640 → 304,688 / 329,000 |  69,928 → 105,731 / 114,000 |                 54 → 37 / 43 |
| `/admin/tournaments/demo/pairings`      |       417,705 → 473,303 / 508,000 | 148,998 → 163,263 / 175,000 |                 79 → 51 / 57 |
| `/admin/tournaments/demo/registrations` |       407,702 → 454,683 / 489,000 | 143,408 → 155,155 / 167,000 |                 74 → 48 / 54 |
| `/admin/tournaments/demo/settings`      |       306,256 → 425,049 / 457,000 | 114,124 → 146,169 / 157,000 |                 72 → 45 / 51 |
| Markdown editor                         |       690,824 → 674,471 / 730,000 | 211,428 → 207,752 / 230,000 |                   7 → 7 / 13 |

Fewer preload links made every server response smaller.

| Path                                    | HTML before | HTML after / limit |
| --------------------------------------- | ----------: | -----------------: |
| `/`                                     |      34,209 |    31,595 / 36,000 |
| `/tournaments/demo`                     |      15,485 |    13,575 / 16,000 |
| `/tournaments/demo/play`                |      16,907 |    15,519 / 18,000 |
| `/tournaments/demo/decklist`            |      15,554 |    14,432 / 17,000 |
| `/conventions/demo`                     |      16,325 |    13,243 / 15,000 |
| `/admin/tournaments/demo`               |      16,351 |    14,284 / 17,000 |
| `/admin/tournaments/demo/pairings`      |      19,403 |    16,024 / 18,500 |
| `/admin/tournaments/demo/registrations` |      18,812 |    15,713 / 18,000 |
| `/admin/tournaments/demo/settings`      |      18,497 |    15,262 / 17,500 |

The web check also fails if the payment return page, the account setup dialog,
the card catalog or the player writes appear in an entry chunk.

Native bundles barely changed: 9,290,948 bytes of Hermes on iOS (+39) and
9,388,350 on Android (-138). Metro includes every file either way. Native
screens no longer load the card catalog or player writes just by importing
another hook from the package, but no launch time was measured.

### Sentry now fits

A separate build that kept `Sentry.init` had 799,829 raw and 246,969 gzip
bytes of entry JS, and 2,637,696 and 826,640 for all client code. All are
inside the limits above, which leave about 6% for it in the entry. Production
builds [still leave it out](error-monitoring.md#web-appsweb--sentrytanstackstart-react).

### Chunk groups

The leak fixes alone made every page smaller, but organizer pairings then
loaded 109 files. The groups are claimed in this order.

1. `index` takes what the entry needs, by Rolldown's `$initial` tag. Later
   groups can then hold only lazy code. Without it the same groups split the
   entry into 5 files and added 56 kB of gzip to it.
2. `icons` takes the remaining Lucide icons.
3. `shared` takes code that at least 14 lazy chunks use. Mean gzip per page was
   within 1 kB for 12, 14 and 17. A threshold of 24 added 3 kB and 12 files.

### Options not taken

- Clerk's theme import stays in `app.css`. Without it, entry CSS falls by 328
  raw and 39 gzip bytes. A separate sign-in stylesheet would cost more.
- `entriesAware` groups with a 5,000-byte merge threshold kept lazy code out of
  the entry this time, but combined unrelated pages. Organizer pages
  grew by 17 to 110 kB of gzip over the fixes alone.
- A group for organizer views saved 1 to 19 more files there and added 24 kB of
  gzip to the finder, which shares its dependencies.

## Large fields on 2027-01-02

First measurements of four gaps: many live subscribers, late Swiss rounds, a
full Draft and a full decklist deadline, each at 2,048 players, and the
largest web pages in Chromium. Measured on this branch over `71a069b8`, on an
Apple M4 Pro with macOS 27.2.1, Node 26.13.1, the local Convex backend
`precompiled-2026-12-21-26984c6` and synthetic data. The rehearsal guide names an older backend build, so use this
one to compare. Nothing ran against a deployment.

Other work was running on the same machine, with a load average of 4–16 on 14
cores. Earlier runs at loads of 30–60 took up to six times as long. Bytes,
documents and calls matched between runs, except in bursts, where Convex merges
reruns differently each time. Treat the times as one sample, not a target. No
budget or CI limit was added.

### What needs attention

- **A timer change reruns every open Player View.** Starting, pausing or
  resuming reran 399 queries for 130 watchers, six for each of the 64 players,
  because those queries read the tournament. The players had wide screens, with
  every panel open. A phone left on the Match tab holds about half of those
  queries. All 2,048 players watching would mean about 12,000 runs per press,
  or about 6,000 on phones. Those totals and the phone's share come from the
  code and arithmetic, not a measurement. An event that collects decklists adds
  one more query per player, also not measured.
  Since the clock moved to its own document, only a round's first start still
  does this ([results](#subscribers-with-a-separate-clock)).
- **Each result rereads the whole round.** The public match list, the board
  and the pairing list read about 1.27 MiB each. Visitors share one cached
  answer. Organizers do not, so every organizer on the Pairings page adds 2.5
  MiB per result. 64 results made subscribers read between 27 and 42 MiB in
  three runs. Rounds now load in slices, so a result rereads one of 16
  ([results](#subscribers-with-sliced-rounds)).
- **Three calls use half of the database call limit.** `listDraftSeats` and
  `undoDraft` make about 2,110 of 4,096 calls at 256 pods. The first looks up
  each player separately. The second deletes each seat separately. Completing a
  round again after a rewind makes 2,119 calls and also reads 53% of the byte
  limit.
  Completing again no longer does. With versioned standings it made 77 calls in
  a four-round event, merged with `49a5538b`.
- **Completing a round can run out of time on a busy machine.** Convex allows
  one second of JavaScript. Completion used 78 ms in round 1 and 116 ms in
  round 16 on a quiet machine. With other work running, two calls took 592 and
  855 ms, and one run at a load of 45 was stopped at the limit. Watch this on a
  deployment. A first completion uses at most 35% of any read limit.
- **Clearing the search on the public pairings page takes 152 ms** at the
  median with the processor slowed four times, and expanding a standing takes
  80 ms. Both are under the 200 ms usually called good.

### Subscribers

130 WebSockets with 792 subscriptions: 64 players on wide screens, 64 visitors and two
organizers with their own accounts. Each holds the queries its page holds
([recorded](../scripts/field-size/watchers.mjs) from the real pages) for an
event without decklists. Organizers drop the list of unpaired players once the
round is published. The load was 11–16. Three runs watched the same 64
tables. Apart from the burst and the cached answers on connecting, they read
the same amounts.

A watcher's time runs from sending the write until it has everything it waits
for. For a burst, the clock starts at the last group of eight writes.
**Timed** counts the watchers a step waits for. The others also rerun queries,
which the counts include. Times include decoding, and about 32 watchers share
each of four worker threads, so the slower ones also waited for their
neighbours. Real browsers would not.

| Step                      | Timed                          | Query runs | Cached | Read (MiB) | p50 / p95 / slowest (ms) |
| ------------------------- | ------------------------------ | ---------: | -----: | ---------: | -----------------------: |
| Everyone connects         | 130                            |        667 |    125 |      13.94 |    1,296 / 1,297 / 1,301 |
| Publish pairings          | 128, players and visitors      |        266 |    126 |      11.47 |      616 / 1,979 / 2,070 |
| One result                | 67, lists and the player       |          8 |     63 |       6.29 |          181 / 200 / 204 |
| 64 results, eight at once | 74, lists and the last players |         45 |    247 |      26.65 |          523 / 546 / 551 |
| Start timer               | 130                            |        399 |    189 |       9.29 |      650 / 1,936 / 2,493 |
| Pause timer               | 130                            |        399 |    189 |       9.29 |      734 / 2,319 / 2,810 |
| Resume timer              | 130                            |        399 |    189 |       9.29 |      726 / 2,057 / 2,798 |
| Score 959 tables in bulk  | 121, lists and their players   |        185 |    252 |      29.19 |    1,560 / 1,606 / 1,614 |
| Complete, standings held  | 2, organizers only             |        399 |    189 |       7.20 |      1,116 for the later |
| Release standings         | 64, players                    |        264 |    126 |       7.30 |      693 / 1,167 / 1,623 |

#### Subscribers with a separate clock

The figures above predate [splitting the event documents](adr/0006-split-event-documents.md).
The same probe on that change merged with `87e5ee25`, one run at a load of 2–5:

| Step         | Query runs | Cached | Read (MiB) | p50 / p95 / slowest (ms) |
| ------------ | ---------: | -----: | ---------: | -----------------------: |
| Start timer  |        329 |    189 |       7.57 |      541 / 1,772 / 2,161 |
| Pause timer  |         67 |     63 |       2.84 |           62 / 155 / 196 |
| Resume timer |         67 |     63 |       2.84 |          113 / 157 / 181 |

Pausing and resuming now rerun only the event header and the organizer's board.
The first start also marks the round as started, so its other queries still
rerun once. The run counts repeat, but this machine was quieter than in the
earlier runs, so don't compare the times closely.

#### Subscribers with sliced rounds

The match lists now load a round in slices of 64 matches, so 2,048 players take
16 subscriptions per list, and the 130 sockets hold 1,782 in all. The same probe
on that change merged with `49a5538b`, one run at a load of 5–8:

| Step                      | Query runs | Cached | Read (MiB) | p50 / p95 / slowest (ms) |
| ------------------------- | ---------: | -----: | ---------: | -----------------------: |
| Publish pairings          |        311 |  1,071 |       6.57 |      676 / 2,288 / 3,358 |
| One result                |          8 |     63 |       0.28 |             58 / 59 / 59 |
| 64 results, eight at once |        161 |  1,099 |       9.26 |          184 / 244 / 254 |
| Start timer               |        374 |  1,134 |       5.01 |      596 / 2,850 / 3,800 |
| Pause timer               |         67 |     63 |       0.32 |           80 / 149 / 154 |
| Resume timer              |         67 |     63 |       0.32 |           98 / 148 / 153 |
| Score 959 tables in bulk  |        223 |  1,113 |       5.81 |    1,073 / 1,620 / 1,905 |
| Complete, standings held  |        374 |  1,134 |       5.49 |      2,115 for the later |
| Release standings         |        309 |  1,071 |       7.06 |    1,104 / 3,461 / 4,537 |

One result now reads 0.28 MiB instead of 6.29. A change to the round itself,
such as publishing it or its first timer start, reruns every slice: more
queries, mostly answered from the cache, for fewer bytes in total. The slowest
watchers waited longer for those steps and for released standings than in the
first runs. This is one run at a different load, so that may be noise.

### Late rounds

Sixteen rounds, the most one phase allows, with no repeat opponent. From one
run at a load of 4–8. Eleven rounds is the default for this size.

| Call                         | Round | Client (ms) | JavaScript (ms) | Read (MiB) | Calls | Closest limit         |
| ---------------------------- | ----: | ----------: | --------------: | ---------: | ----: | --------------------- |
| Complete                     |     1 |         316 |              78 |       4.18 |    71 | 29% documents read    |
| Complete                     |    11 |         438 |             113 |       6.25 |    72 | 35% documents read    |
| Complete                     |    16 |         515 |             116 |       6.58 |    72 | 35% documents read    |
| Pair                         |     2 |         297 |              51 |       2.36 |    67 | 19% documents written |
| Pair                         |    11 |         409 |              59 |       2.96 |    67 | 19% documents written |
| Pair                         |    16 |         526 |              69 |       3.30 |    67 | 19% documents written |
| Staff standings              |    16 |         200 |              67 |       3.36 |    64 | 19% bytes read        |
| Public standings             |    16 |          96 |              37 |       2.47 |    59 | 14% bytes read        |
| Rewind round 16              |     — |         290 |              74 |       5.65 | 1,095 | 32% documents read    |
| Complete round 15 once again |     — |         649 |             123 |       9.36 | 2,119 | 53% bytes read        |

Each round adds about 0.07 MiB to every read of the standings, because each of
the 2,048 rows lists one more opponent. That growth is steady and small.

The pairing and ranking functions alone take a few milliseconds
(`pairing.bench.ts`, at a load of 7).

| Case at 2,048 players                   | Mean (ms) | 99th percentile (ms) |
| --------------------------------------- | --------: | -------------------: |
| Pair round 11                           |      0.13 |                 0.36 |
| Pair round 16                           |      0.15 |                 0.66 |
| Rank after round 10                     |       6.6 |                 14.0 |
| Rank after round 15                     |       8.1 |                  9.1 |
| Two odd halves, unreachable in an event |      38.8 |                 50.0 |

The simulated late rounds never needed the slow search, because fresh
opponents are plentiful. The last case is the slowest arrangement tried, and no
event can reach it: every player has already met over a thousand others, while
an event has at most 128 rounds. It bounds the search.

```sh
pnpm --filter @paper-pairings/backend exec vitest bench --run --reporter=verbose convex/pairing.bench.ts
```

Without `--reporter=verbose` Vitest prints no times.

### Draft

256 pods of eight, from one run at a load of 6–8.

| Call                    | Client (ms) | Read (MiB) | Calls | Closest limit          |
| ----------------------- | ----------: | ---------: | ----: | ---------------------- |
| `startDraft`, twice     |   157 / 166 |       0.90 |    62 | 13% documents written  |
| `listDraftSeats`, twice |   158 / 168 |       1.38 | 2,110 | **52% database calls** |
| `undoDraft`             |         105 |       1.17 | 2,113 | **52% database calls** |
| `startDeckBuilding`     |          15 |       0.00 |    61 | 1% database calls      |
| Pair pods, rounds 1–3   |     310–410 |  2.92–4.67 | 67–68 | 32% documents read     |
| Complete, rounds 1–3    |     318–403 |  4.18–5.72 | 71–72 | 35% documents read     |

### Decklists

2,048 different lists, eight at a time, with one organizer watching who is
missing. 128 lists name an unknown card. The load was 4–9.

| Work                     |  Runs | Read in total (MiB) | Largest run (MiB) | Time                              |
| ------------------------ | ----: | ------------------: | ----------------: | --------------------------------- |
| Submit                   | 2,048 |              546.02 |              0.33 | p50 58, p95 107, slowest 291 ms   |
| Who is missing, live     |   149 |              153.53 |              1.15 | Last submission shown after 68 ms |
| Open and load the review |   257 |              239.21 |              1.05 | 9.2 s for all pages               |

No submission conflicted or failed. The review shows only lists that need a
look, but it checks eight at a time in turn, so finding 128 among 2,048 took
257 requests. An earlier run at a load of 42 needed 59 seconds. An organizer
with the missing list open reads the whole roster again as lists arrive. Convex
combined the 256 groups of submissions into 149 rereads.

These figures predate the
[catalog and review redesign](#card-catalog-and-decklist-review-on-2027-01-02).
The same probe on the merge of the two, at a load of 3–5, with the review
loading 25 lists at a time as the page now does:

| Work                     |  Runs | Read in total (MiB) | Largest run (MiB) | Time                              |
| ------------------------ | ----: | ------------------: | ----------------: | --------------------------------- |
| Submit                   | 2,048 |               14.47 |              0.01 | p50 43, p95 53, slowest 69 ms     |
| Who is missing, live     |   130 |              133.90 |              1.15 | Last submission shown after 94 ms |
| Open and load the review |     6 |                0.38 |              0.07 | 106 ms for all pages              |

### Pages in Chromium

```sh
cd apps/web
node e2e-layout/field-speed.mjs           # processor slowed four times
node e2e-layout/field-speed.mjs --cpu 1
```

The [probe](../apps/web/e2e-layout/field-speed.mjs) opens the real pages with
synthetic answers in Chromium 161, five fresh pages each, slowed four times, at
a load of 7–10. **Shown** runs from the arrival of the script, or for public
Standings from the press on its tab, until the first frame with every row has
been drawn. Key times come from Event Timing, which reports nothing under 16
ms.

| Page                |  Rows | Elements | Shown with 16 players / 2,048, median (ms) |
| ------------------- | ----: | -------: | -----------------------------------------: |
| Public pairings     | 1,024 |    9,364 |                                  523 / 719 |
| Public standings    | 2,048 |   20,621 |                                   47 / 469 |
| Organizer pairings  |    25 |      705 |                                  553 / 577 |
| Organizer standings |    25 |      663 |                                  543 / 548 |

Key times at 2,048 players, as median / 95th percentile / slowest (ms). The
search is for one player. Every name matches until its four digits, so those
are the keys that remove rows.

| Page                | Keys that match everyone | Keys that remove rows | Other action                      |
| ------------------- | -----------------------: | --------------------: | --------------------------------- |
| Public pairings     |             16 / 32 / 32 |          16 / 32 / 32 | Clear the search, 152 / 160 / 160 |
| Public standings    |                no search |                     — | Expand a row, 80 / 88 / 88        |
| Organizer pairings  |             32 / 40 / 40 |          32 / 48 / 48 | Clear the search, 32 / 48 / 48    |
| Organizer standings |             32 / 32 / 32 |          32 / 32 / 32 | Clear the search, 32 / 32 / 32    |

The organizer pages show 25 rows at a time, so the field barely changes them.
This leaves out the network, the server and hydration of server-rendered HTML,
which the harness does not use. It is also not a phone. Measure INP on real
devices before setting a target.

## Smaller home page HTML on 2027-01-02

Before figures are from `8c1bfb79`. After figures are from the change that
added this section, merged with it. Both used macOS 27.2.1 arm64 and Node
26.13.1, which CI does not. `pnpm perf:web` passed on both.

| Path | HTML before → after |       New limit |
| ---- | ------------------: | --------------: |
| `/`  |     31,595 → 12,914 | 36,000 → 15,000 |

The server sent the schedule's empty toolbar and table, which then waited for
data in the browser anyway. [The table](../apps/web/src/components/tournaments/tournament-table.tsx)
is now a skeleton until its first answer. `/conventions/demo` grew by 130 bytes
and the other seven pages did not change size. Total client JS and CSS grew by
1,647 raw bytes and 873 gzip bytes.

## Native bundle and launch work on 2027-01-02

Before figures are from `ab8b17a4`. After figures are from the change that
added this section, on top of it. Both used macOS 27.2.0 arm64, Node 26.13.1
and `pnpm perf:native`, which passed on both. Merging `3749bcb1` from `main`
afterwards moved Hermes to 8,295,851 bytes on iOS and 8,268,959 on Android.

| Asset          |    Before |     After |     Change |  Old limit → new limit |
| -------------- | --------: | --------: | ---------: | ---------------------: |
| iOS Hermes     | 9,290,910 | 8,294,141 |   -996,769 | 10,000,000 → 8,700,000 |
| Android Hermes | 9,388,487 | 8,267,421 | -1,121,066 | 10,200,000 → 8,700,000 |
| iOS assets     |   120,775 |   120,775 |          0 |    130,000 (unchanged) |
| Android assets | 1,095,678 |   122,550 |   -973,128 |    1,170,000 → 131,000 |

- **Reanimated and Worklets** are gone from both apps, and account for most of
  the smaller bytecode. The app used them only for the Android tab bar, which
  now uses React Native's `Animated`, but Gesture Handler bundles both whenever
  they are installed. Expo Router's Drawer dependency would still install them,
  so `pnpm-workspace.yaml` marks Reanimated optional for it. Worklets came with
  Reanimated.
- **Lazy evaluation.** Metro's `inlineRequires` is on. It costs bytecode: the
  same code without it measured 8,113,487 bytes on iOS and 8,092,023 on
  Android. In exchange, far less runs at launch. Gesture Handler's own imports
  stay eager in `metro.config.js`: a release build crashed when Life Tracker
  opened on Android, because the package's root view needs its native module
  loaded first. `expo-notifications` stays eager too, so its retry of a failed
  token update starts at launch. A package that depends on import order can
  fail the same way, only on a device and only when its screen opens. After
  adding or upgrading a native package, open its screens in an Android release
  build.
- **Android icons.** The full Material Symbols font was 976,956 bytes. A
  subset with the app's 17 icons is 3,828.
- **Other packages.** `expo-device` and `expo-auth-session` are gone. Clerk needs
  the second only for its browser sign-in hooks, and this app uses the native
  sign-in view. `expo-glass-effect` and `@expo/dom-webview` are no longer direct
  dependencies, but Expo Router and Expo still link them.

### What runs at launch

These counts come from reading unminified exports of the same two revisions.
They cover modules whose top-level code runs when the entry, the root, tab and
Home layouts, and the Home screen load. They leave out modules that a
component first uses while rendering, so they show the work that no longer
happens up front. They are not a launch time.

| Platform | Modules before | Modules after | Source before | Source after |
| -------- | -------------: | ------------: | ------------: | -----------: |
| iOS      | 1,853 of 2,954 |  111 of 2,589 |       10.8 MB |       0.3 MB |
| Android  | 2,202 of 2,949 |  111 of 2,575 |       12.6 MB |       0.3 MB |

Expo Router already loaded each screen on first visit, so the scanner and its
camera code never ran at launch. The cost was in shared packages.

### Requests

- **Settings, registration and consent changes** send one HTTP request instead
  of two. In a browser against the dev deployment, switching a profile setting
  sent only its mutation and survived a reload.
- **Push registration** sends nothing on return to the app unless the account,
  permission, environment or device token changed, or an hour has passed.
- **Home** loads the tournament list while the server confirms the session, which
  removes one round trip from a signed-in launch.

## Card catalog and decklist review on 2027-01-02

Before figures are from `ab8b17a4`. After figures are from the change that
added this section. Both used the Scryfall export of 10:06 UTC that day, with
36,698 names, on macOS 27.2.0 arm64.

Database figures come from an isolated local backend. Each event is Modern
with one list per player. Every list names 35 different cards drawn at random,
so lists share fewer cards than real ones would. Ten lists hold a banned card.

| Read                                    |                Before |           After |
| --------------------------------------- | --------------------: | --------------: |
| One list, checked against the catalog   |             326,123 B |         9,030 B |
| Flagged-list panel, opened, 300 lists   | 38 runs, 44,726,297 B | 1 run, 33,623 B |
| Flagged-list panel, opened, 2,048 lists |          not measured | 1 run, 33,547 B |

The panel now reads only flagged lists, so its cost follows their number and
not the size of the field. It loads 25 at a time and stops. Before, it kept
loading until it held every page of the field.

The work moved to the moments when a flag can change. A catalog with new
gameplay content takes about 19 writes of up to 2,000 rows each. They are
250 ms apart because the local backend refuses more than 4 MiB of writes per
second, and unpaced imports sometimes passed that. A whole refresh from
Scryfall, download included, took 16 to 39 seconds locally. Checks use the old
catalog until it finishes. Each recheck batch of 25 lists read 219,988 bytes.
A field of 2,048 took about 40 seconds and 300 lists took 7.

Decoding the downloaded catalog, median of five in headless Chromium:

| CPU         | Longest block before → after | Total before → after |
| ----------- | ---------------------------: | -------------------: |
| Full speed  |                29.8 → 8.4 ms |       30.3 → 19.7 ms |
| 4× slowdown |              125.1 → 10.2 ms |     126.5 → 111.7 ms |

The native decoder uses the same slices. It has not been timed on a device.

## Native startup on a physical device

No startup time has been recorded yet, and no check here measures one. Exports
only bound the size of the bundle. Use these steps so that two people, or two
builds, get comparable numbers. Simulators, emulators and development clients
do not count: they skip the release bytecode or run on a laptop's processor.

### Set up once per phone

- [ ] Use one named iPhone and one named Android phone, preferably the slowest
      supported model of each. Record the model, OS version, battery level and
      free storage. Charge above 50% and turn off Low Power Mode or Battery
      Saver.
- [ ] Install a release build: the `testflight` profile on iOS, `preview` or
      `production` on Android. Record the EAS build ID, app version and commit.
      When comparing builds, use the same profile for both.
- [ ] Record the newest update on that build's channel
      (`eas channel:view <channel>`), or note that there is none. The
      app downloads an update during one launch and runs it from the next, which
      would change the JavaScript being timed. Publish nothing to the channel
      until the last launch, then check that the newest update is still the same.
- [ ] Join an unlisted test event with a synthetic player. Start round one so
      the home screen has one live event.
- [ ] Use the same Wi-Fi network throughout. Turn on Do Not Disturb and close
      every other app.
- [ ] Open the app once after installing it, sign in, wait for the home screen
      and leave it open for a minute. End the app and do that once more, so that
      any update is running. The first launch after an install also compiles and
      fills caches, so time neither.

### Time each launch

Film the screen with a second phone at 240 frames a second, or 120 if that is
all it has. Screen recording on the phone itself slows the launch.

The clock starts on the frame where the finger leaves the icon. Note two times:

- **First content**: the first frame after the splash screen with any text.
- **Usable**: the first frame that shows the live test event under **Your
  tournaments**. Tap it at once. If the tap does nothing, the launch was not
  usable yet, so note that and use the frame where a repeated tap works.

- [ ] **Cold**, ten times. End the app first: swipe it away on iOS, or run
      `adb shell am force-stop com.paperpairings.app` on Android. Wait 30
      seconds on the home screen, then open it from its icon.
- [ ] **Warm**, ten times. From the usable home screen, go to the phone's home
      screen, wait 30 seconds and open the app from its icon. If the splash
      screen shows, the system had ended the app. Record it as a cold launch
      and repeat.
- [ ] **Cold without a network**, three times. Turn on airplane mode before
      ending the app. Record when the app says it is offline. It must not stay
      on the splash screen or sign the player out.
- [ ] Let the phone cool between sets if it feels warm.

On Android, `adb shell am start -W -n com.paperpairings.app/.MainActivity`
prints `TotalTime`, and logcat's `Displayed` line gives the same moment. Both
stop at the first drawn frame, which is the splash screen. Record them beside
the film to tell system startup from the app's own, never instead of it.

### Record

Add a dated row per phone and launch kind to
[delivery status](delivery-status.md#recording-the-next-verification), with
the setup above. Count frames and divide by the frame rate.

| Phone, OS | Build ID, commit | Launch | Runs | First content median / slowest (ms) | Usable median / slowest (ms) |
| --------- | ---------------- | ------ | ---: | ----------------------------------: | ---------------------------: |
| _name_    | _ID, SHA_        | cold   |   10 |                                   — |                            — |
| _name_    | _ID, SHA_        | warm   |   10 |                                   — |                            — |

Keep every run, including slow ones. Ten launches are too few for a p95. When
comparing two builds, alternate them on the same phone on the same day, and
only call a difference real if the medians differ by more than the spread
within either build. Agree on a target after the first baseline.

## Maintaining the checks

- Relative to the December 17 baseline, the ceilings allowed about 6%
  growth in entry JS and total client code, 12–19% in HTML, 3.5% in Hermes
  per platform and 6–7% in native assets. File ceilings catch extra
  requests even when bytes stay flat.
- Check the latest [bundle](#core-package-and-chunk-groups-on-2027-01-02),
  [home page HTML](#smaller-home-page-html-on-2027-01-02) and
  [native](#native-bundle-and-launch-work-on-2027-01-02) measurements before
  adding dependencies or global styles. Do venue-time arithmetic with
  `venue-time.ts`, not a date library.
  Import styles used only by lazy views from their component, then
  confirm in the build output that they left the entry stylesheet.
- A route's `validateSearch`, `loader` and `beforeLoad` run in the entry.
  Import their helpers from files without components. Importing one from a
  view file puts the whole view in the entry. The root layout does too, so
  load its occasional dialogs with `lazy`.
- A file goes to one chunk whole. A hook that every page uses needs its own
  file in `@paper-pairings/core`, apart from hooks that only some pages use.
- Changing the chunk groups moves code between the entry and the route rows.
  Compare each page's total, and check that no page grew.
- Gzip totals can vary with Node's zlib build. Compare the base and
  candidate with the same toolchain and verify the Linux CI jobs before
  merging. Keep the entry asset check even if the font strategy changes.
  If the last font reference disappears, confirm the manifest still
  captures assets before changing the nonempty check.
- On failure, inspect
  the manifest, static imports and platform assets. Check for unintended
  eager dependencies, duplicated code and stale build inputs. Preserve
  coverage when renaming a route, changing its copy or upgrading a bundler.
- For intentional growth, include before/after measurements, the reason and
  the user impact in review. Change only the affected
  [limits](../scripts/performance/budgets.mjs), add a dated result with its
  revision and rerun both jobs on the integrated code. Never regenerate
  ceilings automatically. Keep historical observations tied to their builds.
- Run `pnpm exec node --test scripts/performance/budgets.test.mjs` to repeat
  the synthetic failures without building. These tests also run in `pnpm check`.
