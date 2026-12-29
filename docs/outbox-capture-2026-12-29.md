# Timed outbox capture, 29 December 2026

On local Convex with simulated providers, every pairing alert reached
handoff within the one-minute window. The slowest took 31.531 seconds, with
two 2,048-player events and four stalled invitations. I found no delivery
defect and changed no application code.

This run does not cover the release deployment. A5 stays open in the
[roadmap](../TODO.md#milestone-3--publication-and-communications).

## Tested build

- Commit `54b6f95dcb2691d1bb25956a450308ad47780d54`. Its `packages/backend/convex`
  tree is identical to merged `main` at
  `242273298f741f18e0bcd9500a0981e80a8ef4f7` (#175).
- The commit adds three things to the [runner](../scripts/outbox/run.mjs) and
  [fixture](../scripts/outbox/fixture.ts): host load, unfinished scheduled jobs
  and a receipt replay after timing ends.
- Convex `precompiled-2026-12-17-eff3605` with SQLite, Node 24.24.0, pnpm 11.9.0,
  macOS 27.2.1 on an Apple M4 Pro with 14 cores and 24 GB.

## Reproduce

Put Node 24 first on `PATH`, install with `pnpm install --frozen-lockfile` and
pick two consecutive free loopback ports. The full run took about nine minutes.
Add `--smoke` for the single 17-player row.

```sh
pnpm exec node -v
FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend" \
  FIELD_PORT=49871 pnpm exec node scripts/outbox/run.mjs
```

The runner exits nonzero if any alert is missing, expired, duplicated or later
than 60 seconds. It also fails on more than 64 push leases, a batch over 16, an
unexpected mail outcome or a receipt that changes the attempt log. It only
prints unfinished jobs, so check that `unfinished` is empty.

## Method

The setup matches the [run through #152](delivery-status.md#timed-capture-through-152).
Each row starts a fresh backend and ran once. Accounts and synthetic capture
routes exist before timing. Four staff invitations are sending and a fifth is
queued when one mutation starts one or two tournaments with automatic
publication. In the disposable copy only, each invitation waits 10 seconds and
returns uncertain, and each push batch waits 250 ms and is accepted. Fan-out,
leases, eligibility checks, the scheduler and the 15-second sweep are the real
code.

Handoff time runs from the publication's `occurredAt` to each delivery's first
`handoffAt`. Overlap counts push handoffs made while all four mail slots were
busy.

## Handoff times

Seconds. Paired values are the two events in creation order. Load is the
one-minute host average just before release and after the queue emptied.

| Players per event | First handoff | Last handoff    | Overlap | Peak push leases | Load        |
| ----------------- | ------------- | --------------- | ------- | ---------------- | ----------- |
| 17                | 0.137         | 0.137           | 17      | 17               | 20.2 / 21.2 |
| 17 × 2            | 0.213 / 0.309 | 0.214 / 0.337   | 34      | 34               | 23.1 / 20.3 |
| 128               | 0.097         | 0.794           | 128     | 64               | 19.3 / 15.9 |
| 128 × 2           | 0.184 / 0.152 | 1.629 / 1.492   | 256     | 64               | 15.0 / 13.2 |
| 512               | 0.138         | 3.608           | 512     | 64               | 16.4 / 13.5 |
| 512 × 2           | 0.233 / 0.217 | 7.321 / 7.079   | 1,024   | 64               | 11.2 / 10.2 |
| 2,048             | 0.654         | 16.145          | 1,232   | 64               | 7.7 / 7.2   |
| 2,048 × 2         | 1.915 / 1.775 | 31.531 / 30.398 | 992     | 64               | 9.5 / 8.3   |

The slowest handoff left 28.469 seconds before expiry. The 19 December run left
24.796 and the 17 December run 11.224. These are single samples under different
host load, so they do not show a trend.

## Delivery outcomes

| Check                                      | Result                                |
| ------------------------------------------ | ------------------------------------- |
| Expected alerts                            | 8,115                                 |
| Attempts, handoffs and simulated accepts   | 8,115 each                            |
| Missing, expired or duplicate alerts       | 0                                     |
| Push batches                               | 507 of 16 recipients, 3 of 1          |
| Invitations parked after a simulated stall | 40 of 40, one handoff each            |
| Receipts during timing                     | 0                                     |
| Receipts after timing                      | 8,115 confirmed                       |
| Attempts or handoffs added by receipts     | 0                                     |
| Pending or failed work after each row      | 0 deliveries, pages or scheduled jobs |

- **Reserved slots.** Push reached its 64-lease limit from 128 players up while
  invitations held all four mail slots. In the 2,048-player rows the four
  stalls ended after about ten seconds, so later handoffs fall outside the
  overlap count.
- **Receipts.** After timing, the runner sent a simulated `confirmed` receipt
  twice for every accepted alert. The repeat changed nothing. The pending work
  check ran before this step. Negative and out-of-order receipts are covered by
  [backend tests](../packages/backend/convex/outbox.convex.spec.ts), not here.

## Contention and cleanup

Other test runs shared this machine from 06:52 to 07:01 UTC. A temporary
sampler read process CPU every five seconds. Vitest workers from other checkouts
peaked at about 9.7 of 14 cores during the 17-player rows. The first handoff in
those rows was 0.137 to 0.309 seconds, against 0.057 to 0.068 on 19 December.
I did not rerun them on an idle host to confirm the cause. A 17-player control
passed just before the full run and is not in the table.

All eight rows reported cleanup. Afterward both ports were free, no backend was
running and the temporary projects and databases were gone. Sampled disk use
peaked at 211,268 KiB.

## What this does not show

- Hosted scheduler, database and network latency, or Expo throttling. The
  fixed 250 ms delay stands in for the provider.
- Live installation selection. Synthetic routes skip the preferred-phone,
  preference and quiet-hour checks.
- Real mail, signed receipts, bounces, or arrival on iOS and Android devices.
- A safe field size. Each row is one sample.

Keep posted pairings authoritative. Repeat A5 on the release deployment before
relying on the one-minute window.

## Repository checks

With this report in place, `VITEST_MAX_WORKERS=2 pnpm check` passed with 2,901
workspace tests and 15 Node tests. The focused outbox, push, invitation and
delivery rehearsal suites passed 64 backend tests. The capture fixture also
passed a separate `tsc` run inside a temporary backend copy.
