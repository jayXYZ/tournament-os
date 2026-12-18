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
| Schedule                       |       28,738 / 35,000 |   11,491 / 15,000 |   14 / 18 |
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
the schedule pays the first request cost for the whole app. The next five
requests per path supply the warm median. Durations include consuming the
body. CI checks HTTP 200, expected shell text, the route chunk link and maximum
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
took 356.8 ms, the first schedule request 2,138.5 ms and warm medians
2.4–8.4 ms. These timings were higher than the baseline. The run used
reduced scheduling priority on a busy host, so it cannot isolate a latency
regression. Compare repeated idle-host runs before drawing a timing conclusion.

## Maintaining the checks

- Entry JS and total client code allow about 6% growth. Smaller routes have several kB
  for routine changes. File ceilings catch extra requests even when bytes
  stay flat. HTML allows roughly 12–19% for shell and preload changes.
  Hermes allows about 3.5% (roughly 330 kB) per platform and assets about
  6–7%. These allowances leave room for toolchain variation while flagging
  a large new dependency or asset.
- On failure, compare the base and candidate with the same toolchain. Inspect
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
