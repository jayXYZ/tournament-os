# Registration bursts on loopback, 2026-12-29

At 2,048 players, groups of eight registering together still exhaust
Convex's conflict retries. It happened once or twice in four of five runs.
No seat was lost, duplicated or oversold in any run. A WebSocket client,
as used by the web and native apps, reconnected and resent the request by
itself. Those requests took longer but returned no error. No application
change was made.

## Cause

Every confirmed entry reads and updates the seat count on the tournament
document. That makes the capacity check exact, and it also means only one
of several simultaneous entries can commit. Convex reruns the others after
a short delay. After five failed attempts it returns
`OptimisticConcurrencyControlFailure` and stores nothing.

The function log named the tournament document in some runs and
`appCounters` in others. A new account also takes its profile number from
one shared counter, so both documents change together and Convex reports
one of them. With accounts created beforehand, as signing in does, only the
tournament document conflicted, about as often (3,077 conflicts against
2,999 to 3,199).

In every simultaneous run at a width of eight or more, exactly one request
per group succeeded on its first attempt. One player at a time, or eight
players 50 ms apart, produced no conflicts. The conflicts come from
simultaneous arrival, not from the size of the field.

## Results

`f28b591f0aa43a26c4c1235357c74ea243c21ee6` contains the application code
of `main` at `242273298f741f18e0bcd9500a0981e80a8ef4f7` and adds only
measurement tools. Runs used an M4 Pro (14 cores, 24 GB, macOS 27.2.1), Node 24.24.0, pnpm 11.9.0 and Convex
`precompiled-2026-12-17-eff3605` with SQLite. Each row is one run, in the
order they ran, one at a time.

Times are client milliseconds for the first pass. **Conflicts** counts
failed attempts inside Convex. **Exhausted** counts requests that failed
five times. **Client errors** counts requests whose client got that error.
Load is the host's one-minute average before and after. Other checkouts
ran test suites throughout, so compare timings between rows with care.

| Players |    Together | Accounts | Client | Total (ms) | p50 / p95 / max (ms) | Conflicts | Exhausted | Client errors | Load         | Exit |
| ------: | ----------: | -------- | ------ | ---------: | -------------------: | --------: | --------: | ------------: | ------------ | ---: |
|      17 |           8 | New      | HTTP   |        831 |       96 / 522 / 522 |        22 |         0 |             0 | 3.8 to 3.8   |    0 |
|     128 |           8 | New      | HTTP   |      5,718 |      121 / 408 / 626 |       181 |         0 |             0 | 4.0 to 4.0   |    0 |
|     512 |           8 | New      | HTTP   |     23,817 |    120 / 384 / 1,022 |       717 |         0 |             0 | 3.9 to 5.2   |    0 |
|   2,048 |           8 | New      | HTTP   |    107,654 |    129 / 445 / 1,089 |     2,999 |         1 |             1 | 5.0 to 5.6   |    1 |
|   2,048 |           8 | New      | HTTP   |    126,457 |    143 / 567 / 1,577 |     3,150 |         2 |             2 | 5.6 to 12.3  |    1 |
|   2,048 |           8 | New      | HTTP   |    133,316 |    148 / 554 / 1,471 |     3,199 |         1 |             1 | 13.2 to 9.9  |    1 |
|   2,048 |           1 | New      | HTTP   |     32,053 |        15 / 19 / 127 |         0 |         0 |             0 | 9.5 to 8.7   |    0 |
|   2,048 |           8 | Existing | HTTP   |    122,375 |    138 / 543 / 1,278 |     3,077 |         0 |             0 | 12.4 to 13.1 |    0 |
|   2,048 | 50 ms apart | Existing | HTTP   |     94,321 |         16 / 19 / 43 |         0 |         0 |             0 | 11.7 to 6.7  |    0 |
|   2,048 |           8 | Existing | Socket |    118,560 |    134 / 513 / 1,202 |     3,057 |         1 |             0 | 11.5 to 8.4  |    1 |
|     512 |          16 | New      | HTTP   |     38,433 |  417 / 1,164 / 1,626 |     1,283 |        22 |            22 | 10.8 to 16.5 |    1 |
|     512 |          16 | New      | Socket |     41,283 |  312 / 1,252 / 2,352 |     1,166 |        15 |             0 | 16.8 to 16.9 |    1 |

- **First pass.** Before any recovery, the seat count, stored roster and
  confirmation events matched exactly the accepted requests. Every player
  whose HTTP request failed had no registration.
- **Recovery.** Each failed HTTP request succeeded on one serial retry
  (17 to 37 ms per run at 2,048, 687 ms for 22 at 512). The runs still
  exit 1. All 16 exhausted socket requests succeeded when the client
  reconnected and resent them.
- **Seats.** Every account owned the registration its own request returned.
  A repeat request and an extra player were refused. After one player
  withdrew, four new accounts each tried for that seat from two clients at
  once. One request won in every run and the count stayed at capacity.
- **Exhaustion varies.** The run with existing accounts had none, but
  one run cannot show that creating accounts first prevents it. Sixteen
  together exhausted far more often than eight.

The serial run took about a third of the time of the groups of eight.
Most of a simultaneous group's time is Convex waiting between attempts.

## Reproduction

```sh
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
export FIELD_PORT=46281
pnpm exec node scripts/field-size/registration.mjs 17 128 512
pnpm exec node scripts/field-size/registration.mjs 2048 # three times
pnpm exec node scripts/field-size/registration.mjs 2048 --width 1
pnpm exec node scripts/field-size/registration.mjs 2048 --accounts
pnpm exec node scripts/field-size/registration.mjs 2048 --accounts --stagger 50
pnpm exec node scripts/field-size/registration.mjs 2048 --accounts --socket
pnpm exec node scripts/field-size/registration.mjs 512 --width 16
pnpm exec node scripts/field-size/registration.mjs 512 --width 16 --socket
```

See the [registration probe](rehearsals.md#registration-bursts) for its
options and checks. It uses the same isolation and 1 GiB disk guard as the
other field runs. The largest instance used 56,728 KiB. Afterward no
instance, listener or temporary directory remained.

## Limits

- These are local runs with impersonated synthetic accounts, free open
  registration and no other traffic on the event. They say nothing about
  hosted capacity. A hosted deployment has its own latency and may retry
  differently.
- The socket client was `ConvexClient` in Node. Browsers, phones, venue
  networks and what a player sees during the reconnect were not tested.
- At most 16 requests ran at once. Paid entry, approval, waitlists, private
  events, badges and sign-in itself were not measured. First sign-ins share
  the profile counter and could conflict the same way.
- The [field-size release task](../TODO.md#milestone-4--discovery-and-scale)
  stays open for hosted load and the remaining workflows.
