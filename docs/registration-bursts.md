# Registration bursts on loopback, 2026-12-29

At 2,048 players, groups of eight registering together can still exhaust
Convex's conflict retries. It happened in three of five runs in the main
set below, for one to five requests each. No seat was lost, duplicated or
oversold in any run.

What the player gets depends on the app:

- **Web** registers over a WebSocket. In the same Convex client, each
  exhausted request was resent automatically and succeeded.
- **Native** sends [one HTTP request and never resends it](native-reconnect.md).
  An exhausted request returns an error with no seat stored. From the code,
  the app then shows “Could not confirm the change. Check the latest event
  before retrying.” The player must tap Register again.

No application change was made. Whether native should resend after this
specific refusal, which stores nothing, is an open decision.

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
tournament document conflicted, about as often.

In every run with groups of eight or more arriving together, exactly one
request per group committed on its first attempt. The conflicts come from
simultaneous arrival. The clean runs at 17 to 512 players do not show a
lower risk. Their 657 calls are too few to expect a failure at the rate
seen at 2,048.

## Results

`8cb70b820879a3d3ac594b81b6794df6a29187d6` contains the application code
of `main` at `242273298f741f18e0bcd9500a0981e80a8ef4f7` and adds only
measurement tools. Runs used an M4 Pro (14 cores, 24 GB, macOS 27.2.1),
Node 24.22.3, pnpm 11.9.0 and Convex `precompiled-2026-12-17-eff3605` with
SQLite. Each row is one run, in the order they ran, one at a time.

Times are client milliseconds for the first pass. **Conflicts** counts
failed attempts inside Convex. **Exhausted** counts requests that failed
five times. **Client errors** counts requests whose client got that error.
Load is the host's one-minute average before and after. Other work ran on
the host throughout, so compare timings between rows with care.

| Players |    Together | Accounts | Client | Total (ms) | p50 / p95 / max (ms) | Conflicts | Exhausted | Client errors | Load         | Exit |
| ------: | ----------: | -------- | ------ | ---------: | -------------------: | --------: | --------: | ------------: | ------------ | ---: |
|      17 |           8 | New      | HTTP   |        659 |      122 / 372 / 372 |        22 |         0 |             0 | 6.0 to 6.0   |    0 |
|     128 |           8 | New      | HTTP   |      7,423 |    126 / 493 / 1,467 |       189 |         0 |             0 | 5.9 to 5.8   |    0 |
|     512 |           8 | New      | HTTP   |     29,458 |    122 / 492 / 1,023 |       751 |         0 |             0 | 5.8 to 6.5   |    0 |
|   2,048 |           8 | New      | HTTP   |    143,286 |    169 / 641 / 1,448 |     3,266 |         2 |             2 | 7.3 to 15.0  |    1 |
|   2,048 |           8 | New      | HTTP   |    114,366 |      143 / 481 / 945 |     3,084 |         1 |             1 | 16.2 to 9.5  |    1 |
|   2,048 |           8 | New      | HTTP   |    129,222 |    147 / 567 / 1,640 |     3,192 |         0 |             0 | 9.5 to 10.6  |    0 |
|   2,048 |           1 | New      | HTTP   |     34,486 |         16 / 20 / 44 |         0 |         0 |             0 | 11.4 to 10.3 |    0 |
|   2,048 |           8 | Existing | HTTP   |    107,174 |    121 / 437 / 1,138 |     2,964 |         0 |             0 | 8.2 to 4.9   |    0 |
|   2,048 | 50 ms apart | Existing | HTTP   |    100,361 |      17 / 37 / 1,536 |        80 |         0 |             0 | 6.8 to 10.5  |    0 |
|   2,048 |           8 | Existing | Socket |    158,305 |    192 / 672 / 2,064 |     3,430 |         5 |             0 | 15.6 to 14.5 |    1 |
|     512 |          16 | New      | HTTP   |     30,428 |    257 / 868 / 1,322 |     1,081 |         5 |             5 | 14.2 to 13.0 |    1 |
|     512 |          16 | New      | Socket |     35,605 |  271 / 1,020 / 2,244 |     1,096 |         6 |             0 | 13.1 to 11.0 |    1 |

- **First pass.** Before the probe retried anything, the seat count, stored
  roster and confirmation events matched the accepted requests by ID.
  Players whose HTTP request failed had no registration. By this point the
  socket client had already resent its own exhausted requests.
- **Recovery.** Each failed HTTP request succeeded on one serial retry
  (2 in 82 ms and 1 in 18 ms at 2,048, 5 in 79 ms at 512). All 11 exhausted
  socket requests succeeded when the client resent them. The runs still
  exit 1.
- **Seats.** Every account owned the registration its own request returned.
  A repeat request and an extra player were refused. After one player
  withdrew, four new accounts each tried for that seat from two clients at
  once. One request won in every run and the count stayed at capacity.
- **Controls.** The serial run had no conflicts and took a quarter to a
  third of the time of the grouped runs with new accounts. Spacing players
  50 ms apart left 80 conflicts, none exhausted. They can still overlap
  when a request takes longer than the gap.
- **Host load.** Exhaustion did not follow load closely enough in these few
  runs to separate its effect. Results varied between identical runs.

**Socket repeat.** On the same Node version, `b16761860a10996471f379fba8bbcda7950339a3` counts every
socket each client opens, including reconnects the client does not report.
Its two socket runs exhausted 1 of 2,048 requests with eight together
(109,678 ms, load 9.0 to 10.5) and 10 of 512 with sixteen (36,082 ms, load
10.5 to 8.8). The client resent all 11 successfully. There was no other
reconnect, every seat check passed and both runs exited 1.

**Earlier set.** The same commands ran first at
`f28b591f0aa43a26c4c1235357c74ea243c21ee6`, whose probe compared events and
log lines only by count. At 2,048 the five grouped runs exhausted 1, 2, 1,
0 and 1 requests in the same order. At 512 with sixteen together, 22 HTTP
and 15 socket requests did. Spaced players had no conflicts. Every failure
recovered and every seat check passed. The Node version changed from
24.24.0 to 24.22.3 before its last three runs.

## Reproduction

Put Node 24 first on `PATH` and check it before each set. The probe also
prints the version it ran on.

```sh
pnpm exec node --version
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
other field runs. The largest instance used 56,888 KiB. Afterward no
instance, listener or temporary directory remained.

## Limits

- These are local runs with impersonated synthetic accounts, free open
  registration and no other traffic on the event. They say nothing about
  hosted capacity. A hosted deployment has its own latency and may retry
  differently.
- The socket client was `ConvexClient` in Node, which shares its connection
  code with the web app's client. The HTTP client resembles native's request
  but skips its account checks. Browsers, phones, venue networks and what a
  player sees were not tested.
- At most 16 requests ran at once. Paid entry, approval, waitlists, private
  events, badges and sign-in itself were not measured. First sign-ins share
  the profile counter and could conflict the same way.
- The [field-size release task](../TODO.md#milestone-4--discovery-and-scale)
  stays open for hosted load and the remaining workflows.
