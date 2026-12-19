# Concurrent bracket drops on loopback, 2026-12-19

All 1,024 self-drops succeeded in waves of eight in each 2,048-player
run, with standings review (F26) and with automatic publication.
Neither run reproduced the earlier exhausted retries. The runner counts
requests that exhaust Convex's internal retries. It cannot count conflicts
resolved inside Convex or establish a fix for the earlier failure.

## Reproduction

Use the [isolated field runner](rehearsals.md#milestone-4-local-field-sizes)
with Node 24.24.0 and pnpm 11.9.0. Reserve two consecutive free ports.
Run one command at a time and keep each exit status.

```sh
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
export FIELD_PORT=49841 RAYON_NUM_THREADS=2 GOMAXPROCS=2
pnpm exec node scripts/field-size/run.mjs 17 --bracket-drops --metrics --review-standings
pnpm exec node scripts/field-size/run.mjs 128 --bracket-drops --metrics --review-standings --serial-registration
pnpm exec node scripts/field-size/run.mjs 2048 --bracket-drops --metrics --review-standings --serial-registration --paced --delay-cleanup
pnpm exec node scripts/field-size/run.mjs 2048 --bracket-drops --metrics --serial-registration --paced --delay-cleanup
```

The 17-player bracket has 15 byes and only one contested table. The
128-player control exercises eight full waves. Each dropping player reads their
current match and submits its drop token. First-pass wall time and p95
include both calls. The runner retries only explicit exhausted conflicts
and keeps exit 1 even if serial recovery succeeds.

## Results on dev/pilot-readiness

At `6fc12c9efbc9907fadca0c1e4328691efc1cd33d`, all four runs passed
without serial recovery. The 17-player rewinds used 124 and 165 queries.
The 128-player rewinds used 370 and 594. Neither control samples pending
rows.

| Players | Publication | Drop calls | Exhausted | First pass (ms) | p95 (ms) | Exit | Peak KiB |
| ------: | ----------- | ---------: | --------: | --------------: | -------: | ---: | -------: |
|      17 | Review      |          1 |         0 |              32 |       32 |    0 |   19,892 |
|     128 | Review      |         64 |         0 |           3,259 |      440 |    0 |   28,084 |
|   2,048 | Review      |      1,024 |         0 |          67,066 |      570 |    0 |  196,024 |
|   2,048 | Automatic   |      1,024 |         0 |          69,130 |      587 |    0 |  179,640 |

### Full fields

Both fields registered 2,048 players serially and scored 1,024 tables
per Swiss round in waves of eight. No registration or score exhausted
retries. Three other Vitest runs were active when sampled during the
review drop phase. Other suites overlapped automatic registration but
none appeared in the sample during automatic drops. Treat the timings
as observations under different loads.

Times below are client milliseconds excluding the four-second pacing
intervals. Query counts include checks, audit and scheduling inside the
mutation. The limit was 4,096 queries per transaction.

| Publication | Operation         |  ms | Queries | Documents read / written | Jobs scheduled |
| ----------- | ----------------- | --: | ------: | -----------------------: | -------------: |
| Review      | Approve R3        | 316 |   2,121 |            4,105 / 2,050 |              0 |
| Review      | Rewind R4         | 500 |   2,130 |            8,215 / 2,055 |              2 |
| Review      | Rewind R3         | 479 |   2,130 |           10,775 / 2,056 |              4 |
| Review      | Complete R2 again | 636 |   2,128 |           11,282 / 4,101 |              0 |
| Review      | Redraw R3         | 281 |      76 |            4,107 / 1,541 |              0 |
| Automatic   | Rewind R4         | 457 |   2,130 |            8,215 / 2,055 |              2 |
| Automatic   | Rewind R3         | 380 |   2,130 |           10,775 / 2,056 |              4 |
| Automatic   | Complete R2 again | 561 |   2,128 |           11,282 / 4,101 |              0 |
| Automatic   | Redraw R3         | 250 |      76 |            4,107 / 1,541 |              0 |

In both runs every R3 table ended in a concession. All 1,024 advancing
players ranked ahead of the drops and filled the held R4 draw. Rewinding
R4 and then R3 preserved all drops. A continuing and a dropped player
each saw only R1 and R2 in their match histories. Staff standings matched
the independent Swiss calculation after recompletion. The replacement
bracket seated only the 1,024 continuing players, with each pair's Swiss
seeds summing to 1,025. One continuing player changed their name. The new name appeared
once in that draw and the original R2 pairings stayed unchanged.

Staff approved R1 and R3 and held R2 in review mode. Public standings
and one player's standings matched the first approval after each rewind,
including the original statuses. The rename reached
that approval. The original R2 preview failed release after recompletion.

Only the disposable scheduler delayed cleanup by 30 seconds. At redraw
the runner found 0 retired matches, 3,072 seats, 1,024 revisions and
1,536 standings rows pending in each run. All four counts reached zero.
The runner rechecked all 2,048 standings and the unchanged replacement
draw. Both rewinds had 1,966 queries to spare apiece.

All instances were removed. The 1 GiB disk guard, 8,192-row cleanup
scan bound and timing assertions were unchanged. Each mode ran once at
full size against local SQLite with free open registration and synthetic
identities. This leaves shared deployment behavior, client devices and
concurrent full-field registration untested.

### Earlier failures and serial controls

The [earlier runs](delivery-status.md#full-bracket-concessions-and-manual-swiss-byes-2026-12-18)
used Node 26.13.1. At `359290d3`, 12 of 1,024 concurrent automatic-mode
drops exhausted optimistic concurrency retries. Serial recovery took 845 ms.
The run exited nonzero despite successful recovery and cleanup.

The serial-drop control at `ab04738e` stopped during registration when a
SQLite journal disappeared during disk sampling. At `c2e552c7` the
automatic serial control passed (92,855 ms for the drops). Full review
runs at `7805e429` and `9cfdc517` also passed with `--serial-drops`.
These controls change drop concurrency to one.
