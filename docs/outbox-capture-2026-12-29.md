# Timed outbox capture, 29 December 2026

On local Convex with simulated providers, every pairing alert reached
handoff within the one-minute window. The slowest took 41.788 seconds, with
two 2,048-player events and four stalled invitations. I found no delivery
defect and changed no application code.

This run does not cover the release deployment. A5 stays open in the
[roadmap](../TODO.md#milestone-3--publication-and-communications).

## Tested build

- Commit `023fccc85018536c479b078b0a0f760e8d83a23f`. Its `packages/backend/convex`
  tree is identical to merged `main` at
  `242273298f741f18e0bcd9500a0981e80a8ef4f7` (#175). If a squash merge drops
  the commit, compare `git rev-parse HEAD:scripts/outbox` with
  `e0194ead9a8b095a072e24e22c848f7da3daa979`.
- The [runner](../scripts/outbox/run.mjs) and
  [fixture](../scripts/outbox/fixture.ts) now also record host load, release
  time, push leases during the mail stall and unfinished scheduled jobs. They
  replay receipts after timing ends.
- Convex `precompiled-2026-12-17-eff3605` with SQLite, Node 24.24.0, pnpm 11.9.0,
  macOS 27.2.1 on an Apple M4 Pro with 14 cores and 24 GB.

## Reproduce

Run from the repository root with Node 24 first on `PATH`. You need the cached
backend executable below and two consecutive free loopback ports. Install with
`pnpm install --frozen-lockfile`. The full run took just under ten minutes. Add
`--smoke` for the single 17-player row.

```sh
pnpm exec node -v
FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend" \
  FIELD_PORT=49871 pnpm exec node scripts/outbox/run.mjs
```

The runner exits nonzero for any of these:

- an alert that is missing, expired, duplicated or handed off at 60 seconds or later
- more than 64 push leases, or a batch over 16
- an unexpected mail outcome
- a scheduled job that failed, was canceled or never finished
- a receipt that adds an attempt or handoff, or a repeated receipt that changes
  any stored field in the report

## Method

The setup matches the [run through #152](delivery-status.md#timed-capture-through-152).
Each row starts a fresh backend. Accounts and synthetic capture routes exist
before timing. Four staff invitations are sending and a fifth is queued when one
mutation starts one or two tournaments with automatic publication. In the
disposable copy only, each invitation waits 10 seconds and returns uncertain,
and each push batch waits 250 ms and is accepted. Fan-out, leases, eligibility
checks, the scheduler and the 15-second sweep are the real code.

Handoff time runs from the publication's `occurredAt` to each delivery's first
`handoffAt`. The mail stall is the time when all four mail slots are busy.

## Handoff times

Seconds. Paired values are the two events in creation order. Load is the
one-minute host average just before release and after the queue emptied.

| Players per event | First handoff | Last handoff    | Handoffs during stall | Peak push leases during stall | Load      |
| ----------------- | ------------- | --------------- | --------------------- | ----------------------------- | --------- |
| 17                | 0.067         | 0.068           | 17                    | 17                            | 8.1 / 7.8 |
| 17 × 2            | 0.066 / 0.066 | 0.066 / 0.068   | 34                    | 34                            | 8.0 / 7.1 |
| 128               | 0.077         | 0.544           | 128                   | 64                            | 6.8 / 5.7 |
| 128 × 2           | 0.117 / 0.117 | 1.436 / 1.338   | 256                   | 64                            | 5.4 / 4.8 |
| 512               | 0.133         | 3.256           | 512                   | 64                            | 4.7 / 4.5 |
| 512 × 2           | 0.221 / 0.242 | 6.479 / 6.575   | 1,024                 | 64                            | 5.8 / 5.6 |
| 2,048             | 0.534         | 14.718          | 1,408                 | 64                            | 5.3 / 5.7 |
| 2,048 × 2         | 1.590 / 2.025 | 41.788 / 41.342 | 768                   | 64                            | 6.3 / 6.4 |

The peak over each whole row was the same as during the stall.

The slowest handoff left 18.212 seconds before expiry. An earlier full run the
same day at `54b6f95dcb2691d1bb25956a450308ad47780d54`, with the same backend
code and a less strict runner, also had no missing, expired or duplicate alerts.
The slowest handoff in the largest row has varied:

| Run                      | Slowest handoff, 2,048 × 2 | Left before expiry |
| ------------------------ | -------------------------- | ------------------ |
| 17 December, final run   | 48.776                     | 11.224             |
| 19 December              | 35.204                     | 24.796             |
| 29 December, earlier run | 31.531                     | 28.469             |
| 29 December, this report | 41.788                     | 18.212             |

The two runs on 29 December differ by ten seconds on identical backend code. I
did not isolate the cause. Do not read a trend or a safe field size from these
samples.

## Delivery outcomes

| Check                                          | Result                               |
| ---------------------------------------------- | ------------------------------------ |
| Expected alerts                                | 8,115                                |
| Attempts, handoffs and simulated accepts       | 8,115 each                           |
| Missing, expired or duplicate alerts           | 0                                    |
| Push batches                                   | 507 of 16 recipients, 1 of 2, 1 of 1 |
| Invitations parked after a simulated stall     | 40 of 40, one handoff each           |
| Receipts during timing                         | 0                                    |
| Receipts after timing                          | 8,115 confirmed                      |
| Attempts or handoffs added by receipts         | 0                                    |
| Unfinished deliveries, pages or scheduled jobs | 0 in every row                       |

- **Reserved slots.** From 128 players up, push held all 64 of its leases while
  invitations held all four mail slots. In the 2,048-player rows the stall
  ended after about ten seconds, so later handoffs fall outside it.
- **Receipts.** After timing, the runner sent a simulated `confirmed` receipt
  for every accepted alert, then sent each one again. The first copy recorded
  the confirmation. The second left every reported event, attempt and delivery
  field unchanged. [Backend tests](../packages/backend/convex/outbox.convex.spec.ts)
  cover negative and out-of-order receipts.

## Contention and cleanup

Other work shared this machine from 07:20 to 07:29 UTC. A temporary sampler read
`ps` CPU averages every five seconds, where 100% is one core. It saw no other
local Convex backend. The first two ranges below run from publication to the
last handoff.

- **2,048 row.** The sampler saw no Vitest workers. All processes used 372% to
  604%.
- **2,048 × 2 row.** One to five Vitest workers that I did not start used 99% to
  308%. All processes used 267% to 868%, and the capture backend 34% to 273%.
- **Whole run.** Vitest peaked at 844% while the 17 × 2 row was being set up.

All eight rows reported cleanup. Afterward neither port had a listener, no
capture backend was running and the temporary projects and databases were gone.
Sampled disk use peaked at 211,460 KiB.

## What this does not show

- Hosted scheduler, database and network latency, or Expo throttling. The
  fixed 250 ms delay stands in for the provider.
- Live installation selection. Synthetic routes skip the preferred-phone,
  preference and quiet-hour checks.
- Real mail, signed receipts, bounces, or arrival on iOS and Android devices.

Keep posted pairings authoritative. Repeat A5 on the release deployment before
relying on the one-minute window.

## Repository checks

`VITEST_MAX_WORKERS=2 pnpm check` passed with 2,901 workspace tests and 15 Node
tests. The focused outbox, push, invitation and delivery rehearsal suites passed
64 backend tests. The capture fixture also passed a separate `tsc` run inside a
temporary backend copy.
