# Delivery status and verification

These dated records describe the builds and environments tested. Check the
[roadmap](../TODO.md) for current priorities and merge status. To add a run,
use [Recording the next verification](#recording-the-next-verification).

## Status rules

- Implemented means code exists at a named branch/revision. It may still need
  review, integration, or verification.
- Merged means the implementation is in `main`. A merge does not prove that
  the target deployment contains it or has the required configuration.
- Verified in deployment means a named workflow ran against an identified
  deployment/build and revision, with a date and recorded result. Sandbox,
  preview, live mode, browser, and native device results have separate scopes.

Use these distinctions in [the roadmap](../TODO.md). Keep branch-only work
unchecked there until merged. A historical verification record is evidence for
that exercise only. If the target or revision is missing, retain the record
and say what is unknown rather than treating it as a release check.

## Milestone 3 local capture through #175, 2026-12-29

**Passed locally.** The [Milestone 3 scenario](rehearsals.md#milestone-3-rehearsal)
ran against the application code on `main` at
`242273298f741f18e0bcd9500a0981e80a8ef4f7`, which includes #174 and #175. The
[runner](../scripts/outbox/rehearse.mjs), its
[fixture](../scripts/outbox/rehearsal-fixture.ts) and one new backend test
are at `d3fcbf03eef772e11bdf78dc84c702739ff0f637`, which changes no
application code. Three copies ran at once on macOS 27.2.1 arm64 with Node
24.24.0, pnpm 11.9.0, Playwright headless Chromium 151.0.7922.34
(America/New_York) and Convex `precompiled-2026-12-17-eff3605`, on loopback
ports 49871, 49881 and 49901 with site ports one higher. All three passed.
Notification preferences used UTC with quiet hours off. No provider was
configured. The log reader fails the run on any mail or push outside capture.

Unlike the [run through #152](#hold-retry-and-rewind), nobody stepped the
queue. The local scheduler ran fan-out, dispatch, the retry and the
reminders in real time. Alpha to Delta, Echo, Owner, Admin and Staff used
signed test tokens. Alpha, Charlie, Delta and a signed-out spectator kept
live pages open throughout.

| Step    | Observed                                                                                                                                                                                                                                                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invite  | Admin and Staff each got one captured staff invitation before joining. The event itself sent one email, to Delta. Echo could neither open nor register with that link. Opening it gave Delta no seat.                                                                                                                   |
| Hold    | Alpha and Bravo each got one start notice, with no table and a link to the event only. Player reads, public reads and the open pages named no table or opponent. Staff printed the pairing sheet and result slips with both tables.                                                                                     |
| Release | Alpha's page showed the match after 41 to 43 ms. Publishing twice made one alert each for Alpha's preferred phone and Bravo, for their own match and table. Bravo's refused alert retried after 10.027 to 10.029 s. Charlie's toast appeared once and faded. Alpha's forced reconnect replayed nothing.                 |
| Remind  | Nothing at the base deadline. Alpha and Bravo each got one reminder, 44 to 48 ms after the extended time. Replaying the check and the sweep sent nothing, before or after Alpha's report cleared both.                                                                                                                  |
| Advance | The spectator and all four players saw the same round-one standings while round two was held. Each player's history held only round one. Lists stayed private.                                                                                                                                                          |
| Ghost   | In round two Bravo sat at another table. When both came due, Bravo got a reminder and Alpha's flagged table did not. It stayed unresolved.                                                                                                                                                                              |
| Rewind  | Bravo's pending retry was suppressed for `assignment` with one handoff. Replaying finished fan-out, the deadline checks and the sweep sent nothing. Alpha's alert reference stopped resolving, the open score form closed and a direct report failed with "Match not found". Standings went back to "No standings yet". |
| Replace | The corrected slip swapped that table's winner in the standings during the new hold. Both matches had new IDs and no empty flag. Alpha and Bravo each got one alert for their new table after release, and no old reminder carried over. Alpha's score form opened blank and the old reference stayed dead.             |
| Finish  | Public ranks matched Staff. Outsiders still could not read pairings. All four players could, and their histories held the corrected round-one results and the replacement round. The spectator's open page gained three lists, with Alpha's correction and without Delta's paper exception.                             |

Each run made 12 push handoffs for the event, two refusals and ten
acceptances, with no duplicate acceptance. The three player pages announced
only their own start, assignments and, for Alpha, one reminder.

A second event returned a permanent refusal for Alpha and lost Bravo's
response, both through capture routes. Bravo's alert parked, refused an
operator retry and accepted the same receipt twice as one confirmation.
Alpha's operator retry sent once and could not repeat. Cancelling with
round two held kept round one readable and hid round two and every list.
The local scheduler recorded no failed jobs in either event.

The rehearsal found no application defect. An earlier version of the
runner failed once in a reviewer's eight runs, waiting to see the brief
disconnected state. I could not reproduce that in 24 forced disconnects.
The runner now waits for a new connection instead, and no later run has
failed there. To check that it can fail, I also broke list timing, the
rewind check and the reconnect baseline one at a time in that earlier
version. It failed at the matching step each time, and I restored the code.

The [backend scenario](../packages/backend/convex/deliveryRehearsal.convex.spec.ts)
now also covers the operator resend and cancelling a later hold. The
[focused commands from 17 December](#publication-and-delivery-logic) passed
136 backend, 19 web and 66 native tests. At
`d3fcbf03`,
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,902 Vitest and 15 Node tests.

**Limits.** The runner pins the seats and moves the round clock back, so
round one's extended deadline falls eight seconds later. Bravo's
round-two reminder goes out before the rewind, and the replacement round
never starts its clock. No reminder is therefore pending at the rewind or
the finish, and the run ends before the superseded clock jobs come due.
The backend scenario runs those jobs on its fake clock. It also covers the
exact timings, retiring an invalid phone token and cancelling with an
alert pending. Neither rewinds during an unfinished fan-out.

Pairing alerts for Bravo, and for Alpha in the second event, used capture
routes because phones registered here always accept. The 15-second
recovery sweep was called by hand, so its cron did not run. The web app
has no route for alert links or for a single round, so the runner checked
those through `push.resolve` and `getPublicMatches`. Local adapters
replaced Clerk and server rendering. The hosted deployment, both Clerk
token paths, provider receipts, controlled inboxes and physical devices
remain unverified. A5 was not repeated.

**Cleanup.** Each runner removed its database, project copy and socket
directory. The ports were free afterward and no `.field-` directory
remained. Sampled disk use peaked at 19,868 KiB per run.

## Milestone 2 on merged main through #175, 2026-12-29

**Passed locally on the first run.** Web, backend and the unchanged
[runner](../scripts/pilot/run.mjs) were all at
`242273298f741f18e0bcd9500a0981e80a8ef4f7`, the tip of `main` after #174
and #175. The run covers the software steps of the
[Milestone 2 scenario](rehearsals.md#milestone-2-rehearsal). It is local
evidence only and does not cover the hosted build or pilot equipment.

I followed the [local procedure](rehearsals.md#combined-local-rehearsal)
on macOS 27.2.1 arm64 with Node 24.24.0, pnpm 11.9.0, Playwright 1.62.1,
headless Chromium 151.0.7922.34, Python 3.15.2 and Poppler 26.11.0.
The machine defaults to Node 26, so I put pnpm's cached Node 24 first on
`PATH` for the rehearsal and checks. Both `node -v` and `pnpm exec node -v`
reported `v24.24.0`. Convex `precompiled-2026-12-17-eff3605` listened on
loopback ports 49721 and 49722. Playwright served the web bundle in memory
on origin 49723. Owner, Admin, Staff A, Staff B, sibling-only staff and
two players had separate synthetic identities. The other entrants were
guests. Staff B also played. No hosted data, provider or live deployment
was involved.

### Standard event `V4WH89`

- **Held and released data.** Player View, match history, the public
  results query and the refused staff board exposed no held seats before
  or after the table swap and late admission. Both held table PDFs matched
  the draw. Late entry 17 took a 0–2 loss for the missed round and no
  match points. On release, acknowledgment took 37.1 ms, the live assignment
  82.0 ms and the visible title 87.2 ms. One local reading does not
  settle #124.
- **Staff tools.** The five-minute extension reached Overview and Player
  View without a score or conduct entry. The warning left scores open.
  Completion waited for the flagged table's missing score. Correcting the
  no-show to 1–2 kept entry 16 dropped.
- **Revocation.** The fixture deleted Staff B's membership while private
  history and a DQ confirmation were open. Both windows cleared without
  a reload. Direct links, history reads and three stale submissions failed.
  Scores, roster and conduct counts did not change. Staff B kept their
  player seat and their role in the second organization. Staff from that
  organization alone could not read the case.
- **Rewinds and correction.** Two rewinds restored round one exactly and
  left no stale table flags. The first allowed the table 1 correction from
  0–2 to 2–0. During the odd draw discarded by the second, the disconnected
  spectator page caught up on reconnect. A reinstated entry 15 and late
  entry 17 then both played. With round two generated, editing the completed
  first round failed. Round two's first played result then blocked rewind.
- **Adjudication.** Both players in the Swiss double loss stayed active.
  The quarterfinal DQ removed entry 9 and advanced entry 1. The journal
  held the decision and loss without the private ruling.
- **Standings and print.** The Python calculation matched all 128 post-DQ
  rows across eight rounds. Seven PDFs matched by text extraction. Final
  Letter and A4 sheets and the public table agreed on all 16 ranks.
  Every draw, retained score and final rank matched the
  [18 December ledger](#draw-review-and-recovery). No Swiss pair repeated.

### Four-player events, replay and cleanup

The interrupted holds (`G6D3R5`) and reviews (`3ATQY2`) sent no stale
commands with the round controls from #175. The forfeit and corrected
no-show (`DFACVP`) and the cancelled then confirmed DQ (`BMS9QQ`) matched
the journal, roster and placements.

After teardown, a fresh instance (`1AKESK`) reproduced all 47 retained
matches, including three byes, and all eight standings tables. The runner
exited zero with both cleanup messages. Afterward I found no backend
process, listener on the three ports, temporary project or scratch directory.

No failure appeared, so no application or runner code changed.
On the same revision, every stage of `pnpm check` passed with
`VITEST_MAX_WORKERS=2` (2,901 workspace tests and 15 Node tests). I ran the
static checks, backend tests and remaining tests as three parallel groups
instead of one serial command. The backend and web suites listed in the
[earlier record](#combined-local-rehearsal-through-148-2026-12-19) were included.

**Still open.** API clients handled setup, scoring, progression and most
other organizer actions in the main event, including the quarterfinal DQ.
This run did not exercise the creation and settings forms from #175.
Sign-in used local adapters. Standings released automatically. SSR, the
Nitro build, crons, the live catalog, manual standings approval and CSV
export were outside the run. The replay rebuilt competition results and
did not restore a backup. The [release candidate rehearsal](../TODO.md#before-the-pilot)
still needs hosted sign-in, deployed services, phones, assistive technology,
venue connectivity, physical printing and a human rules call. The
authenticated adjudication scenarios and native player results also stay open.

## A5 on merged main, 2026-12-29

The [timed outbox capture](outbox-capture-2026-12-29.md) passed on loopback at
`023fccc85018536c479b078b0a0f760e8d83a23f` with backend code identical to `main`
through #175. Synthetic data and capture only. No deployment or external
delivery. The release deployment run is still open.

## Web deck warnings between minute ticks, 2026-12-29

This covers the web follow-up to #170 at `e7c084ac502d26f999fd611f4892cba3077c8c16`,
on macOS arm64 with Node 24.24.0 and pnpm 11.9.0. All data was synthetic.

The [clock tests](../apps/web/src/components/player-controller/decklist/catalog-timing.test.tsx)
cover six screens. With those screens put back on the minute clock, 16 of
the 17 tests fail, each on an outdated warning. The player editor, staff
correction, review queue, free paste preview and table Companion check keep
the old warning until the next minute tick when a release is exported and
published within one minute, or reaches nine days. A release published long
after its export never lagged, so expect this with a live feed only at nine
days. The legality setting lags at nine days only. Before the fix, the
editor's draft warning was also outdated with a paste open.

All 17 pass at this commit. They use the fixture catalog, a simulated clock
and a stand-in for the queries that runs the shared checker with the client's
`now`. Warnings are unchanged 1 ms before nine days and updated 1 ms after.
Player and staff drafts and an open paste survived with no write. Player
submission stayed open until its own deadline. Five separate minute ticks
added no query key. Each editor used three in all, for no release, the
release and its expiry. [Core tests](../packages/tournament-core/src/deck-clock.test.ts)
cover a browser clock behind the release, backward clock corrections on
either side of a boundary, a short sleep and minutes with no timer.

The parts of `pnpm check` ran in parallel with `VITEST_MAX_WORKERS=2` and
passed 2,928 workspace tests (175 shared, 1,299 backend, 538 core, 244 native
and 672 web) and 15 Node tests. `pnpm perf:web` stayed within every limit
except entry CSS, at 196,122 of 195,000 bytes. That matches `main` at
`24227329` and #181 covers it.

A one-off script, not kept in the repository, drove Chromium 151.0.7922.34
against local Convex `precompiled-2026-12-17-eff3605` on the real clock. It
ran on the source committed as `7496a1e8`, before the clock correction
and Companion loading fixes. The player draft, staff review and signed-out preview changed 15, 40 and 28 ms
after expiry. They changed 58, 57 and 36 ms after a publish that began 10
seconds into a minute. The server then refused the banned draft, the editor
kept it and the saved list stayed at revision 1.

No deployment, live card feed or physical device was involved. Repeat on
the hosted build and on [physical phones](pilot-device-checks.md#player-workflow).

## Milestone 3 and A5 through #152, 2026-12-19

The [Milestone 3 scenario](rehearsals.md#milestone-3-rehearsal) ran on
pilot dev `43f92ad6d33215a3f0c0e608c93e35c9b855eda9`. The
[local runner](../scripts/outbox/run.mjs) and
[fixture](../scripts/outbox/fixture.ts) at `900f55a4` add measurement
tools only. Both checks used synthetic accounts on macOS 27.2.1 arm64
with Node 24.24.0 and pnpm 11.9.0. I put the cached Node 24 bin
directory first on `PATH` and verified `pnpm exec node -v` before testing.

### Hold, retry and rewind

The [backend scenario](../packages/backend/convex/deliveryRehearsal.convex.spec.ts)
passed with fetch blocked, an offline catalog and a simulated clock starting
17 December at 15:00 UTC. The test advanced the queue by hand.

- D alone received one captured invitation in each scenario. E could not
  use the grant. No pairing or automatic registration mail appeared.
  Staff could read the held print data and Admin saw the same two tables.
  A–D saw pending assignments, with no table or opponent. Only A's
  preferred installation and B got generic start notices.
- Publishing twice produced one assignment each for A and B. After a
  temporary refusal B had no retry at 9.999 seconds and succeeded at 10.
  A's fresh read agreed. All four players could read their matches while
  the spectator and E could not. Only A and B got reminders, at 15:13
  after their five-minute extension. Reporting cleared both actions.
  Replaying the check produced no extra handoff.
- The next hold preserved round-one standings and history. After release
  A's link worked for A alone. Rewinding after B's refusal suppressed
  B's retry for `assignment`. Replaying the old work sent nothing.
  The link returned null and the stale report failed. Round one reopened
  without completed standings. The corrected result appeared during the
  replacement hold. New matches had fresh IDs and no empty flags. A and B
  got new assignments only on release. The old link stayed invalid.
- Across the completed event, 11 push handoffs included two temporary
  refusals and nine simulated acceptances, with no duplicate acceptance.
  A could replace a list before play. During the hold only staff could
  correct it. The list directory and known code stayed private through
  round completion. Finishing exposed three lists including the correction,
  excluded D's paper exception and kept pairings restricted.
- In the separate cancellation case A's permanent refusal retired only
  the selected installation. Cancellation suppressed the operator retry
  for `access` and left matches and lists hidden. B's uncertain handoff
  parked. Applying the same simulated confirmation twice left one
  confirmed acceptance and one handoff.

The [same focused commands as 17 December](#publication-and-delivery-logic)
passed 135 backend, 19 web and 64 native tests with
`VITEST_MAX_WORKERS=2`. Client tests used mocks. Live subscriptions,
screens on a release build and physical printing were outside this run.

### Timed capture through #152

Run from the repository root with Node 24 first on `PATH`, a cached
Convex backend (`precompiled-2026-12-17-eff3605` here) and two free
loopback ports. Add `--smoke` for just the single 17-player control.

```sh
pnpm exec node -v
FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend" \
  FIELD_PORT=49871 pnpm exec node scripts/outbox/run.mjs
```

The fixture resolves its imports only in the copy. I also ran
`pnpm exec tsc -p "$scratch/tsconfig.json"` in the worktree with
a temporary backend copy under `node_modules`, the fixture in its
`convex` directory and the backend dependencies symlinked. The temporary
config extended `./convex/tsconfig.json` and included only
`./convex/fixture.ts`. This separate check passed.

Each row used a fresh SQLite backend at `http://127.0.0.1:49871` with
site port 49872. Each account registered before timing and had one
synthetic capture route. Four staff invitations were sending and a fifth
queued when the fixture started one or two tournaments in one transaction
with automatic publication. Only the disposable copy enabled capture mail,
restored the 15-second outbox sweep and delayed the adapters by 10 seconds
per uncertain invitation and 250 ms per accepted push batch. The normal
scheduler, fan-out, leases and eligibility checks ran locally.

As in the [17 December measurement](#timed-outbox-capture), seconds run
from each publication's `occurredAt` to each delivery's first
`deliveryAttempts.handoffAt` by `eventId`, in event creation order.
Overlap counts push handoffs while all four mail handoffs were in
progress. Peak counts simultaneous push leases from
`startedAt`. Both intervals exclude `finishedAt`.

| Players per event | First handoff | Last handoff    | Overlap | Peak push leases |
| ----------------- | ------------- | --------------- | ------- | ---------------- |
| 17                | 0.057         | 0.057           | 17      | 17               |
| 17 × 2            | 0.068 / 0.068 | 0.116 / 0.116   | 34      | 34               |
| 128               | 0.080         | 0.759           | 128     | 64               |
| 128 × 2           | 0.117 / 0.117 | 1.322 / 1.492   | 256     | 64               |
| 512               | 0.135         | 3.345           | 512     | 64               |
| 512 × 2           | 0.211 / 0.211 | 6.574 / 6.400   | 1,024   | 64               |
| 2,048             | 0.618         | 14.464          | 1,328   | 64               |
| 2,048 × 2         | 1.551 / 2.356 | 34.304 / 35.204 | 832     | 64               |

- **Push.** Every one of 8,115 expected registrations had one attempt,
  handoff and simulated acceptance. Zero missing, duplicate or expired
  alerts in every field. Scheduled dispatch arguments showed 507 batches
  of 16, one of two and one of one.
- **Mail.** All 40 simulated timeouts parked, with one handoff apiece.
  The fifth invitation in each row waited for a mail slot. The two
  largest runs continued past the roughly ten seconds when all four
  mail slots were busy, so only part of each field counted toward overlap.
- **Receipts.** Zero confirmations in the timed runs. The simulated
  confirmation replay above was separate. No provider was contacted.
- **Cleanup.** All eight runs reported cleanup. The runner removed the
  disposable projects, databases and socket directories. Both ports were
  free afterward. Sampled disk use peaked at 196,040 KiB.

Each row ran once between 19:07 and 19:12 Eastern, excluding an earlier
17-player control. The slowest handoff left **24.796 seconds** of the
one-minute lifetime. A single local sample cannot establish a performance
trend or a safe field size. Keep posted pairings authoritative. Repeat
A5 on the release deployment before enabling external messages. Live
installation selection, both Clerk token paths, provider throttling,
controlled inboxes, signed receipts, bounces and physical iOS and Android
delivery remain unverified here.

## Combined local rehearsal through #148, 2026-12-19

**Passed locally on pilot dev.** Web, backend and the unchanged
[runner](../scripts/pilot/run.mjs) were all at
`2aaedaa98852df6068d12f626705e0c30f2895cd`. The
[local procedure](rehearsals.md#combined-local-rehearsal) used synthetic
accounts on macOS 27.2.1, Node 24.24.0, pnpm 11.9.0, Playwright 1.62.1
and headless Chromium 151.0.7922.34 (America/New_York). Convex
`precompiled-2026-12-17-eff3605` listened on loopback ports
49721 and 49722. Playwright served the web bundle in memory on origin 49723.
The run put pnpm's cached Node 24 first on PATH. Both `node -v` and
`pnpm exec node -v` reported `v24.24.0` in that environment.
API clients handled setup, scoring and progression for the main event.
The browser used local sign-in adapters and live Convex subscriptions.
Standings released automatically. This run did not exercise manual
standings approval or CSV exports.

### Free Standard and Milestone 2

- In `7MA2T1`, the `test-1` catalog rejected a short deck and an illegal
  sideboard. Player View showed the staff correction. Start waited for
  the last check-in override. Held seats stayed hidden through the table
  swap and late admission. Entry 17 took a 0–2 miss. From the publication
  request, acknowledgment took 13.9 ms, the live assignment 30.9 ms and
  the visible title 44.4 ms. This single observation leaves #124 open.
- The five-minute extension updated Overview and Player View without
  scoring or recording conduct. After a warning, removing Staff B's
  active membership in the fixture closed the history and penalty
  dialogs. Direct access and stale submissions failed. Player access
  and the sibling role survived. Sibling-only staff could not read the case.
- A flagged empty table lacked a score. Completion waited for that
  result. Correcting the no-show to 1–2 kept 16 dropped. Generating
  round two blocked editing round one. Rewinding the flagged draw
  allowed the table 1 correction from 0–2 to 2–0. After entry 15 dropped,
  a disconnected spectator stayed on round one while a second reader
  saw the published replacement. The same tab reconnected to 17's bye.
  After another rewind, Admin reinstated 15. Entry 17 played and no stale
  flags returned. The first played result blocked rewind and the earlier
  edit. Both double-loss players stayed active. Entry 15 dropped again
  after round two. Tournament completion blocked final edits and rewind.
- The runner reviewed each Swiss hold before Owner released it. All
  fields, edits, discarded draws, retained scores and the Top 8 matched
  the [draw ledger](#draw-review-and-recovery). Each eligible entry
  appeared once, with zero rematches, the minimum. Retained byes went
  to 17, 13 and 14 in order. The quarterfinal DQ excluded entry 9 and
  advanced entry 1. Private history linked the decision and loss without
  exposing the ruling in the journal.
- The independent Python 3.15.2 calculation matched all 128 post-DQ rows across
  eight rounds. Entry 1 finished 8–0–0 with 24 points. All seven PDFs
  matched via Poppler 26.11.0 text extraction. These covered the two held table
  sheets around admission, the held cut by table, by name and on slips,
  and final Letter and A4 standings. Both final sheets and the public
  table agreed on all 16 ranks, records, points and 48 percentages.

### Two staff, adjudication and recovery

In the four-player A1/A6 events, interrupted holds (`D7WCGA`) and
reviews (`72KPY9`) sent no stale commands. Each event recorded three
fresh Staff actions and seven progress entries across two actors.
Cancel and replacement focus passed.
The forfeit and corrected no-show (`8NAJ8W`) and cancelled then confirmed
DQ (`AC4ZKH`) matched the journal, roster and placements.

After teardown, a fresh instance (`F99G68`) reproduced all 47 retained
matches including three byes and all eight standings tables. The runner
exited zero with both cleanup confirmations. Loopback ports 49721 and
49722 were free and the temporary projects and scratch directories were gone.

On the same revision, `VITEST_MAX_WORKERS=2 pnpm check` passed with
no timeout changes (2,843 workspace tests and six budget tests).
Focused runs of the same suites passed a subset of those tests
(347 backend and 76 web).

```sh
export VITEST_MAX_WORKERS=2
pnpm --filter @paper-pairings/backend test adjudication adjudicationReview \
  attendance conduct decklistLegality drops lateEntry manualPairing pairing \
  publicResults publication roundPrint standingsPrecision standingsReview \
  swissRematches tournaments-audit-log tournaments-player.convex \
  tournaments-time-extensions tournaments.convex
pnpm --filter @paper-pairings/web test tournament-progress-bar \
  adjudication-dialog conduct-dialog standings-rows standings-view \
  standings-review round-print-dialog table-tools time-extension-dialog deck-check-dialog
```

**Still open for the pilot.** Repeat on an identified release candidate
with hosted authentication, deployed services and the live catalog.
Include both #94 adjudication cases. The local runner skips SSR and crons.
The replay reconstructed competition results only. Backup restore,
monitoring, native builds, physical devices, assistive technology,
venue connectivity, a human rules call and physical printing and sheet
replacement remain separate checks.

## Convention scheduling through #144, 2026-12-18

On pilot dev through `3c1adb8d`, the scheduling branch passed
`VITEST_MAX_WORKERS=2 pnpm check` at `f32b2bfc`, at `9c34c99f` after
preserving invitation drafts across convention renames, and at `01a0d857`
after preserving them on first registration for the same account. Each
run passed 2,704 tests. See the [scheduling guide](convention-schedules.md#integration-through-144-on-december-18-2026)
for the focused checks, browser results and limits. Synthetic local data
only. No deployment or external delivery.

## Organizer favorites through #142, 2026-12-18

On pilot dev through `3bd4c98f`, `bb2d01202347d18dbc10b50221d4bc7cdf7153f2`
passed `VITEST_MAX_WORKERS=2 pnpm check` with 2,617 tests. A follow-up at
`c742d0ee` kept focus visible when all placements disappeared. See the
[local verification record](organizer-favorites.md#local-integration-through-142-on-december-18-2026)
for Claim counts, the unfiltered CSV comparison, keyboard and contrast
checks. Synthetic data only. No deployment or external delivery.

## Standalone roster and personal invitations, 2026-12-19

The [F15, F19, F23 and F29 rehearsal](pilot-roster-rehearsal.md) passed
in local Chromium at `bf602d0e` and again at `fff0296a` with the weekly
fixture integrated. Synthetic accounts, loopback Convex and capture only.
No deployment or external delivery.

## Organizer favorites with registration-only through #141, 2026-12-18

Local merge `c78d0ef2` preserves reviewed favorites `16f0c71c` and
the F29 pin `42df61ad7b7c65d3e2858442e344ec4cd1109a38`. The earlier
favorites revision passed 2,535 tests, including **Manage** masking.
On integrated source `3a86eb0b29b78270efdc8e717889d8a76f31bf66`,
178 focused backend and 100 web tests passed. The [verification record](organizer-favorites.md#local-integration-through-141-on-december-18-2026)
covers keyboard navigation, voice-control labels, the two-browser layout
and CSV rehearsals, and print and publication boundaries. Synthetic
fixtures only. No deployment or provider activity.

## Private organizer favorites, 2026-12-18

**Local integration only.** On `feat/pilot-organizer-favorites`,
`a99ad2ba0c30449e68d1ad92dae0f17851b293e5` includes pilot dev through
#133 and the pinned registration-only revision `1f05a372`. Ten backend
and twelve web tests passed with synthetic data, along with the Chromium
accessibility audit in both themes. The [favorites guide](organizer-favorites.md)
records the individual browser, privacy, search and field checks by revision,
including an earlier workspace test timeout. At `666154ac`, the interaction
serializer regression passed with 34 focused web tests. Chromium repeated
the popup audit and both Chromium and WebKit passed the layout run. No
shared deployment, real account, payment or external delivery was exercised.

## F19 on pilot readiness through #140, 2026-12-18

Merge `e706b0b46bfb71f0122be3475b5b76a4eba834c7` combined reviewed
F19 at `785d252e` with `dev/pilot-readiness` at `af390f69`. The only
conflict was this record. Both histories were retained. Applying the
approved `16c3cd44..785d252e` changes independently to the new base and
inserting the original F19 records produced the same Git tree as the
merge, including native join, large-draw rewind cleanup and F23.

Focused checks passed 759 tests (200 backend, 366 core, 6 native and
187 web). `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting,
type and lint checks and all 2,543 tests (174 shared, 1,216 backend, 506
core, 111 native and 536 web). Timeouts were unchanged. The checks used
local synthetic data, capture and mocked gateways. They did not exercise
a deployment, external delivery, real payments, an authenticated browser
or a physical device.

## F19 optional invitation and reinstatement retries, 2026-12-18

At `b4afc8c5`, three isolated cases reproduced stale submissions. A free
or paid optional invitation could recreate a cancelled entry and private
answers. A saved restoration request could undo a later competitive drop.

At `efa355207f3ceeb134208aabf5fbba77595ffd6d` on
`feat/pilot-invitations-waitlist`, those cases passed. They cover both a
first registration and accepting an invitation on an existing cancelled
entry. A current submission still allows deliberate re-entry. The web
test verifies that a changed admission dismisses an open reinstatement
confirmation and that a new confirmation sends the reviewed revision.

Focused runs passed 164 backend, 175 web and 6 native tests.
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
and lint checks and all 2,537 tests (174 shared, 1,213 backend, 506 core,
108 native and 536 web). Timeouts were unchanged. These were local checks
with synthetic data, captured delivery and mocked gateways. No deployment,
external delivery, live payment, signed-in browser or device was used.

## F19 after the second review and F23 integration, 2026-12-18

On `feat/pilot-invitations-waitlist`, 142 focused backend tests passed
at `c2ae1b7e2ac735f627e2d9998080f5a78da1ee58`. The tests cover re-entry
after Claim, converting a live offer to a badge-covered seat while offers
fill capacity, and refusing a replayed restoration after payment expiry.

Merge `a09c156779a6c04deb769342734b2f7a8b880a2b` added F23 at
`16c3cd44c58c69623ab8c60d88a7df277190ce70`, including F26 and F2.
Native join keeps event details, normalized answers, Claim and admission
revisions. Organizer reviews check both the admission revision and the
version of a replacement filing. A checkout retry with the current
revision reuses the order, ignores resubmitted answers and leaves revoked
sharing off. A stale revision still fails. Focused checks passed 209
backend, 366 core, 6 native and 179 web tests. A syntax check and an
offline mock exercised the standings recovery rename callback, retained
ranks and scores, and viewer markers for late entry, disqualification
and automatic third place.

The first full check stopped at an unused test fixture in backend lint.
At `84cdd991ae4d6755b8444deec49f3c98ede8df8c`, the test also checks
that stale checkout leaves acceptance intact and answers erased. All 23
waitlist tests passed. `VITEST_MAX_WORKERS=2 pnpm check` passed dependency,
formatting, type and lint checks and all 2,533 tests (174 shared, 1,210
backend, 506 core, 108 native and 535 web). Timeouts were unchanged.

These checks used local synthetic fixtures, capture and mocked gateways.
No deployment, external mail, live payment, authenticated browser, physical
device or full field-size rehearsal was exercised.

## F19 admission fixes after first review, 2026-12-18

On `feat/pilot-invitations-waitlist`, the full check passed 2,494 tests
at `36ab18da2c915f941cb01442045492bd065d8e8c`. Regression cases cover
a badge replacing a live offer, a late payment queued for refund, expiry
before the scheduled job, rejection during promotion, removing a draft,
optional invitation re-entry and preserving form focus during a refresh.

At `faf96accb84fb90bf9f4b2a8d124bec96937e104`, the subscription uses
stored invitation status. A delayed expiry test verifies that preview
and admission still refuse an expired link. Focused runs passed 117
backend and 169 web tests. The full check passed 2,495 tests (174
shared, 1,186 backend, 506 core, 108 native and 521 web).

Both full runs used `VITEST_MAX_WORKERS=2 pnpm check` with unchanged
timeouts. Dependency, formatting, type and lint checks passed. These
local checks used synthetic data, capture and mocked gateways. They did
not exercise external mail, a deployed backend, live payments, real
sessions or physical devices.

## F19 integration before council, 2026-12-18

On `feat/pilot-invitations-waitlist`, merge
`8840feb5baec59290f6a8d37be8ec40138a38894` combined pilot dev through
`a9163025` with pinned F23 at `05e7024a`, including F26. All 885 focused
tests passed, including delayed Swiss cleanup, Claim retries, filing
privacy, ordered promotion and payment expiry. The full check passed
2,482 tests. Fee reconciliation records observations without a payment
status transition. The fee tests used a mocked gateway.

After merging dev through `e835dbf7` (#132), the full check on
`842f8f2dc5d1c98a183943765e4a65e1e320bd06` passed all 2,485 tests
(174 shared, 1,180 backend, 506 core, 108 native and 517 web).
Both runs used `VITEST_MAX_WORKERS=2 pnpm check`, including dependency,
formatting, type and lint checks. Synthetic fixtures and local tests
only. No shared deployment, authenticated browser, device, external
delivery or live payment. Neither run measures deployment contention.

## F19 with pinned Claim, qualifier fields and standings changes, 2026-12-18

**Local integration only.** Tested merge
`f86aaba3647be23af295aa72898f65c3d678e75b` on
`feat/pilot-invitations-waitlist`. Its parents are F19 at
`13694d53a28859716cac022ff4873a3f86afadbe` and registration fields at
`fc7c1d2551ba3b2d9fc5b35cf66c340fe2bc75c4`, including Claim, standings
review, names and scale. Pilot dev through `67c47fb3` already included
CSV enrollment. F29 is outside this run. Council and PR remain on hold.

- Resolved conflicts in registration, checkout, organizer controls, schema,
  projections, copy settings and the shared join decision. Both clients
  needed to collect qualifier answers for automatic queue submissions.
  Claim discards the form. Promotion checks filing completion even when
  answers have been erased. Paid promotion after staff review uses a
  post-approval order.
- With `VITEST_MAX_WORKERS=2`, focused runs passed 175 backend, 366 core,
  148 web and 7 native tests. Combined fixtures covered public and private
  access, signed-out and unverified viewers, live and stale links, Claim,
  failed submissions, re-entry, copying policies without data, deleted
  answers and payment retries. Duplicate expiry and promotion jobs against
  two outstanding offers advanced one waiting applicant and preserved
  the other ticket without taking a seat or generating status mail.
- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
  lint checks and 2,424 tests (174 shared, 1,149 backend, 505 core, 104
  native and 492 web).
- Synthetic convex-test fixtures, local capture, mocked gateways and DOM
  tests only. No deployment, live payment, external delivery, device or
  authenticated browser session. Deployment contention, provider identity
  claims, inbox delivery and live payment timing remain unverified.

## Tournament invitations and automatic waitlist, 2026-12-18

**Local preparation only.** Tested `fa5c1c4681bd2646ec36171502dcc8b3531e6df5`
on `feat/pilot-invitations-waitlist` with `dev/pilot-readiness` through
`67c47fb3`, including CSV enrollment. The separate Claim, registration
fields and registration-only branches were outside this run.

- `VITEST_MAX_WORKERS=2 pnpm check` passed all 2,339 tests and the dependency,
  formatting, type and lint checks.
- With `VITEST_MAX_WORKERS=2`, targeted backend tests passed 83 cases,
  web tests passed 151 and the shared web/native join decision passed 364.
  These subsets overlap the workspace check.
- [Isolated Convex scenarios](../packages/backend/convex/waitlist.convex.spec.ts)
  exercised named drafts, verified acceptance and privacy, double submission,
  competing last-seat requests, cancellation and re-entry, CSV and Guest Claim,
  review order, badge changes, capacity growth, payment offer and session
  expiry, duplicate jobs and closure followed by rewind. Concurrent requests
  ran against convex-test. This does not measure deployed contention.
- Used synthetic identities, local mail capture, mocked network access and
  unpaid order fixtures. No shared deployment, live payment, external mail,
  authenticated browser or physical device was used. Deployed Clerk claims,
  inbox delivery and payment-provider behavior remain unverified.

## F23 with native layout and combined rehearsal changes, 2026-12-18

**Local branch only.** From reviewed F23 head `16c3cd44`, merge
`36be8535` added #138 at `b46b8a045d403080c64a9b7d67f915c1b2bc9b06`.
Merge `d7f17c52d0fea4b26fb964def99a649b2de8fa2f` added #136 at
`34a3bc50d75e50021d0afd9ab213ed7bf150081e`. Both include #137.
The earlier delivery records matched byte-for-byte. Reapplying the
reviewed F23 diff (`8fe51f7a` to `16c3cd44`) to the combined dependency
tree `73ecdb1f` in a temporary index produced the exact tested tree
`5b79a38c841c216e6e7b0fb806b57f83b585409b`.

At `d7f17c52`, focused runs passed 58 native, 199 web and 154 backend
tests with two Vitest workers. Coverage included native join, player views
and score entry, qualifier access and retention, mocked checkout retries,
entrant import, held standings and released CSV privacy.
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
and lint checks and all 2,502 tests (174 shared, 1,186 backend, 505 core,
110 native and 527 web).
These checks used synthetic local fixtures. No device, browser, combined
live rehearsal, shared deployment or external provider was used.

## F23 with F26 review and F2 standings CSV, 2026-12-18

**Local branch only.** Starting at `3ee5105a` on
`feat/pilot-registration-fields`, merge `48f79637` added F26 at
`55610c7699f3f0f5ee25ae5863f226418b64f7d2`. Merge `1aa163d7` added F2 at
`a5704cc2935a0af8aa9dcad71a7540eb7e2bed82`. The delivery record was the
only conflict. Both sections were preserved byte-for-byte. Comparing
against a merge of the pins alone showed the same F23 additions and
deletions in all 49 files as before this integration.

Tested `5cc2bc3e6c2096cf031891fb79948550b0306473` with two Vitest workers.
Focused runs passed 154 backend and 169 web tests.
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
and lint checks and all 2,499 tests (174 shared, 1,186 backend, 505 core,
107 native and 527 web).

- A six-player qualifier used F18 preview, confirmation and duplicate
  detection for four original and two late entries. An owner could read
  a shared filing but received only the nine permitted score and player
  fields per F2 row. Revocation left the approved export unchanged.
- Held rounds and the held final had no export. Rewind invalidated both
  open previews. The first test attempt assumed the historical round
  already used the renamed account. It kept its original name until
  promotion. The corrected test verified the new name, unchanged scores
  and event numbers. After final approval, phase and final rows matched
  and the closed event still withheld registration answers.
- Only the F23 test and this record changed after the merges. Synthetic
  local fixtures and mock checkout only. No browser download rehearsal,
  spreadsheet application, shared service, deployment or real payment.

## F23 after the web accessibility audit, 2026-12-18

**Branch verification only.** On `feat/pilot-registration-fields`, merge
`d572dc28` brought in dev through #133 at `bbf78aaf`. Merge
`2a026be3c2ae47ca8f0534019055e9704f190ea6` added the pinned standings
review revision `eca5f7d8accd87fb2b416c4131c9c1066cc73506`. At that
merge, 135 backend, 169 web and 6 native focused tests passed.
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,470 tests.

At `76d60190fc02e080f7b4f4ec11d1366f3383d594` after review fixes,
focused runs passed 72 backend, 144 web and 6 native tests.
`VITEST_MAX_WORKERS=2 pnpm check` passed all checks and 2,475 tests.

- With eligibility as the only optional field, staff removal was available
  for both blank and populated filings, including after Claim and player
  erasure. A spent removal token could not erase a replacement filing.
  Revocation and deletion remained available after the player exhausted
  the separate sharing budget.
- Stale approval of a rejected application failed. A deliberate reversal
  with an empty optional filing succeeded. A competitive reinstatement
  refused fresh answers. The native join screen showed the event rules,
  and Settings prevented publication during an unsaved field change.

The second review identified two additional replay paths. At
`ed8851b33a3d1d69dc7446473b52f00a76bc8751`, 74 backend, 194 web and 6
native focused tests passed. The workspace check then caught a missing
field in the web roster type. After the type-only correction at
`e2a1fc0a618a66fbddc280a5829d06be3a62a894`,
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
lint checks and all 2,478 tests (174 shared, 1,172 backend, 505 core,
107 native and 520 web).

- A second rejection or cancellation invalidated the first replacement
  form. The web roster closed the superseded review and cleared its draft.
  Direct and post-approval Checkout retries with identical or changed
  inputs kept the same order, left the existing details intact and never
  restored deleted answers. No private values reached the mock gateway.
- The 1,026-player test exercised held standings, name changes, Claim,
  CSV replay and private filings before and after deferred Swiss cleanup.
  Qualification used the cutoff reader. No playoff started in this fixture.
- Only synthetic local tests ran, with mocked checkout and component tests.
  No deployment, browser or device exercise, external delivery or real
  payment. Real use still requires confirming the identity provider's
  email verification policy. Claim rejects explicit false and continues
  to accept an absent verification flag.

## F23 local check with merged Swiss recovery (#131), 2026-12-18

**Local branch only.** Tested `feat/pilot-registration-fields` at
`b0fc4d3ccedc21b1de65694aabf36bf2affe9618`. From `05e7024a`, merge
`0ce3fbdd` incorporated `origin/dev/pilot-readiness` at
`37a8175d16031b2a9ba0ea4caeb1f58794040f16`. Merge `a7dca584` added
the pinned F26 head `fcf8fc2c64592ec2b4d2a08b04b1c94abd649e64`.
The rehearsal guide, recovery script and field-size tests that conflicted
in the first merge matched the F26 pin exactly after resolution.

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
  and lint checks and all 2,464 tests (174 shared, 1,166 backend, 505 core,
  107 native and 512 web).
- Focused runs with `VITEST_MAX_WORKERS=2` passed 346 backend, 423 core,
  50 native and 181 web tests.
- The 1,026-player Swiss test checked stale Claim requests and CSV
  confirmations with retired seats still present and again after scheduled
  deletion. A valid Claim returned the same seat. Both late rows were
  duplicates on replay. One private filing per entrant remained, including
  the early filing held through 179 simulated days. No sharing was granted.
- After rewind, public standings skipped unapproved round two. A rename during
  pending cleanup reached the promoted standings and the first approved
  table. The late entrant kept the event alias. The held third round
  supplied the staff Top 8 calculation while the late entrant's profile
  had no released placement. Match history contained two missed rounds
  and one played round. The fresh review stayed valid across cleanup.
- The Top 8 check used the cutoff reader on the current standings. No
  playoff was started in this fixture. Separate field-size tests exercised
  two successive Swiss rewinds. Only synthetic in-memory fixtures, mocked
  payment code and DOM tests ran. No browser, device, shared service,
  deployment, external delivery or load rehearsal. Accessibility integration,
  council and PR remain separate.

## F23 local standings recovery integration, 2026-12-18

**Local branch check only.** Tested `feat/pilot-registration-fields` at
`8901a9efb427108f5c48d1584c296905425fd1ca`. Starting at `fc7c1d25`,
merge `c6f5a6d5` incorporated the local `origin/dev/pilot-readiness`
reference at `c0be1a5ffbd080adf635e90ada6c9c1d2d8fcb7e`. Merge `751428b9`
then incorporated only the pinned F26 update at
`fbb71df87d784492cd0d7df331d7d4e3971ba6ed`. Neither merge required manual
resolution. Earlier verification records describe their own revisions.

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
  and lint checks and all 2,462 tests (174 shared, 1,164 backend, 505 core,
  107 native and 512 web).
- Focused runs with `VITEST_MAX_WORKERS=2` passed 242 backend, 423 core,
  50 native and 181 web tests, including standings keyboard navigation,
  stale review dialogs, admission, Claim, CSV and delayed cleanup.
- The new in-memory Swiss fixture imported 1,024 synthetic entries and
  admitted two more by CSV after round two. An early filing remained
  private through 179 simulated days and Claim. Rewinding round four
  revoked round three's release. Both before and after scheduled cleanup,
  entrants and public readers saw the approved first round with current
  names. Staff could review round two with all 1,026 names, including
  the late entrant's event alias. Unapproved scores and qualifier answers
  stayed out of published standings.
- Recompletion refused the previous approval. The stale Claim and CSV
  confirmations failed, the late file preview identified both duplicates,
  and a fresh approval published all 1,026 rows. The test found exactly
  1,026 distinct filings and no sharing grants.
- Only synthetic Convex fixtures, mocked payment code and DOM component
  tests ran. No shared services, live payment, external delivery, deployment,
  browser or device session. This check does not measure SQLite throughput
  or concurrent admission. No council or PR at this revision.

## F23 with pinned standings review, scale and names, 2026-12-18

**Branch only. Council and PR on hold.** Tested `feat/pilot-registration-fields`
at `267d7e60c0c2f90a13e843f2c568fe862ffb9eee`. The starting Claim and
F23 revision was `663e2361c83b3982c43cf46db234d552e4b0ad48`, already
including pilot dev through `67c47fb3`. Merge `7ba0783a` added F26 at
`cc2a7b53743cfab0ede02a3d643eff631b33ba42`. Merge `68a70fa3` added
standings names at `3b98e14bc79021782468ee92af649f965c266a9b`. Both
included scale revision `89137283a388ddeadf5483910d42659f5fa1bbe0`.

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
  lint checks and all 2,404 tests (174 shared, 1,135 backend, 504 core,
  103 native and 488 web).
- Focused tests with `VITEST_MAX_WORKERS=2` passed 232 backend, 423 core,
  46 native and 180 web cases. Scale fixtures included a 2,048-player cut
  and opening bracket, retained rows, redraw and fresh release checks.
- A separate six-player qualifier exercised required CSV answers before
  play and on late entry. Claim and sign-in kept event names. Account
  renames updated standings and invalidated stale previews while matches
  kept the original paired names. Rewind restored the earlier four-player
  approval while staff saw six current entrants. Recompletion rejected
  the old approval. The held final kept a late player's placement and
  points off their profile.
- The qualifier checked private and explicitly shared answers, revocation,
  event closure, participation versions, public and entrant reads, staff
  previews, print data and stored standings. Claim still accepts an absent
  email verification flag and rejects an explicit false.
- Synthetic in-memory Convex fixtures, mocked payments and DOM components
  only. No deployment, external delivery, real account, device or browser
  session. The full-size fixtures did not collect qualifier answers. No
  repeat of the separate SQLite load rehearsals, concurrency measurements
  or provider verification. F19 integration remains separate.

## F23 and pinned Guest Claim integration, 2026-12-18

**Branch only. Council and PR on hold.** Tested `feat/pilot-registration-fields`
at `5ceacb0f87c205fb9a43945a56d983ac2f14aaf4`. The base was
`dev/pilot-readiness` at `67c47fb3`. Merge `150deabc` preserved the
history of the pinned `fix/pilot-claim-and-join` dependency at
`6f87334ad03edb5e648f0667e0f35e698ecb8097`.

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
  lint checks and all 2,376 tests (174 shared, 1,110 backend, 504 core,
  103 native and 485 web).
- Focused tests with `VITEST_MAX_WORKERS=2` passed 205 backend, 393 core,
  179 web and six native cases.
- A stale Claim could neither create nor restore a seat. Free re-entry
  required fresh answers. Claim and repeated sign-ins preserved the existing
  filing, including empty optional CSV filings. Guest answers remained
  private until a separate player decision. Revocation and deletion
  survived retries. A later holder of the old email could neither read
  answers nor grant access.
- Mocked checkout claimed a private paid CSV seat both directly and after
  a separate sign-in. Retries preserved the seat and import digest with zero
  orders, gateway sessions or refunds. A visiting scorekeeper could neither
  enter without independent admission nor read the shared filing. CSV
  replay still skipped duplicates after an account email change.
- DOM tests exercised the #112 invite link and Claim on the web and the
  native join form. Both clients discarded unsent answers when a Claim
  replaced the form. Test identities and data were synthetic. No browser
  session, device run, provider call, delivery or deployment. Email trust
  depends on the [existing Claim rules](registration-fields.md#claim-an-existing-seat).
  Later dependency combinations and future exports remain untested.

## F23 registration fields with F18 imports, 2026-12-18

**Branch only. Council pending.** Tested `feat/pilot-registration-fields`
at `7dc71df0297070ca05675f3de4415f2374853704` with `dev/pilot-readiness`
through `67c47fb3`, including the F18 merge at `11bfe1ce`. See the
[CSV guide](entrant-import.md#qualifier-fields) and
[registration policy](registration-fields.md).

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
  lint checks and all 2,348 tests (174 shared, 1,096 backend, 502 core,
  98 native and 478 web).
- With `VITEST_MAX_WORKERS=2`, targeted runs passed 85 backend tests,
  139 web tests and one native test. The isolated anonymous Convex backend
  at `127.0.0.1:39723` accepted the combined schema and functions using a
  dummy issuer.
- Synthetic pre-start and late batches covered mapped and omitted columns,
  malformed rows, missing required values, duplicate conflicts, changed
  files, loss review, confirmation, replay and claims. A configured batch
  admitted 100 entrants with transaction limits enabled. Reusing a cancelled
  entry started private. A new draft retained field modes without entrants,
  filings or sharing grants. Tests also checked that previews, activity,
  roster pages and standings excluded private answers.
- Web and native tests used a DOM. Payments were mocked. No shared deployment,
  external delivery, browser session or device run. The separate Claim branch
  was not merged. Future F2 and roster export files remain unverified.
  No council round or PR at this revision.

## F23 qualifier fields, isolated preparation, 2026-12-18

**Branch only. CSV and council pending.** Tested
`feat/pilot-registration-fields` at `e0f0c7153b9275c0dc3b9643c11f74fa9b2b5f54`
with `dev/pilot-readiness` through `143c4409`. See the
[operating and retention policy](registration-fields.md).

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type,
  lint and all 2,327 tests (174 shared, 1,080 backend, 502 core, 98 native
  and 473 web). Targeted runs passed 39 backend registration, payment
  and return-contract tests, 134 web event and copy-dialog tests and one
  native registration test. The web and native component tests use a DOM.
- A separate anonymous Convex backend on `127.0.0.1:39723` with a dummy
  issuer accepted the schema and functions. Only synthetic fixtures and
  mocked payments were used. No shared deployment, provider delivery,
  browser session or device run.
- Tests covered private defaults, owner demotion, visiting roles, stale
  sharing decisions, guest deletion, claims, late seats, cancelled and
  rejected entry reuse, checkout retries, event copies, completion,
  cancellation and hard deletion. A simulated application filed 180 days
  early spent 60 days in review and 150 days on the waitlist, including
  a 30-day postponement. Shared answers remained readable at approval
  and expired on the overdue event. A separate test reached the 365-day cap.
- F18 and the separate Claim changes were inspected only. Combined CSV
  mapping, errors, duplicate handling and confirmation remain unverified,
  as do future F2 and roster export surfaces. No council round or PR.

## F2 local standings CSV, 2026-12-18

On `feat/pilot-standings-csv`, implementation
`2f2057afdc1ce4b9f04c00c15dd20c55ce4ced48` includes the pinned F26
commit `fcf8fc2c64592ec2b4d2a08b04b1c94abd649e64` via a local merge.
`VITEST_MAX_WORKERS=2 pnpm check` passed with 2,447 tests. The two new
API declaration lines matched the installed Convex generator template
offline. No deployment was configured for full code generation.

- In-memory Convex tests imported 17 synthetic guests through F18,
  checked the approved Swiss standings during a held Top 8 and compared
  final places with the separate print query. The semifinal winner who
  stayed won the walkover and ranked first. The dropped finalist ranked
  second. All 17 appeared once and places 9–17 kept Swiss order.
- Further checks covered the exact tiebreak regression, withheld revisions
  after a late entry and disqualification, cancellation, cross-event and
  revoked access, and identical recompletion after rewind in both modes.
- The [download rehearsal](rehearsals.md#standings-csv) replayed synthetic
  query responses on the web route in isolated Chromium and WebKit.
  In each browser, the 31-player round from page two and both 17-player
  downloads with no search matches parsed successfully. All six files
  matched the expected UTF-8 bytes built from print rows using Python's
  CSV writer. The checks covered redaction, duplicate names, Unicode,
  embedded quotes and newlines, and formula-like names.

At `76b37dd0`, after merging the roadmap update from
`dev/pilot-readiness`, all six browser downloads passed again.
A disposable local Convex backend (`2026-12-17-eff3605`) generated the
same API declarations after excluding the cron module omitted by the
local harness. With staff review enabled, a separate F18 import of 17
synthetic guests ran through Swiss and Top 8. The backend withheld
unapproved standings. Exports for rounds 1–3, the Swiss and bracket
phase exports and the final followed print order. The Swiss snapshot
remained unchanged after the final.

At `5709b332`, including the integration branch through #133, 13 backend
CSV tests, 25 focused web tests and all six browser downloads passed.
These checks included Swiss export with an open quarterfinal selected,
historical disqualifications in both release modes and independent
placement checks for all eight bracket players.

These checks used local fixtures only. No shared deployment, participant
files, spreadsheet application or physical printout was tested. Repeat
the full check and browser rehearsal after F26 lands on the integration
branch, before merging F2.

## Native layout, 2026-12-18

### Review follow-up

At `4eb3be54c0b42b1644cff661544c732d531802c4`, all 107 native tests
passed separately. `VITEST_MAX_WORKERS=2 pnpm check` passed 2,412 tests.
A component test keeps the same draw dialog open
through a text size change, dismisses it and checks that no report was
sent. This covers React component identity only. Native modal presentation,
focus restoration, the final permission-button tap handling and announcement
of the score labels still need device checks. Maestro flows 18–21 were
not run, including the iOS Home back tap in the typed-code flow.

### Compact scanner follow-up

Tested the layout changes through `8da31a767152211124c457ff477a3466f31cc82e`
in the same isolated clients. At the largest text setting, constrained the
scanner content to 320 × 455 layout units before the keyboard opened.
This simulated limited space on the two existing devices. On each, typed
a synthetic code, scrolled the manual panel with the keyboard open and
tapped Continue to reach Join. An initial iOS debug bundle listed only the
scanner route and returned “Unmatched Route”. Rebuilding the fixture with
a fresh Metro cache restored the full route list. Repeated from Home.

With the normal viewport at that text size, both platforms showed the
field, Continue and Scan instead together above the keyboard. The camera
instructions can require scrolling. At compact widths, long words can
break across lines and a swipe starting inside the Android field can
move the cursor instead of the panel. Dragged from the panel's padding.
Restored both devices to Large.

The Android Close, Scan and tab symbols were cropped at maximum text.
Checked the complete symbols after compensating for the text scaling
inside Expo's icon box. Home limits its heading to 1.35× and two lines
so “tournaments” fits. The native suite passed 106 tests, including a
check that an open opponent decklist stays open when text size changes.
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,411 tests.

### Pilot branch

Rechecked the native changes through `79315d72f98fa6dadae80ae1816a41901e3a927e`
on `dev/pilot-readiness` base `bbf78aaf`. Used the isolated debug installs
and synthetic values described below. The device checks sampled the edits
during development. The final base update changed only web files and docs.

- On both platforms checked Home, the camera permission prompt, manual
  entry with the keyboard open, Join, Match with long names and a 0–1
  score, History and Deck. The typed code and Continue stayed visible.
  The registration lookup wrapped on iOS. Android started at Accessibility
  Large with two rows of tabs. Both keyboards left the Deck name visible.
- A long title crowded the iOS back label. The chevron now stands alone
  and the accessibility snapshot still identified Home. Switching from
  Accessibility Large to Large and back on Deck previously left gaps and
  clipped controls. After refreshing the scroll view on text size changes,
  the entered name survived and both board headings and Add buttons fit.
  This refresh can reset scroll position, dismiss the keyboard or close
  a picker. The draft lives above the refreshed view.
- `VITEST_MAX_WORKERS=2 pnpm check` passed 2,411 tests. The native suite
  also passed separately, with 106 tests including draft and score retention
  during text size changes. The earlier reconnect, appearance, Standings,
  Life Tracker and Settings observations below belong to the earlier build.
  The same hardware, screen-reader and live-service limits apply.

### Earlier recovery branch

Historical local §8 pass before rebasing `fix/pilot-native-layout`, from `805f63e5` through
`d4c75dec91e5d92acceee4448c6ed4905605c504`. Compared the starting screens
with edits during development. That checkout included pending recovery and
checkout work. The PR based on `dev/pilot-readiness` omits those dependencies,
including the offline draft and camera retry action. Both installs used `com.layoutc4bf.audit`
and local Metro. The iPhone 17 Pro simulator (iOS 26.5) used a reidentified
copy of an existing simulator debug client (debug dylib SHA-256 prefix
`3c7bf787ed23`, original source revision unknown). PaperPairings_API_36
(Android 16, arm64) used a fresh debug APK (`8f993530d881`).

The temporary fixture kept the app's native navigation, presentation and
editors. Local values replaced identity, subscriptions, connectivity, camera
results and writes. The notification bridge was absent. The events, scores
and names were synthetic. These were separate screen states, including an
offline state with a last-seen table. Disconnect and resume transitions
were covered by component tests.

`VITEST_MAX_WORKERS=2 pnpm check` passed on the implementation revision
(174 shared, 1,209 backend, 522 core, 167 native and 548 web tests).
The native suite also passed separately. The score regression test changes
the font scale with a long opponent name and a pending second activation.
It checks that the draft survives and the hold disarms without submitting.

- On both platforms, checked the OLED background with system appearance
  toggled, and used Large and Accessibility Large text. Restored both
  settings. The following checks sampled those combinations across screens.
- Home showed the full long tournament name. On iOS the heading now fits
  two lines without splitting “tournaments”. Android's last card scrolled
  clear of the floating bar. The scanner showed a camera failure and manual
  entry. Both soft keyboards left the field and Continue visible. Join
  showed the long event summary and registration lookup. The iOS lookup
  previously ran off the right edge and now wraps beside the spinner.
  Checked Back to tournaments from an unknown code on iOS and a missing
  event on Android.
- Match showed the full opponent above the shortened column label. The
  native event title can truncate. Increasing iOS text size during a 0–1
  entry previously cropped the controls. The repeat preserved the score,
  reflowed the labels and centered the dash. Checked the game-win tap,
  draw controls and scrolling to the hold button without reporting.
  The offline fixture showed the reconnect message and last table without
  the opponent. Both platforms showed the standings and history cards.
  Checked Find my row and the last History action on iOS and the final
  standings row on Android.
- The Android keyboard previously covered the focused Deck name. Both
  platforms showed the typed name above the keyboard, dismissed it on a
  panel switch and retained the draft. Checked both Life Tracker halves,
  the lower player's menu, returning through the tabs and Settings with
  a long account name. The iOS version line scrolled above the tabs.
- Android initially split “Standings” mid-word. The revised tabs fit on
  one row in the live resize check. One increase immediately after a score
  tap still clipped draw and footer text. Changing back and increasing
  again with the score settled rendered both correctly. Shrinking text on
  the open iOS Deck also left extra space between some rows. Recheck live
  changes on hardware, including with the keyboard up.

No physical device, full screen-reader pass, live QR, authentication,
service, notification, registration, payment or result submission was
exercised. The camera message can require scrolling with the keyboard up.
The Expo debug overlay was visible on Android. Release builds and
deployments remain unverified by this run.

## Guest Claim and private join checks, 2026-12-17

On `fix/pilot-claim-and-join` at `edcee4a2ce39929b1d2eef2cde40639a1af7306a`,
`pnpm check` passed with 2,172 tests. Focused runs passed 121 backend,
384 core, 121 web and four native tests. The web and native tests used
DOM-backed components. They exercised **Claim your seat** when full,
closed or badge-gated, plus **Invite required** for staff without a grant.
In-memory Convex tests covered collisions, cancellation, invitation
validation, email verification and unchanged account timestamps. Fake
checkout returned `registered` with zero orders and zero gateway sessions
for both a prior sign-in and a Claim during checkout.

An isolated anonymous Convex instance on `127.0.0.1:3212` loaded the schema
and functions with a dummy issuer. Synthetic players filled both seats at
`JRR8SQ` through email enrollment. One signed in separately and one claimed
through Register. Retries returned the original registration IDs and the
count stayed at two. After the event went private the organizer could view
it without an invitation grant and an outsider could no longer see it.

No shared deployment, real sign-in, external delivery, live payment,
browser session or physical device was used. The optional Claim marker
applies to seats claimed with this revision. Reset and reseed pre-production
fixtures to exercise earlier claims under the new rules.

### Claim integration with visiting staff and drop review, 2026-12-18

On `fix/pilot-claim-and-join` at `5f2f7febb8c37109d6e0180c8d696f0a72b828f7`,
including `dev/pilot-readiness` through `55fb219a`, targeted runs with
`VITEST_MAX_WORKERS=2` passed 150 backend, 393 core, 150 web and 44
native tests. All four packages passed type checks. The changed tests
passed lint and formatting checks.

- A private event stayed hidden by public code for a visiting judge,
  scorekeeper and coverage helper. Registration required independent
  admission. A live Invite Link allowed registration and confirmation
  suspended the visitor's board access.
- Mocked checkout refused the judge before enrollment. After enrollment
  and a separate sign-in, Register and checkout preserved the same seat,
  attendance override and revision. The earlier cancellation review failed.
  A review taken after Claim survived both retries and released the seat
  and attendance. No orders, payment sessions or refunds were created.
- A disposable web tree combining `7c978975` with the open-in-app branch
  at `49fb9a30` passed type checking and 140 join route and event page
  tests. Two additional temporary tests passed for a paid Claim alongside
  a live handoff and a revoked invite on a still-readable page. The branch
  was left separate.

These were local Convex fixtures and DOM-backed client tests with mocked
providers. No shared deployment, external delivery, real payment, browser
session or physical device was used. F18 integration remains untested.

### CSV Claim and mobile handoff integration, 2026-12-18

On `fix/pilot-claim-and-join` at `7b28835efe3b92c1004964ecca2fe674586f40fb`,
including #112 and #116, `VITEST_MAX_WORKERS=2 pnpm check` passed all
2,348 tests. Focused runs passed 172 backend, 393 core, 167 web and 44
native tests. The subsequent readiness sync through `67c47fb3` changed
only the roadmap.

- The private paid CSV fixture checked in an email-only Guest before
  sign-in. After Claim, invite rotation and an account email change, Register
  and mocked checkout returned the same seat with its attendance intact.
  The new holder of the old address could not claim it. Stale and repeated
  CSV confirmations added no seats. The pre-Claim cancellation review
  failed and the post-Claim review succeeded. Releasing the seat cleared
  attendance and the Claim marker while retaining the CSV digest. No
  orders, payment sessions or refunds were created.
- An anonymous Convex instance at `127.0.0.1:3210` loaded both schema
  fields with a dummy issuer. A synthetic CSV filled private event
  `F62HGN`. The invite opened the Claim, sign-in linked the checked-in
  seat, and retries after an email change returned its original ID.
  Reimport previews flagged both rows as duplicates before and after
  a reviewed cancellation reduced the seat count from two to one.
- Headless Chromium and WebKit ran the merged web routes using temporary
  in-memory service fixtures adapted from the layout suite. At 390 px the
  app link carried the invite and the web Claim passed that invite with
  `claimOnly`. The link disappeared at 768 px and on a copied URL opened
  in a fresh tab. A same-tab reload can retain the join history marker.
  Staff joining by public code saw the invitation requirement.

The browser checks inspected the app link without launching a native app.
Native tests used DOM-backed components. No shared deployment, real
account session, external delivery, real payment or physical device was used.

## Local web motion checks, 2026-12-18

At `0b146fbff840d014f69b7aead2bfc84c22545520`, isolated Chromium and
WebKit passed the [motion checks](design/web-motion.md) in light and dark,
with normal and reduced motion at 390 × 844, 667 × 375 and 1440 × 900.
The guide lists the organizer, player and component routes and how to
repeat the tests. Escape left focus on the body after closing the phone
sidebar or player score dialog, also observed on `c0fde5d5`. The initial
run missed the intermittent Chromium dismissal failure later reproduced
at `a17aecb2`.

The static 1 ms exit at `bd0c2052beb9b9bfa962f26c0d6ed92cef59193e` and
the hover fix at `d1deefca22cfa6d1dcac8f12ae18fbe563cc85ee` each passed
24 motion combinations, 1,760 layout cases, 2,326 repository tests and
61 focused tests. Only the second run asserted the hover transform.
Both predate the separate sidebar and report focus fix in #121.
No deployment, hosted widget, physical device or screen reader was tested.

## Organizer adjudication and Standard rehearsal, 2026-12-17

**Authenticated web checks passed. Pilot rehearsal incomplete.** Both runs
used the merged web app at `c380ff41`, Playwright 1.62.1 and headless
Chromium 151.0.7922.34 on macOS 27.2.1. Temporary local overrides ran
Vite on localhost port 3184 for adjudication and 3185 for the rehearsal
to avoid reusing another checkout's server on port 3000.
Separate Clerk development sessions connected over the Internet
to Convex `dev:perceptive-guanaco-394`. The deployed backend SHA is unknown.
All events were free synthetic test events. Tracing was off. No deployment,
catalog refresh, real payment or external invitation was made.

### Authenticated adjudication

The first run passed the forfeit and no-show case. The TanStack Router
development button intercepted a click on Disqualify player. We finished
the interrupted fixture separately and switched that menu action to Enter.
The [updated spec](../apps/web/e2e/organizer-adjudication.spec.ts) at
`98fcd06d` passed setup and both cases in 54.7 seconds with an isolated
Vite port. Run `pnpm test:e2e organizer-adjudication --trace off` with the
[development setup](../apps/web/e2e/README.md) to repeat on port 3000.

- **`M3Y52A`**. The journal identified the forfeit and no-show and kept
  the original 2–0 under the corrected 1–2. The roster kept the forfeiting
  player active and the absent player dropped. The four final places were
  the 2–0 winner, dropped 2–1 winner, 1–2 loser and 0–2 loser.
- **`ETK2SZ`**. Cancelling and reopening confirmation preceded the DQ.
  The roster showed the DQ and active opponent. The journal kept the reason
  and automatic 0–2 loss. The opponent ranked first, followed by the other
  table's winner and loser. The DQ had no place.

### Five Swiss rounds and Top 8

Event `34M3S9` used Standard, best of three, capacity 20, an Owner, an
Admin, two Staff, two signed-in players, 14 generated guests, a late guest
and a signed-out spectator. A one-off Playwright exercise used the web UI
for printing, time extension, warning, history, empty table and live views.
Authenticated app calls handled setup, attendance, decks, admission, scores,
pairings, rewind and completion. Read-only fixture queries supplied fixed
tiebreak values. The browser printed to PDF after the app's round check.

- **Admission and decks.** All four organizers recorded attendance. Start
  failed with 15 of 16 checked in. Admin included the last guest by override.
  The size check rejected a 59-card deck. Both 60-card decks and a correction
  by Staff adding one sideboard card were **unverified** with enforcement on.
  Player View showed the correction. The deck check reported `unavailable`
  and `cardCatalog:latest` returned null during this run, despite the earlier
  [scheduled refresh](#scheduled-scryfall-refresh-2026-12-17). The reason
  the catalog was missing is unknown. Automatic Standard card legality
  remains untested in this run. The other entries had 14 guest exceptions
  and one paper exception.
- **Hold and release.** The first round's eight table assignments matched
  in PDFs before and after admission. Player View returned pending. The
  late guest took a 0–2 missed round with no table. After publication Staff
  added five minutes to table 8 in Pairings. Overview showed 11:55 PM EST
  against an 11:50 PM base deadline. Player View counted down to the
  extended deadline and showed +5. All eight results were still outstanding.
  Staff issued a warning there and the second Staff account read it in
  Registrations. The warning left the match open and was the only formal
  conduct entry in the completed event.
- **Recovery.** Admin flagged table 1 empty. Completion failed with that
  score missing, then succeeded after recovery. Correcting the table 2
  no-show from 2–0 to 1–2 left the absent player dropped, so 16 of 17
  entrants remained active. Table 3 drew 0–0–3. With round 2
  paired, editing round 1 failed. Flagging an empty table in published,
  unscored round 2 still allowed rewind. The reopened table 1 changed
  from 2–0 to 0–2. The journal retained both edits and both empty flags.
  A guest withdrawal left 15 active. Replacement matches had new IDs and
  no empty flag. The offline spectator caught up to the late guest's bye
  on reconnect. A second rewind and reinstatement restored the field to 16.
  The late entrant played at table 8. After the first played result, both
  rewind and editing round 1 failed. Table 2 received a double loss. The
  reinstated guest withdrew after round 2. Each of rounds 3–5 paired
  15 active players at seven tables plus one bye.
  The five retained Swiss rounds had no repeated opponent or second bye.
- **Cut and finish.** The spectator stayed on round 5 and a qualifier saw
  pending pairings. Owner, Admin and Staff generated held table order,
  name order and slips. All four quarterfinals matched the published
  pairings. The journal showed a quarterfinal DQ and automatic loss.
  The opponent advanced. Completion blocked both rewind and editing
  the final.

A separate Python calculation used exact fractions, game scores, the
missed loss, double loss, bye and missed-round exclusions for opponents,
fixed random tiebreaks, bracket advancement and frozen Swiss order below
the cut. It checked the eight seeds and advancing seats. All **128 displayed
rows** (16 per round after DQ exclusion) matched on rank, record, points
and three percentages. The champion finished 5–2–1 with 16 points. The
public page and Letter and A4 final PDFs matched all 16 final ranks,
records and points. Each PDF also matched all 48 displayed percentages.
The one-off browser commands, Python calculation, saved round data and
PDFs were local verification aids and are outside the repository.

### Isolated access checks and remaining work

At `805a3c3f` the conduct suites passed 21 in-memory backend tests and
10 web component tests. Removing the event membership in a fixture denied
direct manager lookup, conduct session, reads and writes even with active
Staff access elsewhere. The player's match remained unchanged. Stale DQ
submission failed. Simulated subscription loss cleared open private history
and a pending penalty review. No hosted membership was revoked.

The [pilot](../TODO.md#before-the-pilot) and
[Milestone 2](../TODO.md#milestone-2--competitive-operations) checks
remain open. Repeat on the release candidate with identified backend and
mobile builds, a current card catalog and live access loss in isolation.
Verify the
[device checklist](pilot-device-checks.md), including iOS and Android
adjudication, venue network, accessibility and physical printing. Assign
someone to replace stale sheets. This run did not exercise a human rules
call, provider delivery or restore. Continue manual Swiss pairing review
until the separate rematch gate passes. Keep conduct data synthetic pending
the access and retention decision.

## Combined local rehearsal, 2026-12-18

### Integrated rerun through #133

On merged dev `bbf78aaf0a377d9fe27057bbd54a838b675c4984`, the
[local procedure](rehearsals.md#combined-local-rehearsal) passed at
`7b406708205d7ceac3787a0ba22eb7d979be8118`. Application sources matched
dev. The environment, roles and synthetic data were the same as in
[preparation](#preparation-through-131) below.

- In `47WNWQ` the Standard deck checks and correction, attendance,
  held swap, late admission, live Player View, extension, warning and
  membership loss all passed. Publication acknowledgment, live match
  and visible title took 59.7, 90.9 and 106.3 ms from the same starting
  point. This single local observation cannot resolve #124.
- Both rewinds, the final correction window, withdrawal, reinstatement,
  double loss, cut and formal penalty reproduced the [ledger](#draw-review-and-recovery)
  below. All draw reviews, scores and final rows matched preparation.
  The independent calculation agreed on 128 post-DQ rows. All seven PDFs
  matched, including the by-name sheet after #133 and both final paper
  sizes. Reconstruction in `CFX93Q` matched all 47 retained matches and
  eight standings tables. Both temporary databases were removed.
- An earlier attempt through #132 showed that Chromium's offline setting
  alone could leave the spectator socket open. The preparation run only
  established what the page displayed. This rerun closed that socket and
  confirmed the client was disconnected before and after publication.
  The same page reconnected and showed 17's bye.
- The [four-player scenarios](#separate-four-player-events) also matched.
  Interrupted holds (`HSC6TM`) and keyboard reviews (`NF86D1`) each sent
  zero stale commands, three fresh Staff commands and produced seven
  progress entries across two actors. Cancellation and replacement focus
  passed. The forfeit and corrected no-show (`QM5FFK`) and cancelled then
  reconfirmed DQ (`6THAPR`) agreed with the journal, roster and standings.

The full check passed 2,409 tests. Focused tests passed with one worker
(177 backend and 44 web). ESLint passed on both specs and their shared
browser helpers.

A repeat on the same application sources with verification revision
`b4d85dfce57c0dc3e89187bedc08571a020b72fa` matched all 47 filtered log
lines from preparation. In `C0ZG83`, a second signed-out reader saw the
new round while the disconnected page still showed the old one.
Both rewind records identified the discarded and
reopened rounds. The double loss named both absent players and dropped
neither. The private DQ linked to the journal decision and the automatic
loss revision. Only the generic reason appeared in the journal. The hold
(`KHSSCK`), review (`57KZF2`), forfeit and no-show (`VK3NJX`), DQ
(`3ZVAFE`) and reconstruction (`E2VZTG`) checks passed again.

The release, hosted identity, live catalog, equipment and restore checks
listed below remain open. In particular, repeat both #94 adjudication
cases with real authentication on the identified release candidate.

### Preparation through #131

**Preparation on merged dev through #131.** Web, shared rules and backend
sources were `37a8175d16031b2a9ba0ea4caeb1f58794040f16`. The
[repeat procedure](rehearsals.md#combined-local-rehearsal) uses verification
files from this branch. Repeat after integration on a newly identified
build. The tested sources predate #132. This run does not clear the release or equipment
checks.

- macOS 27.2.1 arm64, America/New_York, Node 26.13.1, pnpm 11.9.0,
  Vite 8.0.16, Playwright 1.62.1, headless Chromium 151.0.7922.34,
  Poppler 26.11.0 and Python 3.15.2. No mobile build or device.
- Local Convex `precompiled-2026-12-17-eff3605`, JS 1.42.0, loopback
  49721 and site 49722. Browser origin 49723 was intercepted in memory.
  Fresh RS256 identities, audience `convex`, separate browser contexts,
  normal access checks and live subscriptions. No shared deployment,
  hosted Clerk, external delivery, payments or monitoring.
- API clients handled setup, attendance, deck writes, admission, table swap,
  scoring and progression for the main event. The browser exercised Player
  View, the spectator page, printing, extensions, warnings, history and DQ
  review. Only the temporary project gained internal helpers for deterministic
  seeds, the card fixture, conduct counts and active membership removal.

### Standard with a Top 8

In `FK0E6V`, Owner, Admin and both Staff accounts checked in arrivals.
Start failed with 15 of 16 checked in. Admin included 16 by override.
Entries 1 and 2 were separate players, 3 was Staff B, 4–16 were guests.
The local `test-1` catalog exercised Standard enforcement. A 59-card list
and 60 Islands with a sideboard Black Lotus failed. Both players'
60 Islands and Staff A's correction adding a sideboard Forest had legal
stored verdicts. Player View showed the correction. Entry 3 used paper.

The same open Player View stayed pending before and after Admin swapped
tables 2 and 1. Both matches kept their players. Player history, the public
link and the refused staff board exposed no seats. Late guest 17 took a
0–2 miss with no table. Owner's two held table PDFs matched the draw on
both sides of admission. From just before Owner requested publication,
acknowledgment, the page's live match and the visible two-line title were
observed at 27.6, 45.4 and 57.3 ms respectively. The original match, opponent
10 and table 1 agreed. These browser clock readings include automation
overhead. They do not explain the historical #124 timeout.

The ordinary rules question was simulated without app input. Staff A
granted five minutes in Pairings. Overview showed the base deadline plus
five minutes and Player View showed 54 minutes remaining and +5 on a
50-minute clock. All scores were open, with no conduct entry or read.
A warning left scores open. Staff B opened the private history in
Registrations and a DQ confirmation in Pairings. Removing only the active
event organization membership cleared both windows live. Both Staff B
and the sibling-only Staff account lost or lacked direct manager and
history access. Stale combined and standalone DQ submissions failed
authorization. Scores, roster, one warning and one read were unchanged.
Staff B retained the sibling role and the same match in Player View.
Admin could still read the warning.

Admin flagged table 1 empty. Completion waited for its recovered 0–2.
Correcting the table 2 no-show from 2–0 to 1–2 kept 16 dropped.
The next draw blocked a direct round-one correction. Its published empty
flag still allowed rewind. All round-one seats and scores survived.
Admin reversed table 1 to 2–0. Dropping 15 produced an odd replacement
draw. The signed-out page stayed on round one while offline and caught
up to 17's bye on reconnect. A second rewind and reinstatement let 17
play at table 7. Replacement IDs were fresh and flags absent. The first
played result then blocked both rewind and editing round one. Both double
loss players stayed active. Entry 15 dropped again after round two.

### Draw review and recovery

The local runner reviewed each hold before release. Seed 1 used descending
tiebreak order 7, 2–6, 1, 8–17. Each eligible player appeared once.
Every Swiss draw had zero repeats, the minimum, and each bye went to the
lowest eligible player without a prior bye. Owner released each reviewed
draw. Table order below starts at 1. Each pair lists the lower entry
first. Retained scores are 2–1 unless marked. A star means 2–0. The runner
discarded superseded copies. Assign a person to replace physical sheets at the venue.

| Round                         | Tables                                                         | Bye |
| ----------------------------- | -------------------------------------------------------------- | --- |
| 1 before the swap             | 12–16, 1–10, 6–9, 3–14, 8–13, 4–11, 7–15, 2–5                  | —   |
| 1 retained                    | 1–10★, 12–16 (1–2), 6–9 (0–0–3), 3–14, 8–13, 4–11, 7–15, 2–5   | —   |
| 2 discarded before correction | 7–8, 2–3, 4–10, 6–14, 5–9, 1–13, 15–17, 11–12                  | —   |
| 2 discarded after drop        | 7–8, 2–3, 1–4, 6–12, 9–14, 10–13, 5–11                         | 17  |
| 2 retained                    | 7–8, 2–3 (double loss), 1–4, 6–14★, 5–9, 10–13★, 15–17, 11–12★ | —   |
| 3                             | 1–7, 6–10★, 8–11, 3–5★, 2–4, 9–13★, 12–14                      | 17  |
| 4                             | 1–6, 2–8★, 3–7, 4–9★, 12–17, 5–11★, 10–14                      | 13  |
| 5                             | 1–2, 3–6★, 4–7, 5–10★, 8–12, 9–11★, 13–17                      | 14  |
| Quarterfinals                 | 1–9★ (DQ), 4–5, 3–6, 2–8                                       | —   |
| Semifinals                    | 1–4, 2–3                                                       | —   |
| Final                         | 1–2                                                            | —   |

While the cut was held, the public page stayed on round five and the
qualifier saw pending pairings. Owner printed by table, Admin by name
and Staff A printed slips. All three PDFs matched all four released tables.
Admin's formal penalty disqualified 9, automatically advancing 1.
The journal retained both empty flags, both rewinds, both previous scores,
the double loss and the DQ loss without the private ruling. Conduct history
retained the warning and linked penalty. Rewind and final edits failed
after completion.

An independent exact-fraction calculation matched the eight seeds, bracket
advancement and all 128 historical rows after DQ exclusion. It removed
misses and byes from opponent inputs, floored at 33% and froze Swiss
order outside the bracket. Final order was 1, 2, 3, 4, 5, 8, 6, 7, 10, 12,
13, 11, 14, 17, 16, 15. Entry 1 finished 8–0–0 on 24 points. Expanded
public rows and both Letter and A4 PDFs matched all ranks, records, points
and 48 percentages. A fresh database (`60TR0Z`) reproduced all 47
retained matches including three byes, and all eight standings tables.
This replay recreated the field and decisions. It did not restore accounts,
private history or a database backup.

### Separate four-player events

Both two-round A1/A6 runs used Owner and Staff A. In `BM7F32`, the Owner
advanced halfway through Staff's pointer or Enter holds. In `GG3EH8`,
click, Enter and Space opened targeted reviews. Cancel had initial focus
and restored trigger focus. Remote advances closed stale reviews and
focused the replacement action. At publication, second-round generation
and last-round completion, interruptions sent zero tournament commands.
After independent Owner reloads, fresh Staff confirmation sent exactly
one timer start, one second publication and one tournament completion
per event, in that order. Each progress log had two actors and exactly seven
progress entries, including two publications, two round completions and
one second-round start. Both completed rounds had four standings rows.

An earlier local hold run stopped on stale test copy. The shared exact
description now includes “Starting table 1”, as required by the merged
progress bar. No product code or timeouts changed.

Both [adjudication cases](../apps/web/e2e/adjudication.ts) ran from
published round one in separate four-guest events. In `NPV99Y` the
journal showed the explicit forfeit and no-show, then 1–2 over the prior
2–0. The roster kept the forfeiting player active and the absent player
dropped. The 2–0 winner placed first, followed by the dropped 2–1 winner,
the 1–2 loser and the forfeiting player. In `RG2ZC0` the Owner cancelled
DQ confirmation, reopened it and confirmed. The roster showed the DQ
and active opponent. The journal showed the reason and automatic loss.
The opponent ranked first ahead of the other winner and loser. The DQ
took no place.

With the verification changes, `VITEST_MAX_WORKERS=2 pnpm check` passed
all 2,408 tests across five workspaces run serially. Focused tests passed
with one worker (177 backend and 44 web). ESLint passed on both specs
and both shared browser helpers.

**Still open.** Repeat using the integrated release candidate, deployed
backend, real authentication flow, current live Standard catalog and
identified mobile builds. Recheck both authenticated adjudication scenarios.
Verify physical devices, venue connectivity, scan and print output, paper
replacement, voice control, screen readers, a human rules call and backup
restore separately. This local check cannot establish any of these.

## First pairing release on loopback, 2026-12-18

**All eight swaps and four controls updated the open Player View in
18.8–25.4 ms against a 4.5-second deadline.** Web and backend sources
were `dev/pilot-readiness` at
`f2105e5f8a10f8443ccc1664eca0de48656946f5` (through #125). This independent
check did not reproduce a stale assignment. The [earlier GY4RMC timeout](#related-checks-and-limits)
at `768d0194` remains unexplained and unverified.

Each event started with the observed player at table 2. The page's only
current-match answers were `pairings_pending` and then `match`. Neither the
held query nor the visible page disclosed a table or opponent, including
after Admin's swap. Both matches kept their players. On Owner's release
the live match and registration IDs matched the staff draw. The visible
table and opponent agreed with both sources without a reload.

The first six rows used fresh events in one database. After the edit or
control, the test harness received the staff draw separately from the
player queries. For the last six we restarted with empty storage and
withheld the staff draw from the browser until publication. Before and
after the edit or control we also verified that player history was empty,
the public query for the held round returned `round: null` and `matches: []`,
and the staff board refused the player. Opponents are synthetic. Each
suffix follows `Player` in both the query and the visible card.

| Event    | Viewport | Held edit    | Table | Opponent | Ack (ms) | Live (ms) | Card (ms) |
| -------- | -------- | ------------ | ----: | -------- | -------: | --------: | --------: |
| `PHZV92` | 1280×800 | Swap 2 and 1 |     1 | 1H       |     12.2 |      20.3 |      24.3 |
| `5Y48XW` | 1280×800 | Swap 2 and 1 |     1 | 2F       |     10.6 |      19.5 |      22.3 |
| `GA8Q03` | 1280×800 | None         |     2 | 3F       |     10.5 |      18.5 |      21.5 |
| `FQZMP4` | 390×844  | Swap 2 and 1 |     1 | 4C       |     10.4 |      16.7 |      18.8 |
| `T067PM` | 390×844  | Swap 2 and 1 |     1 | 5F       |     15.0 |      22.8 |      25.4 |
| `TMV716` | 390×844  | None         |     2 | 6E       |     12.4 |      19.8 |      22.2 |
| `6PW3YS` | 1280×800 | Swap 2 and 1 |     1 | 1E       |     11.2 |      19.2 |      22.5 |
| `S4DMJ4` | 1280×800 | Swap 2 and 1 |     1 | 2D       |     10.5 |      19.2 |      21.9 |
| `CF8RE5` | 1280×800 | None         |     2 | 3A       |     10.6 |      18.4 |      21.2 |
| `86KKA0` | 390×844  | Swap 2 and 1 |     1 | 4A       |     11.2 |      17.2 |      19.3 |
| `2A471X` | 390×844  | Swap 2 and 1 |     1 | 5G       |     10.1 |      17.2 |      19.2 |
| `FD6HM0` | 390×844  | None         |     2 | 6B       |     11.1 |      18.0 |      20.2 |

**A text check can miss a correct card.** Once each card appeared we
looked for an element in **Current match** whose trimmed `textContent`
equalled the table label alone. All 12 checks missed. We repeated that
search for a full 4.5 seconds on two open cards only. Neither `6PW3YS`
(`Table 1`) nor `TMV716` (`Table 2`) matched. In `6PW3YS` the visible
title had two lines,
`Table 1` and `vs Player1E`. The [card](../apps/web/src/components/player-controller/current-match-card.tsx)
nests the opponent in a span, so the title's `textContent` was
`Table 1vs Player1E`. The delivery record merged in #124 lacks the original
locator and live response. This possible false negative cannot establish
what happened in `GY4RMC`.

Between `768d0194` and `f2105e5f` the current-match query, player view
model, presenter and title markup were unchanged. The card gained dialog
focus handling. The staff draw used for comparison did change.
`rounds.listRoundPairings` now reads the round's match-player rows in
one indexed range by `tournamentRoundId` and groups them by match.
The earlier version read players separately for each match. This run
used a different browser and fresh draws. It did not isolate the effect
of the new index, retest the earlier build or exercise staff browser controls.

To [repeat the release](rehearsals.md#repeating-the-first-pairing-release),
use a new organization, accounts and event for each row (capacity 16).
Both runs used macOS 27.2.1 arm64, Node 26.13.1, pnpm 11.9.0, Convex JS
1.42.0 and local backend `precompiled-2026-12-17-eff3605` on
`127.0.0.1:48360` (site 48361). Each used a disposable backend copy with
fresh instance keys, inline RS256 test keys, audience `convex`, no crons,
disabled beacon and closed outbound proxy. Separate authenticated HTTP
clients ran staff operations. No shared deployment, hosted auth, payment
or external delivery was used.

A temporary Vite 8.0.16 entry at `http://localhost:48362` mounted
`getRouter()`, both stylesheets and the real Convex client with local
Start and Clerk adapters. T3's incognito Chromium preview (Chrome 152
user agent, America/New_York) ran the player route. All times use browser
`performance.now()` from the publish request to a local Node relay.
Ack includes the round trip to the relay, which awaited the Owner
client's mutation. Live is the page's `watchQuery` update (`observation: 1`,
reading `localQueryResult()` before forwarding the callback). Card is the
first `MutationObserver` callback with the title and subtitle visible.
We compared `[data-slot="card-title"]` via `innerText`. The temporary
entry, adapters and timing harness stayed out of git. We did not
measure paint or exercise production SSR.
Hosted latency, mobile devices and the full pilot rehearsal remain open.

At `ed608f98` (documentation only over `f2105e5f`),
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,383 tests. Focused runs
on the tested sources passed 75 backend, 30 core and 36 web tests.

## Milestone 2 on the merged pilot branch, 2026-12-18

**The [Milestone 2 web run](rehearsals.md#milestone-2-rehearsal) passed
locally in `MXPJ36`, including live loss of Staff access. One supplemental
live table update in `GY4RMC` remains unverified.** All four events
(`2JD5DM`, `GY4RMC`, `18KVD1` and `MXPJ36`) used the web and backend
sources from `dev/pilot-readiness` at
`768d0194dea68f0c36b44b721ea113cfa8658ea4` (through #116).
The browser evidence predates #117–119, including the field-size
and standings changes in #117. This extends the
[earlier access checks](#isolated-access-checks-and-remaining-work).
It does not verify a deployment or close the pilot equipment checks.

At `03e2205b` (documentation only over `768d0194`), `pnpm check` passed
2,326 tests across five workspaces. The focused runs passed 159 backend
tests and 63 web tests. See the [live access procedure](rehearsals.md#repeating-the-live-access-check)
for the two-window setup and refusal checks.

```sh
export VITEST_MAX_WORKERS=2
pnpm check
pnpm --filter @paper-pairings/backend test adjudication conduct fixedTables drops \
  disqualification manualPairing lateEntry tableStatus standingsPrecision roundPrint deckChecks
pnpm --filter @paper-pairings/web test adjudication-dialog conduct-dialog round-print-dialog \
  organizer-drop fixed-table-dialog standings-view deck-check-dialog
```

### Environment and repeat procedure

The replay reused the browser scripts and independent calculator from
the first run. In EST, the first event's held PDF was generated at
1:29:02 AM and its final Letter sheet at 1:33:29 AM. After resetting
local storage, the replay's held PDF was generated at 1:39:49 AM.
The saved timer started at 1:39:55 AM. The semifinal sheet followed at
1:40:35 AM and the final A4 sheet at 1:40:57 AM. The scripts advanced
play as soon as results were in, without waiting for the timer to expire.

- A disposable copy of the backend ran on macOS 27.2.1 with Convex
  `precompiled-2026-12-17-eff3605` on `127.0.0.1:47360` (site 47361).
  It used empty storage, fresh instance keys, no inherited credentials,
  a disabled beacon and a closed local proxy for action fetches. It used
  a fresh RS256 test issuer with an inline public key and audience
  `convex`. Convex verified the synthetic identities. All application
  permissions and subscriptions ran unchanged. No hosted login, mail,
  payments, monitoring or external delivery.
- The web route tree and both emitted stylesheets ran on
  `http://127.0.0.1:47362`. The temporary Vite 8.0.16 entry mounted
  `getRouter()` with client-side Start and Clerk adapters, a fixed signed
  identity per context and the real Convex client. A separate incognito
  profile held Staff B's history open. Playwright 1.62.1 drove headless
  Chromium 151.0.7922.34 in New York time, with tracing off. Authenticated
  app calls handled setup, round transitions, bulk scores and refusal checks.
  Browser screens covered admission, printing, extensions, rulings, table
  flags, adjudication, individual scores, rewind and live views.
- To reproduce the draw, create accounts in order Owner, Admin, Staff A,
  Staff B, sibling Staff, then players A–G. The `publicCode` counter gives
  Staff B code 4 and A–G codes 6–12, which determine their tiebreaks with
  the event seed. Give Staff B access to both organizations and sibling
  Staff access only to the second.
- Use a free Standard event, capacity 16, three fixed Swiss rounds, cut to
  four, best of three throughout. Hold pairings and leave deck collection
  off. Set `tournaments.seed` to `773788024` during setup. Register A–G and
  then Staff B (player I). Fix A at table 9. After admitting late guest H,
  set H's `tournamentRegistrations.tiebreakRandom` to `488713228` because
  the guest's participant ID changes between runs. Both values came from
  `2JD5DM`. Use internal fixtures only in the disposable copy for these
  settings, membership removal and read-only snapshots.

### Live access and tournament operations

1. Admin tried swapping table 2 with fixed table 9. The server refused.
   Moving 2 to 12 kept both opponents together. Owner admitted H from
   Registrations during the hold. Before and after, all eight name,
   opponent and table rows matched in the PDFs. H had one 0–2 miss,
   zero points and no match. A and B saw pending pairings until release.
2. Owner published the round and then started the 50-minute timer.
   The ordinary question was simulated without app input. Staff A opened
   **Check decklists** at table 9 in Pairings. Both seats showed that
   the event was not collecting lists. Staff A used **Add time extension**
   there to grant five minutes. Overview showed 2:34 AM EST against a
   2:29 AM base deadline.
   A saw 54:57 and +5. B saw 49:56 a second later. All four scores were
   missing. Both `conductEntries` and `conductAccess` were empty. Staff A
   recorded a warning for A at that table. The score stayed open. Scoring table 12
   closed the drop confirmation that Staff B had open for player B.
   Replaying the old drop failed and player B stayed active.
3. Staff B left A's warning open in Registrations and used **Record
   warning or penalty** at table 9 in another window to reach the final
   DQ confirmation. The fixture saved the preview and player match locally.
   A temporary internal mutation removed only Staff B's active membership
   in the event organization.
   Both private views cleared live. Direct Registrations and Pairings
   links returned “Tournament not found” for Staff B and sibling Staff.
   Manager lookup and conduct session returned null for both accounts.
   Convex denied both history reads. Staff B's stale combined ruling and
   DQ, standalone DQ and warning writes all failed authorization.
   Snapshots before and after matched on warning count (one), read count,
   scores and statuses.
   Admin could still read the warning. Staff B retained the sibling role
   and the same Player View match at table 12, a 2–1 win.
4. Admin flagged table 1 empty. Correcting G's table 3 no-show loss to
   a 2–1 win left G dropped. Completion failed until Admin entered
   E's recovered 2–0 win over C. Admin published round 2 with
   E–F, H–B, D–C and I–A at tables 1, 2, 3 and 9. Owner flagged table 1
   empty without entering scores and rewound from Pairings. Round 1 reopened
   with identical match records and no posted standings. Owner reversed
   E–C, completed round 1 again and redrew. All four match IDs changed.
   No flag carried over and H played B. The double loss with both players
   kept active blocked another rewind.
5. The held semifinal PDF matched the two seeded matches below. Owner
   disqualified C from Registrations. A advanced automatically. After
   completion both rewind and a final score edit failed. Activity retained
   both flags, the rewind, both previous scores, the double loss, DQ
   loss and final score. It summarized the warning without its private
   text. Admin found the original table 9 warning in conduct history.

### Independent score check

Use the following synthetic ledger to repeat the calculation. Scores are
in the listed players' order. The reviewer was the local rehearsal runner.
Every Swiss draw, including the discarded one, covered its eligible field
once with no bye or repeat. Zero was the minimum. The table move changed
no opponents. All draws were released.

| Round      | Retained table results                                 |
| ---------- | ------------------------------------------------------ |
| Swiss 1    | 1 E–C 0–2, 3 D–G 1–2, 9 A–F 2–0, 12 I–B 2–1. H missed. |
| Swiss 2    | 1 C–F 2–1, 2 H–B 2–1, 3 D–E double loss, 9 I–A 2–1     |
| Swiss 3    | 1 I–C 1–1, 2 D–B 2–0, 3 E–F 1–2, 9 H–A 0–2             |
| Semifinals | 1 I–F 2–1, 9 C–A 0–2 by DQ                             |
| Final      | 9 I–A 1–2                                              |

A separate Python calculation used exact fractions. It compared all 15
current results with saved match and seat records and checked the original,
reopened and corrected first round separately. Count H's miss only in H's
own totals. Count D–E as two losses with no games. Floor each player's
own game-win percentage at 0.33. Also floor each opponent's match-win and
game-win percentages at 0.33 before averaging. Rank by points, OMW%, GW%,
OGW% and descending saved tiebreak. Swiss order before DQ was I C A F D H G
B E. Seeds 1–4 and 2–3 met in bracket seats 1 and 2. Rank by advancement,
keeping the Swiss order below the cut and excluding C from all placements.

All 40 rows returned by `listRoundStandings` after DQ matched rank, record,
points and all three percentages. Final order was A I F D H G B E, with
12, 10, 3, 3, 3, 3, 0 and 0 points. A finished 4–1–0. The manager table,
signed-out event page and Letter and A4 PDFs agreed on all eight ranks,
records and points. The manager table and both PDFs also matched all 24
percentages.

### Related checks and limits

- In `GY4RMC` (#113, #115), **the first live update remains unverified**.
  With Player View open on pending pairings, Admin swapped held tables
  2 and 1 and Owner released round 1. The check for “Table 1” timed out
  after 4.5 seconds. The cause is unknown. A fresh view showed the right
  table and opponent. A round 2 swap updated the open screen on release.
  Repeat the first release without reloading and compare the live match
  response with the rendered assignment if it stalls.
  The [2026-12-18 follow-up on #125](#first-pairing-release-on-loopback-2026-12-18)
  compared both on fresh events and did not reproduce the timeout.
  A remote list correction replaced the board, dismissed the extension
  draft and invalidated the stale grant request.
  Only the two opponents received the fresh seven minutes. Player queries
  returned neither the staff check nor private boards.
- In `18KVD1` (#108, #115), start, breaking a held match and a remote DQ
  each dismissed an open drop review. Pairing again left it closed.
  Starting at 101, a move expired another staff member's slip preview
  and a swap prevented saving an open score. Regenerated lists and slips
  showed 103, 104 and 110. A's pending view resolved to 103 at release.
- For PDFs, wait for the app's fresh print check to invoke `window.print`,
  capture with Chromium, compare `pdftotext -layout` rows and inspect the
  rendered pages. The first harness omitted the emitted round stylesheet.
  We discarded those PDFs, loaded the stylesheet, reprinted the supplemental
  sheets and repeated the main event in fresh storage. In the replay the
  harness closed a DQ page before verifying persistence. The seat was
  still active. Repeating and waiting for the roster status confirmed the
  save. The temporary harness, database, notes and PDFs stay out of git.
- The [Milestone 2](../TODO.md#milestone-2--competitive-operations) and
  [pilot](../TODO.md#before-the-pilot) follow-ups remain open. Repeat on
  the release candidate with the 17-player Standard scenario, current
  catalog, hosted authentication, identified mobile builds and
  [pilot equipment](pilot-device-checks.md). Human rulings, physical
  printing, accessibility, venue conditions, server-side rendering,
  server route guards, provider delivery and restore
  remain unverified. Assign a scorekeeper to replace old sheets. Keep
  conduct data synthetic pending access and retention decisions.

## Organizer drop confirmation, 2026-12-17

On `fix/pilot-drop-confirmation` at `5a2f7f91`, `pnpm check` passed
(2,170 tests across five workspaces). At the base revision `b82654af`,
a simulated roster update made the entrant ineligible while the confirmation
still showed an active **Drop player** button.

- Web tests with simulated subscriptions verified dismissal on eligibility,
  identity, refund, lifecycle and pairing changes. Returning to the earlier
  state did not reopen the dialog. An unchanged review submitted once.
  A private ruling draft and fixed table request survived a pairing change.
- In-memory Convex tests rejected a different registration, a claimed guest,
  a newly named entry, a payment dispute, start, rewind and new or replaced
  held pairings. The payment gateway was mocked. Fresh reviews still allowed
  cancellations, refunds and immediate concessions.
- The organizer mutation now requires `expectedDropToken`. Release the web
  app and backend together. No schema reset is needed. No shared deployment,
  real payment or external delivery was exercised. The
  [two-session device check](pilot-device-checks.md#organizer-confirmation-and-venue-time)
  remains open.

On 2026-12-18 a mocked failed refund exposed an additional race at
`83943956`. An older purchase became refundable while the newest order on
the reused seat stayed expired. At `8219c5a0`, 109 focused backend tests and
25 web tests passed. The selected entry now loads every refundable order
before enabling cancellation. Changing the set closes the dialog, even
when the count stays the same. The stale command left the seat confirmed
and queued no refund. A fresh confirmation queued one. The tests used
in-memory Convex, a mocked payment gateway and simulated subscriptions.

## Two-staff confirmations, 2026-12-17

The [A1/A6 browser check](../apps/web/e2e/README.md#two-staff-advancing-play)
passed against the Vite server at `http://localhost:3000` on clean
`main` at `83c9b509` (#89 and #91 included). The initial Playwright spec
was byte-identical to the file committed in `991d3834`. The existing Convex
development deployment was `dev:perceptive-guanaco-394`. Its exact deployed
SHA was unavailable and no functions were redeployed. Playwright 1.62.1
used headless Chromium 151.0.7922.34 on macOS 27.2.1. An Owner and a Staff
member signed in through separate Clerk development sessions. Both events
used four synthetic players, free entry and two fixed Swiss rounds.
Invitation mail was disabled.

`pnpm test:e2e organizer-two-staff --trace off` passed all three tests
(authentication setup and two scenarios) in one minute. In each scenario
the owner published round one, generated round two and completed the final
round while the scorekeeper was confirming those same actions.

- **Hold, `MQN0R8`.** The scorekeeper's clock paused halfway through the
  800 ms hold. After the remote change, continuing past the deadline and
  releasing Enter or the mouse sent no tournament mutation.
- **Review, `DB4JFX`.** Click, Enter and Space opened a dialog naming the
  action and its event or round. Cancel had initial focus. Cancellation
  returned focus to the trigger. A remote advance closed the review and
  focused the replacement action without sending a command.

After each interruption the owner's reloaded board still offered the
expected next step. Fresh confirmation sent exactly one command to start
the timer, publish the second round or finish the tournament, respectively.
The owner observed each result live and after reload. A separate read of
the stored records for each event found two audit actors, one timer start,
two round publications, two completed rounds with four standings rows each and
one tournament completion.

The rerun with the test code committed as `05c408a4` used the same server
and deployment. Both cases passed again (`BXPV8T` hold, `5RJE5X` review),
including active Owner and Staff membership checks. A separate read found
the same audit counts and standings row counts. Setup also refused an
invalid Clerk secret key, a mismatched web deployment URL and a mismatched
Clerk publishable key in three separate checks before sign-in.

At `90f6737a`, `pnpm test:e2e organizer-two-staff` passed all three tests
on the same development environment (`14DM0R` hold, `KV9FVH` review).
The spec now checks the stored audit sequence by role and standings counts
on every run. Staff started the first timer, published round two and
completed the tournament. The Owner published round one, completed both
rounds and generated round two.

The browser scenarios check that the client sends no stale command.
The backend tests separately exercise server rejection of a stale target.
The following focused runs passed 49 and 89 tests respectively.

```sh
pnpm --filter @paper-pairings/web test tournament-progress-bar.test.tsx progression-timeline.test.ts next-step.test.ts
pnpm --filter @paper-pairings/backend test tournaments.convex.spec.ts manualPairing.convex.spec.ts
```

`pnpm check` passed with 2,109 tests. Repeat on the pilot build and check
physical voice control and screen reader activation before sign-off.

## Milestone 3 capture and A5 rerun, 2026-12-17

### Publication and delivery logic

The [two-round rehearsal](rehearsals.md#milestone-3-rehearsal) passed in
`convex-test` at `ad8ec53b` on `test/pilot-delivery-capture`. The
[spec](../packages/backend/convex/deliveryRehearsal.convex.spec.ts) used
synthetic identities, capture mail, token-free push handoffs and a blocked
network. The clock started at 15:00 UTC on 17 December. The test stepped
through due pages and leases manually to control failures and replay.
These times describe the scenario, not throughput.

- Staff sent one personal invitation. E could neither open D's grant nor
  register with it. D could open it without taking a seat. A–D registered
  and only D had mail (one handoff, one captured acceptance).
- Staff could read the held print data. Admin saw the same two tables.
  A–D saw pending assignments and no matches through a direct round read.
  A's history was empty. Only A's preferred phone and B got generic
  start notices, with no table and a tournament destination without a match ID.
- Staff published twice. A got one assignment. B's first handoff failed
  before acceptance, with no retry at 9.999 seconds and one successful
  retry at 10 seconds. A's fresh query returned the same assignment.
  The signed-out spectator and E could not read pairings.
- The one-minute clock started at 15:05. Staff extended A and B's table
  five minutes and scored C and D's slip. No reminder at 15:08 or one
  millisecond before 15:13. At 15:13 only A and B received a reminder
  each. A's report cleared both actions. Replaying the check sent nothing.
- Holding round two preserved round-one standings and history. After
  release A's link opened the right match for A only. B's refusal was
  retryable. Staff started the clock, marked an unresolved table empty
  and rewound. B's second lease was suppressed for `assignment` before
  handoff. Replaying fan-out and the old deadlines sent nothing. A's link
  returned null and the old score submission failed. Round one reopened
  with no completed standings.
- Correcting the slip changed public and entrant standings during the
  replacement hold. Both matches had new IDs and no empty flags. A and B
  each got one fresh assignment after release. The old link stayed dead.
  Across the event there were 11 push handoffs, two temporary refusals
  and nine acceptances. No delivery had two acceptances.
- A replaced a list before play and could no longer edit during the hold.
  Staff corrected that replacement. The directory and a known list code
  stayed private through round completion. Finishing the tournament
  exposed the three eligible lists including the correction, excluding
  D's paper exception. Public ranks matched Staff, participant history
  had two rounds and spectator pairings stayed closed.
- In a separate held start, B's uncertain handoff parked. Applying the
  same simulated confirmation twice left one handoff and a confirmed
  delivery. A's permanent invalid-token response retired only the selected
  phone. Cancellation suppressed the queued operator retry for `access`.
  The page showed cancellation without releasing matches or lists.
  D's invitation was again the only mail.

The focused backend run passed 117 tests. Quiet hours were off during
the rehearsal. Separate push tests checked quiet hours with simulated
time. The 15 web and 36 native tests used mocks for announcements,
toast dismissal, replay on reconnect, device handling and result-slip
printing. No live browser, physical printer, native build, OS notification
or multi-client subscription was exercised. The focused commands were

```sh
pnpm --filter @paper-pairings/backend test deliveryRehearsal.convex.spec.ts outbox.convex.spec.ts push.convex.spec.ts publication.convex.spec.ts publicDecklists.convex.spec.ts invitations.convex.spec.ts
pnpm --filter @paper-pairings/web test player-controller.test.tsx round-print-dialog.test.tsx
pnpm --filter @paper-pairings/native test tests/player.test.tsx tests/notification-device.test.tsx
```

### Timed outbox capture

The backend at `243d0f72987b6785f50fcc885d6022fe88329213` (also the
runtime code at `ad8ec53b`) ran in a disposable copy on macOS arm64,
Convex `precompiled-2026-12-17-eff3605`, SQLite,
`http://127.0.0.1:48370` with site port 48371. This repeats the
[earlier A5 run](#local-pairing-alert-rehearsal-on-2026-12-17) after
retry isolation and queue wakeup changes. Each row was run once on
17 December, 23:02–23:06 Eastern, using the server wall clock.

Each field had one synthetic capture route per confirmed account.
Fixture creation was outside the measurement. A temporary internal
mutation called the normal tournament start with automatic publication,
twice in the same transaction for concurrent fields. Each run started
with four staff invitations already sending and one queued. Temporary
capture adapters waited ten seconds per invitation before returning
uncertain and 250 ms per push batch before acceptance. The ordinary
scheduler, sweep, fan-out, leases and handoff checks ran locally.
The temporary `outbox.ts` (SHA-256
`9e3adce986dab61c2fbfe382c0426f532e7e50ad326b0fa8cb652ba9394ba901`)
rejected non-capture mail, nonempty push payloads and batches larger
than 16. The timing changes were confined to this disposable copy.

Times in seconds run from the publication fact's `occurredAt` to the
first and last recipient's `deliveryAttempts.handoffAt`, grouped by
`eventId`. Paired values follow event creation order. Overlap counts
push handoffs during four simultaneous mail handoffs in progress.

| Players per event | First handoff | Last handoff    | Overlap | Peak push leases |
| ----------------- | ------------- | --------------- | ------- | ---------------- |
| 17                | 0.056         | 0.056           | 17      | 17               |
| 17 × 2            | 0.084 / 0.084 | 0.085 / 0.085   | 34      | 34               |
| 128               | 0.075         | 0.690           | 128     | 64               |
| 128 × 2           | 0.238 / 0.279 | 3.041 / 2.542   | 256     | 64               |
| 512               | 0.120         | 3.336           | 512     | 64               |
| 512 × 2           | 0.243 / 0.227 | 7.520 / 7.683   | 1,024   | 64               |
| 2,048             | 0.295         | 21.292          | 816     | 64               |
| 2,048 × 2         | 3.640 / 1.546 | 48.776 / 46.586 | 704     | 64               |

All 8,115 unique event registrations had one attempt, handoff and
simulated acceptance. Zero missing, duplicate or expired alerts.
All 40 mail timeouts parked. No provider receipts were requested or
received.

Separate post-run queries supplied the last two columns and batch sizes.
For each run, combine the fields' push attempts and count the maximum
simultaneous leases from `startedAt` inclusive to `finishedAt` exclusive.
Count a push in the overlap column if its `handoffAt` falls within four
mail intervals from mail `handoffAt` inclusive to `finishedAt` exclusive.
Of 1,662 scheduled jobs, 509 were `dispatchPush`. Counting leases in their
arguments gave 507 batches of 16, one of two and one of one.

The slowest handoff left **11.224 seconds** of the one-minute lifetime.
At full capacity the single and paired runs both took longer than the
earlier local measurements (18.904 and 45.106 seconds respectively)
and the [virtual model](outbox.md#receipts-and-operations) (8 and 16
seconds). One sample on each backend version cannot establish a trend.

These samples omit live installation selection, provider throttling
and device delivery. Keep posted pairings authoritative. Repeat A5 on
the release deployment before relying on the one-minute window. Both
Clerk token paths, controlled inboxes, signed receipts, bounce handling
and physical iOS and Android checks remain open. No external delivery
was enabled.

## Local pairing alert rehearsal on 2026-12-17

The A5 changes were uncommitted on `12f46c54` and match the delivery
files committed in `7df1c8b3`. The SHA-256 of the
concatenated files `outbox.ts`, `model/delivery.ts`, `model/pushProvider.ts`,
`model/invitationMail.ts` and `schema.ts` under `packages/backend/convex`
was `88a9b57a691d4299fbf885f856c0780b1c11318019ce82b4640525e20795650c`
before adding the temporary instrumentation. The later changes to isolate
retries and combine queue wakeups were tested separately with regression
tests. The [subsequent rerun](#timed-outbox-capture) covers those changes.

An isolated local Convex backend (`precompiled-2026-11-20-3d58575`) ran
automatic first-round publication, recipient selection, scheduling and
[delivery capture](outbox.md#rehearse-without-sending). Each registration
had a synthetic route. Four simulated invitations occupied all email slots
for ten seconds. Each push batch waited 250 ms before recording acceptance.
The queue allowed 64 push recipients in flight and 16 per request.

Each time below runs from publication to the last recorded handoff for
that tournament. Simultaneous events published in the same mutation.

| Players per event | Last handoff per event |
| ----------------- | ---------------------- |
| 17                | 0.095 s                |
| 128               | 1.213 s                |
| 512               | 5.960 s                |
| 2,048             | 18.904 s               |
| 128 and 128       | 2.061 s and 2.022 s    |
| 2,048 and 2,048   | 45.106 s and 42.868 s  |

Publishing immediately after seeding two full fields hit the local
4 MiB/s write limit. The timed run used the already seeded fields and
started at publication. It excludes fixture setup and the failed start.

Every recipient reached handoff and simulated acceptance. Zero alerts
expired. No real provider requests or receipt checks ran. This exercise
omitted live installation selection, provider throttling and device delivery.
Repeat on the release deployment before relying on the one-minute window.

## Payment exceptions, isolated branch checks (2026-12-17)

On `feat/pilot-payment-exceptions` at `84b2d14d96db71cec7ff44b66d58b69b95190a10`,
`pnpm check` passed with 2,160 tests across five workspaces. An isolated
anonymous Convex instance at `http://127.0.0.1:39331` accepted the schema,
indexes and functions with a dummy issuer. Reset and reseed older
pre-production refund and transfer fixtures for the required organization IDs.

- Five targeted backend suites passed 140 tests using synthetic data and
  mocked Stripe calls. Coverage included a demoted Admin with an open
  cursor, workspace isolation, a late refund restoring access, paging
  across disputed convention and tournament orders, and a lost response
  followed by a dispute, repeated retries and a capability block. The
  gateway recorded one transfer through that recovery.
- The organization profile and payout card suites passed 11 tests with
  simulated subscriptions. A separate local Chromium 151.0.7922.34
  component exercise at 360 and 920 pixels used the web styles, mocked
  routing and Convex hooks, and blocked network requests. It checked
  paging, conflict feedback, refund and payout action arguments, visible
  retry feedback and horizontal overflow.
- No shared deployment, authenticated browser session, external delivery
  or real provider request was used. Live subscriptions, release sandbox
  reconciliation, dispute resolution and live-mode readiness remain open.

## Delivery baseline and follow-ups

The original audit on 2026-10-28 examined the repository at `7fc16a3`.
The table includes later updates. Use the dated entries below for the
scope of each exercise.

| Work                                   | Implementation and merge evidence                                                                                                                                                                                                                                             | Deployment verification                                                                                                                                                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing invite links                  | On `main`, PR #18, `b795666`. Private-event invite grant, join redirect, regeneration and disabling.                                                                                                                                                                          | Backend specs and browser join coverage exist; no current-release deployment result recorded.                                                                                                                                                  |
| Random event codes and web QR sharing  | Merged in PR #51 at `66d4cd72`. Random six-character event codes, a shared join resolver and the organizer QR dialog with download and print.                                                                                                                                 | The personal dev DB was reset on 2026-11-04 for string `publicCode` and required `seed`. The invite-links browser spec passed there. Repeat public, unlisted, private, rotated/disabled and changed-visibility cases on the release candidate. |
| Native free/approval join              | PR #51 also merged native join, withdrawal, the scanner, web payment handoff and the shared web/native registration decision.                                                                                                                                                 | See the [iOS simulator](#native-join-on-the-ios-simulator-2026-11-04) and [Android emulator](#android-font-changes-and-maestro) records. The [physical camera checks](pilot-device-checks.md#camera-if-using-qr-entry) remain open.            |
| Organizer guest/email enrollment       | Merged in PR #50 at `7673dac`, with the follow-up fix `1d4423b`. Add-guest and enroll-by-email flows, event-local names, claim on sign-in and app open, checkout takeover of an enrolled seat, with backend specs, web dialog tests, and the `enrollment-claim` browser spec. | No deployment result recorded. Verify enrollment, claim at sign-in, and the checkout takeover of an enrolled seat against the release candidate.                                                                                               |
| Web design foundation                  | Merged PR #32, `8ca7c9d`; PR #33, `89050e3`; PR #34, `4cb170d`. Theme/branding, Overview, layout, table controls, and component styling.                                                                                                                                      | Figma completion and source code establish design/implementation status. Full accessibility and responsive deployment audits remain open.                                                                                                      |
| Convention ticket types and door sales | Merged with PR #23, `1411825`; ADR 0004 and `conventions/ticketTypes.ts`. Registration spans the live convention until complete/cancel.                                                                                                                                       | Specs exist; no current-release badge Checkout or door-sale deployment result recorded.                                                                                                                                                        |
| Payments and recovery                  | Payment foundation in PR #20; Connect updates in PR #30, `2fe531a`; refund recovery in PR #40, `9c0798a`; unpaid-entry sweep fix in PR #42, `721911e`.                                                                                                                        | Historical sandbox exercise below. Current-release sandbox and live-mode readiness remain open.                                                                                                                                                |
| Monitoring                             | Web browser/SSR and native Sentry wiring is on `main`. Convex reporting is configured per deployment outside the codebase.                                                                                                                                                    | A setup-script run for projects/DSNs was previously reported. Receipt of test events and source-map readability are not recorded. Convex Pro was the recorded backend-integration blocker; current account state was not inspected.            |
| Deployment tooling and CI              | `apps/web/vercel.json`, web-build CI added at `00b1ef5`, and `srvx` start script at `7fc16a3` are on `main`.                                                                                                                                                                  | A CI build without runtime credentials is not a deployment smoke test. Vercel configuration, deployed auth/data flows, and custom domain remain unverified here.                                                                               |

The QR records below use stage labels from the [original plan](https://github.com/jayXYZ/tournament-os/blob/0d7e775b3c06445a068f9fd9ae995383b04317a5/docs/plans/qr-join.md).
See [QR follow-ups](plans/qr-join.md) for the stage key and remaining work.

## F18 tournament CSV import, isolated checks on 2026-12-17 and 2026-12-18

On `feat/pilot-csv-enrollment`, `1e783f25` included fixed tables and approval
coverage from `dev/pilot-readiness` at `b82654af`. A disposable loopback
Convex backend with a synthetic organizer and unrelated account ran the
public preview and confirmation functions. The unrelated account could
use neither. Two concurrent confirmations of one 100-row synthetic CSV
admitted 100 entrants once and refused the stale confirmation. A fresh
preview reported 100 duplicates, including the name-only guest, and 50
seats left out of 150.

At `cf15dc59`, 80 targeted backend tests passed across CSV import,
enrollment, attendance, late entry, fixed tables and return contracts.
The 17 targeted web tests passed across the import, enrollment and
fixed-table dialogs. The CSV workflow used jsdom with stubbed Convex
calls, including correction, stale previews and late-loss confirmation.

### Chromium dialog verification, 2026-12-18

At `5b952878`, after merging `dev/pilot-readiness` at `e86296d8` (including
#103), the import dialog passed at 1440 × 900 and 360 × 740 CSS pixels in
Chromium 152. One incognito tab ran the widths sequentially. A temporary
loopback Vite harness mounted the actual dialog with the app stylesheet
and file input. A local transport connected its preview and confirm calls
to the public Convex functions in `convex-test` with a synthetic organizer
and a separate empty, check-in-enabled event for each width.

- A UTF-8 CSV with BOM, CRLF, a quoted name containing a comma and escaped
  quotes, an invalid email on line 2 and a repeated name on line 4 showed
  one ready row, one duplicate and one error. Confirmation was disabled.
  Both previews before confirmation left the events at zero participants,
  zero registrations, zero confirmed seats and two setup audit entries each.
- Choosing the corrected file and previewing again showed two ready rows
  and one duplicate. One click on **Confirm import (2)** closed the dialog,
  showed the success message and admitted the email-addressed entrant and
  the name-only guest. Both seats awaited check-in.
- Reopening the dialog and selecting the corrected file again showed three
  duplicates and disabled confirmation. Each event still had two participants,
  two registrations, two confirmed seats, five audit entries and one
  confirmation call. Neither dialog overflowed horizontally. The narrow
  replay scrolled vertically and Cancel remained reachable.

This covered the pre-start dialog in isolation. The full Registrations
route, Clerk sign-in, live Convex transport, late entry in Chromium and
physical devices were outside this run.

**Organizer-file handoff remains open.** Rehearse with the organizer’s
own files alongside F2 when available. These checks used synthetic data
only. They did not exercise a deployed browser session, shared backend,
external delivery or payment processing.

## Historical verification record

On 2026-10-04, the roadmap recorded a Stripe sandbox exercise covering hosted
Connect onboarding, thin-event account status sync, webhook-fulfilled paid
tournament registrations, a player-cancel full refund with organizer-absorbed
fees, and a completion sweep with two charge-anchored transfers. The exercise
found account-creation and restricted-key permission issues that were fixed.

The record does not include a deployment URL/name, tested SHA, or provider
event references. It predates the October refund recovery and sweep fixes and
does not establish convention ticket coverage, native Checkout, or live-mode
readiness. Retain it as historical evidence and repeat the relevant cases for
the release candidate. See [payments](payments.md) and the
[refund recovery runbook](refund-recovery.md).

## F21 local tournament copy checks, 2026-12-17

On `feat/pilot-event-cloning` at `dfbadd57`, based on
`dev/pilot-readiness` at `b82654af`, `pnpm check` passed with 2,169 tests.
`SENTRY_AUTH_TOKEN='' pnpm build:web` passed with uploads disabled.
Node 26.13.1 reported a deprecation warning for `module.register()`.

With `TZ=Asia/Tokyo`, these focused checks passed on the same revision.

- `pnpm --filter @paper-pairings/backend test cloneTournament returnContracts`
  passed 16 tests. In isolated Convex fixtures, New York weekly starts
  kept their local times across both 2027 clock changes. Skipped and
  repeated starts and deadlines were refused. Checks covered permissions,
  stale settings and venues, convention attachment, payout readiness,
  fresh codes and isolation of entries, invitations, submissions, rounds
  and a pending order.
- `pnpm --filter @paper-pairings/web test copy-tournament-dialog venue-time`
  passed 9 tests. DOM tests with mocked Convex and navigation checked
  deadline suggestions, edits, clearing, renewed confirmation after date
  changes, stale review and opening draft settings.

No authenticated browser, shared deployment, external invitation or
payment provider was exercised. This verifies a single copy locally.
Recurring series remain separate.

## F21 deadline review checks, 2026-12-18

On `feat/pilot-event-cloning` at `76a323c0` with dev through `140d5066`,
`pnpm check` passed all 2,175 tests. The same two focused commands above
passed 16 backend and 12 web tests with `TZ=Asia/Tokyo`. The web build
passed with Sentry uploads disabled. Additional cases covered five-digit
year input, correcting an invalid deadline, the past-date warning and
phase overrides. These were local checks with the same limits as the
December 17 run.

## Native join on the iOS simulator, 2026-11-04

Scope: the PR 2a "Simulator deep links" matrix of the original QR plan,
run as the Maestro flows in `apps/native/e2e/` (see the native README,
"Device E2E (Maestro)"). This is a personal development environment, not a
release candidate, and it says nothing about Android or physical devices.

- Tested SHA: `2b3d36a` on `qr/verify-join`, stacked on `feat/qr-codes` at
  `cd1be4e`; not merged. Backend functions were pushed from that tree.
- Backend: Convex development deployment `dev:perceptive-guanaco-394`, Clerk
  development instance. Payments: none. Paid events used the dev-only
  stand-in Stripe account (`devSeed:markOrganizationPayoutsReady`); no Stripe
  call was made and nothing was paid.
- Build: Expo dev client, Debug configuration from `expo run:ios`
  (`com.paperpairings.app` 0.1.0, build 1; Expo SDK 56.0.23, React Native
  0.85.3, expo-dev-client 56.0.27), Xcode 27.0 (27A266a). JS from Metro with
  a cleared cache at the tested SHA.
- Device: iPhone 17 Pro simulator, iOS 26.5. Maestro 2.12.1 (Temurin JDK
  17.0.21). Signed in as the runner's Clerk test user through the dev-only
  ticket link, not AuthView.
- Runs: every flow with `EXPO_PUBLIC_WEB_ORIGIN` unset, 17/17 passed in
  8m44s (seed run `62f2009a`). Flows 03 to 06 again with
  `EXPO_PUBLIC_WEB_ORIGIN=http://localhost:3000`, 4/4 passed (seed run
  `9dba7445`). Each run seeds its own organization, `E2E Native Join <run>`.

| Scenario                         | Flow                         | Expected                                                                                                           | Observed                                                                            |
| -------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Free event                       | `01-free`                    | "Register for this event", Entry "Free", "8 spots left"                                                            | Pass                                                                                |
| Approval event                   | `02-approval`                | "Request to register"; tapped, "Registration pending organizer approval"; withdrawn, back to "Request to register" | Pass; both toasts shown                                                             |
| Paid event, web origin unset     | `03-paid`                    | Entry "<total> ($15.00 entry + <fees> fees)"; "Paying isn’t available in the app yet. Finish on the web."          | Pass; a hierarchy probe of the same setup read "$16.53 ($15.00 entry + $1.53 fees)" |
| Paid event, web origin set       | `03-paid`                    | "Pay <total> on the web", "You’ll sign in again on the web to pay."                                                | Pass; probe read "Pay $16.53 on the web"                                            |
| Paid event with approval         | `04-paid-approval`           | "Request to register", "8 spots left · <total> due after approval"                                                 | Pass; probe read "$16.53 due after approval"                                        |
| Comped badge holder, paid event  | `05-comped`                  | "Register for this event", "8 spots left · included with your convention badge", no payment copy                   | Pass                                                                                |
| Badge-gated child event          | `06-badge-gated`             | "This event requires a confirmed E2E Badge Convention badge — register for the convention first."                  | Pass                                                                                |
| Public code (typed in lowercase) | `07-public-code-typed`       | Resolves; "Register for this event"                                                                                | Pass                                                                                |
| Unlisted event's public code     | `08-unlisted`                | "Register for this event"                                                                                          | Pass                                                                                |
| Public code after going private  | `09-went-private`            | "Code not found"                                                                                                   | Pass                                                                                |
| Private event                    | `10-private-invite`          | Public code "Code not found"; invite "Register for this event"                                                     | Pass                                                                                |
| Rotated invite                   | `11-rotated-invite`          | Old code "Code not found"; new code "Register for this event"                                                      | Pass                                                                                |
| Disabled invite                  | `12-disabled-invite`         | "Code not found"                                                                                                   | Pass                                                                                |
| Setup-stage codes                | `13-setup-codes`             | Public code and invite both "Code not found"                                                                       | Pass                                                                                |
| Signed out, then sign in         | `14-signed-out-then-sign-in` | "Sign in to register"; after sign-in on that screen, "Register for this event"                                     | Pass                                                                                |
| Event full                       | `15-full`                    | "Tournament is full", "2 of 2 registered"                                                                          | Pass                                                                                |
| Approval mode while full         | `16-approval-full`           | "Tournament is full", no "Request to register"                                                                     | Pass                                                                                |
| Already registered               | `17-already-registered`      | "You’re registered", "Open the event"                                                                              | Pass                                                                                |

Found while setting up: the documented `pnpm --filter @paper-pairings/native ios`
build failed on Xcode 27 because pod targets declared deployment targets
below iOS 15; fixed in `311745f`. The first suite run had two failures in
the harness itself (a bundle reload racing the sign-in link), fixed before
the recorded runs. No defect was found in the join screen or the backend.

Not covered, and still open in [the roadmap](../TODO.md) section 8:

- Android: the machine had no Android SDK or emulator.
- Physical iPhone and Android devices: none were used.
- The QR scanner, camera permission, torch, and haptics (PR 2b, not built)
  and the Stripe payment round trip (PR 4); the pay hand-off button was
  asserted, not tapped.
- Google sign-in through AuthView; the ticket link stands in for it.
- Join states the matrix does not list: pending with a payable order,
  waitlisted, declined, closed, and a badge that does not cover the event's
  day. They remain covered only by `join-action.test.ts`.
- Taking a seat directly ("Register for this event") and "Open the event"
  were asserted, not tapped.
- The suite runs by hand; it is not in CI or EAS Workflows.

## Free approval-mode registration in Chromium, 2026-12-17

Tested [free-approval.spec.ts](../apps/web/e2e/free-approval.spec.ts) on
`test/pilot-approval-workflows` at `b6778377` (base `243d0f72`). Playwright
1.62.1 ran headless Chromium 151.0.7922.34 on macOS 27.2.1. A temporary
Playwright config started a fresh Vite server at `http://localhost:4387`
with a strict port. The browser connected to the existing Convex development
deployment `dev:perceptive-guanaco-394`. Its deployed SHA was unknown.
No functions were pushed. The organizer and each applicant used separate
Clerk development sessions.

The [isolated run](../apps/web/e2e/README.md#free-registration-approval)
passed 3/3 in 34.8s with tracing off, one worker, no retries and no
rate-limit errors. It included organizer authentication and two free
two-seat test events, both cancelled in teardown.

- **Approval and promotion.** The review count rose from one to two,
  fell to one after waitlisting and cleared after approval. The pending
  and waitlisted applicants occupied zero seats. Approval took one seat
  and a generated guest took the other.
  The organizer could still reject the waitlisted player but could no
  longer approve them. Cancellation freed one seat. The player remained
  waitlisted until manual approval, then saw their registration confirmed.
  The former entrant saw a full event with no way to reapply.
- **Withdrawal and rejection.** Withdrawal cleared the review count and
  reapplication restored it. After rejection the roster showed rejected
  and the player saw the decline even after reload. Neither registration
  nor withdrawal was offered despite two vacancies. Organizer approval
  reversed the rejection and the player saw one confirmed seat.

Earlier runs of the same scenarios passed 3/3 at `d236f951` (38.4s and
37.4s). The repeat logged `upsertMe` rate limits, so the spec switched
to in-app navigation. At `a043d24f` setup passed but the first scenario
timed out waiting for publication after a hold on Overview. The cause is
unknown. The second scenario did not run. Publishing through the Settings
dialog passed 3/3 at `09b29355` and again with explicit applicant context
cleanup at `d1c1c101` (32.2s each). No limits or sessions were reset.

This development check covers web controls. It did not attempt a direct
mutation to bypass rejection, withdraw from the waitlist or reject a
confirmed entrant. Native clients, paid flows and release deployments
were outside this run.

## Mobile web join handoff, 2026-12-18

Local checks on `feat/pilot-open-in-app` at `76c39ee5` covered
[QR stage 2c](plans/qr-join.md#open-in-the-app). A temporary Vite harness
on localhost port 43178 loaded the join and tournament routes, TanStack
browser history, event components and styles in Chromium 152. It used
synthetic events, the backend code normalizer and local stand-ins for
authentication, queries and registration.

- At 390 × 844, signed-out public and private joins normalized lowercase,
  dashed and lookalike input. The redirects used the Public Code for the
  event path and added only `?invite` for the invite. The app link carried
  the corresponding six or ten characters. No automatic launch occurred.
  Resizing to 1280 × 844 hid the link. Fresh event links with or without
  the invite and arbitrary search input showed no app link.
- Both web sign-in buttons retained the event URL in the fixture. Free
  registration sent the invite only on the private path. Selecting and
  closing a decklist changed only `decklist` and kept the app link.
  Revocation removed the link even when the registered viewer retained
  the event. Unknown codes offered sign-in when signed out. Signed-in
  unknown and malformed codes showed **Code not found**.
- Focused tests passed across web (133), backend (31, including rotation
  and disabling), shared link parsing (36) and native player UI (39).
  Expo Router 56.2.21's path extractor and the shared parser preserved both
  normalized codes and leading-zero numeric examples in Node. The native
  join screen passes that path parameter to the shared resolver.

The authenticated Playwright cases were listed only. No deployment,
Clerk redirect, live registration, OS scheme launch, device or simulator
was tested. Installed and missing-app behavior still needs device checks.

## Web registration panel on the shared derivation, 2026-11-04

Scope: PR 3 of the original QR plan, the web `RegistrationPanel` moved
onto `deriveRegistrationAction` in `@paper-pairings/core`, whose projection
`deriveJoinAction` also feeds the native join screen. This is a personal
development environment, not a release candidate.

- Tested SHA: `ed73394` on `qr/web-panel-derivation`, stacked on
  `qr/verify-join` at `9a6295c`; not merged. The branch changes no backend
  code; functions were pushed from that tree with `convex dev --once`.
- Backend: Convex development deployment `dev:perceptive-guanaco-394`, Clerk
  development instance. Payments: none. The web specs register for free
  events, and the native paid flows stop at the hand-off.
- Web: the Vite dev server started by the Playwright config, Playwright's
  Chromium, signed in through the Clerk ticket setup project.
- Native: the dev client build of the 2026-11-04 native record (Debug,
  `com.paperpairings.app` 0.1.0, build 1, Xcode 27.0 (27A266a)), JS from
  Metro with a cleared cache at the tested SHA. iPhone 17 Pro simulator, iOS
  26.5, Maestro 2.12.1. Signed in through the dev-only ticket link.

| Run                                                            | Result                                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `invite-links.spec.ts` and `enrollment-claim.spec.ts` (web)    | 4/4 passed (auth setup plus 3 tests) in 55.7s                                            |
| Every Maestro flow, `EXPO_PUBLIC_WEB_ORIGIN` unset, first run  | 16/17 (seed run `d2a98dfe`); `05-comped` failed before its join screen opened, see below |
| `05-comped` alone                                              | Passed (seed run `a0b09a0c`)                                                             |
| Every Maestro flow, `EXPO_PUBLIC_WEB_ORIGIN` unset, second run | 17/17 passed in 8m32s (seed run `a5befe8a`)                                              |
| Flows 03 to 06, `EXPO_PUBLIC_WEB_ORIGIN=http://localhost:3000` | 4/4 passed in 1m50s (seed run `458bb750`)                                                |

The first run's `05-comped` failure was in the shared sign-in setup: after
the ticket link, home showed "We couldn't verify your account" (the auth
gate's unverified state) through the 60-second wait, so the flow never
reached the join screen. Its cause is not diagnosed. It did not recur in
the next 22 flow runs.

Not covered: in a browser, the panel's approval, paid, post-approval,
waitlisted, declined, dropped, disqualified, and eliminated states. They are
pinned only by the component characterization rows
(`apps/web/src/components/tournament-public-page.test.tsx`) and core's
`join-action.test.ts`. The other web specs (organizer happy path,
corrections, mid-round drop) were not run; they don't reach the panel.
Android and physical devices were not used.

## Native QR scanner on the iOS simulator, 2026-11-04

Scope: PR 2b of the original QR plan, the native scanner, run as four new
Maestro flows (18 to 21) beside the existing join matrix in
`apps/native/e2e/`. A simulator has no camera, so this covers the scanner's
entry points, permission states, and typed codes, and nothing that needs a
real QR code. This is a personal development environment, not a release
candidate.

- Tested SHA: `ba289b1` on `qr/native-scanner`, stacked on
  `qr/web-panel-derivation` at `b7eab32`; not merged. The branch changes no
  backend code; functions were pushed from that tree with
  `convex dev --once`.
- Backend: Convex development deployment `dev:perceptive-guanaco-394`, Clerk
  development instance. Payments: none; the paid flows stop at the
  hand-off.
- Build: a fresh dev client from `expo prebuild --clean --platform ios` and
  `expo run:ios`, Debug (`com.paperpairings.app` 0.1.0, build 1; Expo SDK
  56.0.23, React Native 0.85.3, expo-dev-client 56.0.27, expo-camera 56.0.8,
  expo-haptics 56.0.3), Xcode 27.0 (27A266a). The Podfile deployment floor
  still applied, and the generated Info.plist carries
  `NSCameraUsageDescription` and no `NSMicrophoneUsageDescription`. JS from
  Metro at the tested SHA; Metro was restarted with a cleared cache before
  the second full run.
- Device: iPhone 17 Pro simulator, iOS 26.5. Maestro 2.12.1 (Temurin JDK
  17.0.21). Signed in through the dev-only ticket link, as the runner's
  test player or, for the empty home, its new never-registered newcomer.
- Camera permission set per launch through Maestro's `launchApp`
  permissions: allowed unless a flow says `unset` or `deny`.

| Run (`EXPO_PUBLIC_WEB_ORIGIN` unset throughout) | Result                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Every flow, first run                           | 20/21 (seed run `7fc36184`); `21-scan-typed` failed in its sign-in setup, see below         |
| `21-scan-typed` alone                           | Passed (seed run `17a4e86d`)                                                                |
| Every flow, second run, Metro cache cleared     | 20/21 (seed run `70ae4bfd`); `17-already-registered` failed in its sign-in setup, see below |
| `17-already-registered` alone                   | Passed (seed run `d2d5501c`)                                                                |
| Every flow, third run                           | 21/21 passed in 10m30s (seed run `ecb93452`)                                                |

| Scenario                            | Flow                  | Expected                                                                                                                                                                               | Observed                                         |
| ----------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Scanner from the home header        | `18-scan-from-header` | Camera allowed: "Point the camera at the event’s QR code", "Turn on flashlight", "Type a code instead"; Close returns home                                                             | Pass; the preview is black (no simulator camera) |
| Scanner from the empty home         | `19-scan-empty-state` | Newcomer's home: "No active tournaments" and "Scan a QR code to join"; it opens the scanner, Close returns to the empty home                                                           | Pass                                             |
| Camera not asked yet, then refused  | `20-scan-permission`  | Explainer "Scan an event’s QR code"; "Allow camera" raises the system prompt with the configured usage string; "Don’t Allow" turns it into "Camera access is off" with "Open Settings" | Pass                                             |
| Camera refused before launch        | `20-scan-permission`  | Straight to "Camera access is off", "To scan QR codes, turn on camera access for Paper Pairings in Settings.", "Open Settings", typing still offered                                   | Pass                                             |
| A link from elsewhere, typed        | `21-scan-typed`       | `https://example.com/menu/7KQ2MX`: "Not a Paper Pairings code", the scanner stays, the text stays for fixing                                                                           | Pass                                             |
| Public Code, typed in lowercase     | `21-scan-typed`       | The free event's join screen, "Register for this event"                                                                                                                                | Pass                                             |
| Back to the scanner, then an invite | `21-scan-typed`       | The join screen's "Scan" back arrow returns to a scanner that takes a code; the private event's invite typed as `XXXXX-XXXXX` opens its join screen                                    | Pass                                             |
| The 17 join-matrix flows            | `01` to `17`          | As in the 2026-11-04 native join record                                                                                                                                                | Pass                                             |

Found while building: with the scanner registered as a `fullScreenModal`,
the join screen it pushed came up as a page sheet with no back arrow,
because the native stack presents every screen pushed after a modal as a
modal. The scanner is a full-screen card that slides up instead (plan,
PR 2b "As built"). `expo install` through the pnpm filter re-resolved
unrelated lockfile peer suffixes; the committed lockfile is a root
`pnpm install`'s pure addition.

Both failures were the sign-in symptom the web panel record describes for
`05-comped`: after the ticket link, home showed "We couldn't verify your
account" through the 60-second wait, before the flow reached its first
assertion of its own. They hit different flows (one right after the
newcomer's flow, one not), 2 of the 65 flow runs in this record, and each
passed on its rerun. Not diagnosed; it is in the shared sign-in setup, not
the scanner.

Not covered, and still open in [the roadmap](../TODO.md) section 8:

- Anything needing a camera, so a physical device: scanning a real Join QR
  and a foreign QR code, the scan lock and its 1.5-second repeat window,
  re-arming after backing out, the camera and torch going off under the
  join screen and in the background, the torch itself (its button was
  asserted, not tapped: the dev client's tools button sits over it), the
  haptic, and granting access in Settings after a refusal ("Open Settings"
  was asserted, not tapped). The intake and lock rules are pinned by
  `packages/shared/src/scan-intake.test.ts`.
- Android: no SDK or emulator on the machine, so the Material Symbols scan
  icon and the Android permission flow are unverified.
- The suite runs by hand; it is not in CI or EAS Workflows.

## Review fixes on `qr/review-fixes`, 2026-11-05 and 2026-11-07

Not a release check: no simulator or device was exercised, and the browser
runs are the specs noted below, against the personal dev deployment.
`qr/review-fixes` stacks on `qr/native-scanner` at `146637d` and is the
head of PR #51; it fixes the findings of a review of the QR join stack. The
derivation, join-route, scanner, dev-seed, and backend fixes are covered by
unit tests, component tests, or convex-test specs; the native navigation and
dev-session-link fixes rest on typecheck, lint, and the installed expo-router
source; the Maestro runner's deployment pin, issuer gate, and credential
scrub rest on `node --check`, lint, and throwaway scripts against the
installed Convex CLI and dotenv, not on a runner execution. `pnpm check`
passes on the branch. What changed that a device run should re-check:

- Join states: a pending entry owing payment whose badge now comps the event
  registers free, with Withdraw beside the button; a pending entry owing
  payment on a full direct-mode event (by the event's approval setting now,
  not the order's purpose) reads "Tournament is full" beside Withdraw; a
  hidden badge-gated parent still gates its public child without naming it.
- A signed-out viewer whose code or event page opens nothing is offered "Sign
  in to view this event" (web event page, web join route, native join
  screen). The Playwright invite-links spec's signed-out assertions were
  updated to it, and the spec passed (both tests plus the auth setup, 48 s)
  in Chromium against the personal dev deployment with the branch's backend
  pushed, at `907dd55`, 2026-11-05. The other browser specs were not run.
- Native navigation: "Open the event" from a join screen the scanner opened
  returns home first; a dev session link closes only its own screen and acts
  on every new ticket.
- Scanner: the repeat window remembers several recent codes and restarts
  when the camera is ready.
- The Maestro runner pins the Convex deployment over any deploy key, checks
  the Clerk issuer before seeding, and keeps credential-named variables out
  of Maestro and xcrun (the Convex CLI keeps only its own `CONVEX_*`
  variables). The dev seed refuses a live Stripe key.

A second review round, 2026-11-07, fixed ten more findings in one commit
after `ada3aac`. An eleventh — that the badge comp of an entry owing payment
checks capacity on an approval-mode event — was not a defect: the Checkout
webhook makes the same seat decision when a payment lands, so a full event
seats no one either way; the comments now say so. The core, web, and backend
fixes are covered by unit tests, component tests, or convex-test specs; the
native join view's clock change rests on typecheck and the shared clock's
tests; the runner's wider credential-name rule rests on `node --check` and a
throwaway script against sample names. `pnpm check` passes. What changed
that a device run should re-check:

- The web event page offers a viewer Convex could not verify the handshake
  restart and sign-out (the shell the `/join` route already showed) instead
  of "Tournament not found".
- A disqualified seat gets no "Cancel registration" button while registration
  is open, since the server refuses that cancel; eliminated and disqualified
  seats both read as locked there.
- An order held across the clock's ticks is dropped when the event changes
  under a mounted panel (a route updating its params in place), so one
  event's order never picks another's button while it loads.
- The native join view and the web order hooks keep the client clock still
  while the order query is skipped (a free event, a signed-out viewer), so
  those surfaces no longer re-render once a minute.
- The Maestro runner also scrubs names with `KEY` as an inner segment
  (`AWS_ACCESS_KEY_ID`), `PASSWD`, and a trailing `PAT` or `AUTH` segment. A
  credential inside a URL-valued variable is still not caught by name.
- Backend, no behavior change intended: the event page, the join URL, and the
  admin code lookup share one code-to-tournament helper; the child-event
  badge gate has one rule behind the mutation's refusal and the page's
  warning; the page reuses the viewer its access rule resolved.

The invite-links and enrollment-claim Playwright specs passed (four tests
with the auth setup, 53 s) in Chromium against the personal dev deployment
with this round's backend pushed, 2026-11-07. The other browser specs were
not run.

A third review round, 2026-11-08, reviewed the whole stack as PR #51 in six
path slices (backend; core and shared; web; native; the E2E harness; docs)
and fixed its findings in `5a6cf8e`. Behavior changes: Checkout refuses a
payment at capacity in approval mode too (an approved player on a full
event was charged and refunded by the webhook), and the derivation blocks
"Complete payment" as full in every mode; a confirmed seat whose newest
order closed unpaid mirrors no payment status, so a badge comp of an entry
owing payment no longer reads "Unpaid" on the roster; the dev seed allows
only test-mode Stripe keys; the web badge-gate notice waits for the viewer
auth gate and the locked seat's copy follows the lifecycle; a release build
sends a dev session link home; the scanner opens through `navigate`; the
runner requires the app's `EXPO_PUBLIC_CONVEX_URL` to name the seeded
deployment, forwards signals to Maestro, and serves tickets on a per-run
secret path. Covered by convex-test specs, core and web component tests,
`pnpm check`, the invite-links and enrollment-claim browser specs (four
tests with the auth setup, 56 s, 2026-11-08, this round's backend pushed),
and the Maestro run recorded next.

A fourth round, 2026-11-08, re-reviewed the six slices with those fixes
applied and fixed its findings in `39be9c9`: the payment-status mirror is
re-derived when a row enters or leaves the confirmed state, not only on
order writes, so an enrolled or restored seat over a cancelled checkout
reads as owing nothing (spec added); the web registration panel reads the
page's one viewer auth gate instead of running a second; the runner takes
the deployment host from the backend's `VITE_CONVEX_URL`, fixes the ticket
server's expected Host once, and exits with the forwarded signal's status;
the typed-code Maestro flow waits for the keyboard layout to settle before
tapping the field (see the scanner reruns below); a core row pins the
comped viewer's payable order on a full event. Covered by `pnpm check`
(backend 527, core 464, web 247, shared 108), the invite-links and
enrollment-claim browser specs (four tests with the auth setup, 52 s,
2026-11-08), and the scanner flows below.

## Native Maestro suite after the third review round, 2026-11-08

Scope: every Maestro flow in `apps/native/e2e/` (the 17 join-matrix flows
and the 4 scanner flows), run once at `5a6cf8e`, the third review round's
fix commit on PR #51. The runner changed in that round (the app-deployment
check, signal forwarding, the secret ticket path), so this is also its
first execution since the review fixes began. A personal development
environment, not a release candidate.

- Tested SHA: `5a6cf8e` on `qr/review-fixes` (PR #51). Backend functions
  were pushed from that tree with `convex dev --once`.
- Backend: Convex development deployment `dev:perceptive-guanaco-394`,
  Clerk development instance. Payments: none; the paid flows stop at the
  hand-off.
- Build: the 2026-11-04 Debug dev client (`com.paperpairings.app`, Expo SDK
  56, expo-camera 56.0.8, expo-haptics 56.0.3), reinstalled on the
  simulator as built; the round changed no native module. JS from Metro at
  the tested SHA. `EXPO_PUBLIC_WEB_ORIGIN` unset.
- Device: iPhone 17 Pro simulator, iOS 26.5. Maestro 2.12.1 (Temurin JDK
  17.0.21). The runner's new gate confirmed `EXPO_PUBLIC_CONVEX_URL` named
  the seeded deployment before seeding.

| Run                                                   | Result                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every flow                                            | 18/21 in 13m (seed run `29478785`); `18-scan-from-header` and `02-approval` failed in their sign-in setup, `21-scan-typed` at one text assertion |
| `18-scan-from-header`, `02-approval`, `21-scan-typed` | 2/3 (seed run `01037c6e`); `21-scan-typed` failed in its sign-in setup                                                                           |
| `21-scan-typed` alone                                 | Passed (seed run `926f0327`), the text assertion included                                                                                        |

Every flow passed at this SHA: 21 of 21 across the three runs, 25 flow runs
in all.

The three sign-in failures are the intermittent failure the earlier records
describe, with a new face: home stayed signed out ("Sign in to follow your
matches and standings live.") through the 60-second wait, under a toast
reading "[ClerkProvider] Failed to sync native client state: No session was
found with id sess\_…". Metro's log carried the same error each time, naming
the session the dev link had just ended — consistent with the Clerk
provider's native state sync racing the dev link's sign-out and ticket
sign-in, though not shown to be its cause. One hit the full run's first
flow (the reinstalled dev client's first launch over the 2026-11-04
install's data), one its third, and one the third flow of the rerun: 3 of
25 flow runs, against 3 of about 100 in the earlier records, and each
passed on rerun. Not diagnosed; it is in the shared sign-in setup
(`apps/native/src/app/dev/[action].tsx` and the Clerk provider), not in any
flow's own steps.

The text assertion that failed once in the full run: after typing
`https://example.com/menu/7KQ2MX` and "Continue", `21-scan-typed` asserts
the text is still in the field for fixing. It passed on the rerun that
reached it (`926f0327`; the first rerun failed in its sign-in setup) and
on 2026-11-04, then failed in four of five runs later in the day (the
scanner reruns below). Diagnosed from a `maestro hierarchy` dump of the
field in that state: it read `Thttps://example.com/menu/7KQ2MX`. Maestro
taps the field at the position it had before the keyboard rose; the panel
then moves up to stay above the keyboard, and the tap lands on the
keyboard's top row, where mid-screen is the "T" key (the screenshots'
field scrolled three characters, not two, for the same reason). The flow
now waits for the layout to settle before each field tap
(`waitForAnimationToEnd`), and passed. Not an app defect: the field held
exactly what was typed.

### Scanner flows after the fourth round, `39be9c9`

The fourth round changed the runner (the host check, signal handling, the
ticket server) and, on the scanner screen, only a comment (a keyboard inset
offset was tried in between and dropped; the Android keyboard padding
itself landed in `5a6cf8e`), so flows 18 to 21 ran again on that tree, with
the same dev client, deployment, device, and Maestro as above and JS from
Metro at the working tree that became `39be9c9`:

| Run                                                  | Result                                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Flows 18 to 21                                       | 3/4 (seed run `ea6d9207`); `21-scan-typed` failed in its sign-in setup, the Clerk sync toast again |
| `21-scan-typed` alone, with the inset offset         | Failed at the URL text assertion, twice (`e6c203ee`, `79f25771`)                                   |
| `21-scan-typed` alone, offset dropped                | Failed at the same assertion (`f114882e`), which cleared the offset as the cause                   |
| `21-scan-typed` alone, a wait after the field tap    | Failed at the same assertion (`2c4c6f17`); a hierarchy dump then showed the stray "T"              |
| `21-scan-typed` alone, the wait before the field tap | Passed, all three typing steps included (`b4250675`)                                               |

Still not covered: anything needing a camera or a physical device, Android,
the native payment return, and CI (the suite runs by hand). See the
2026-11-04 scanner record and [the roadmap](../TODO.md) section 8.

## Private registration and scanner on iOS, 2026-12-18

The native client source was `67c47fb3`. Maestro 2.12.1 used a fresh iPhone
17 Pro simulator on iOS 26.5 with a copy of the installed Paper Pairings
development build (`com.paperpairings.app`). Only the app binary was copied.
The runner used its synthetic player and newcomer on Clerk development and
Convex `dev:perceptive-guanaco-394`. The development issuer matched the native
publishable key. The installed binary and deployed backend revisions were
unknown. No deployment or shared reset took place.

### Device runs

With local test changes, `5dd80681` passed flow 10. Flow 21 opened Expo’s
developer menu when Maestro tapped “Scan a QR code”. The hierarchy placed
the floating Tools button over the center of that control. Run `d44c2460`
passed 10, 14 and 19 and repeated the same scanner failure. Maestro passed
the boolean launch argument without the leading dash iOS requires for a
UserDefaults override. The test now passes a string for this launch.

At `0c1495db408c534f6a9ecaaa8d895a425fd7a75c`, run `6556ab9f` passed
10, 19 and 21 together. The launch override removed the overlay.

- **10** showed “Sign in to view this event” without the private title.
  Signing in on the same Public Code gave “Code not found”. Following the
  Invite Link and registering opened the named event with “Waiting for
  round one” and History.
- **19** switched to the newcomer, opened the scanner from the empty list
  and returned to that list.
- **21** switched back to the player. After the foreign URL and lowercase
  Public Code checks, the player typed a dashed invite code and registered
  in a second private event. Typing its Public Code on a fresh scanner showed
  “You’re registered”. Both registration and “Open the event” reached
  that event’s Match screen. A single native Back action from each
  returned to “Your tournaments” with the scanner and join screen absent.

The runner checked both event IDs against the synthetic player. Each had
confirmed entry and active participation. Each Public Code resolved for the
player and returned null anonymously. The simulator was deleted afterward.

`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,326 tests. Targeted runs
passed 31 backend invite and join-code tests, 61 core auth and access tests,
and 40 native player tests.

### Sign-in investigation

The prior wait for “Your tournaments” could already match the previous
session on relaunch. The test now requires signed-out home before it mints
a new ticket. Flows 10 and 14 then wait on the original join screen for
the signed-in result. The newcomer flow also checks the empty list. No
authentication or token validation code changed.

The [earlier Clerk sync error](#native-maestro-suite-after-the-third-review-round-2026-11-08)
comes from the native event handler in `@clerk/expo` 3.4.6. That handler
can refresh the JS client and activate a session independently of the dev
link’s sign-out and ticket redemption. Neither the sync error nor the
unverified home reproduced here. These runs do not establish which step
caused the earlier failures or whether the new wait prevents them.

### Remaining device checks

This run covers typed input on a simulator. Android, release builds, real
QR capture, camera shutdown and re-arm, torch, haptics and payment return
remain outside this check. See [the roadmap](../TODO.md) section 8.

## Session link sign-in race, 2026-12-29

This follows up the intermittent test sign-in failures in the
[2026-11-04](#native-qr-scanner-on-the-ios-simulator-2026-11-04),
[2026-11-08](#native-maestro-suite-after-the-third-review-round-2026-11-08)
and [2026-12-18](#sign-in-investigation) records. Everything here ran in
Node 24.24.0 on `24227329` with this change, against an in-memory Clerk API
and native SDK. No device, Clerk instance or Convex deployment was used.

### Reproduced

Clerk's native SDK keeps its own client and has JS fetch the client again
when it changes. Holding one of those responses until after the link's
`setActive` gave these results every time:

- **`@clerk/expo` 3.4.6 with `clerk-js` 6.18.0**, the versions behind the
  recorded failures. A fetch that began before the sign-out logged
  "[ClerkProvider] Failed to sync native client state: No session was found
  with id …", naming the ended session. React's `useAuth` still reported the
  new session, but Clerk had no active session and `getToken` returned null.
  Convex can't verify a viewer without a token, which is home's "We couldn't
  verify your account". This used a throwaway script.
- **`@clerk/expo` 4.18.11 with `clerk-js` 6.50.6**, the current versions. The
  2026-11 path is closed: Clerk now discards a fetch that began before the
  sign-out. A fetch that begins after the sign-out and is answered before the
  ticket is redeemed still gets through. JS drops to signed out and stays
  there while the server keeps the new session, because Clerk sees no change
  to pass on to the native SDK. When someone is signed in, Maestro opens a
  separate sign-out link first. That avoids the race only if JS begins the
  resulting fetch before the sign-in link's own sign-out. When the native SDK
  reports the change later than that, the old link code loses the session in
  this order too.
- **Overlapping links**, on current versions. A sign-out that reached Clerk
  after a second link had signed in ended the new session too.

### Inferred

The first result matches the toast and the unverified home in the records.
No trace from those runs shows the order of requests, so this is the likely
cause, not a confirmed one. The signed-out home under the same toast was not
reproduced on 3.4.6. How often the current race happens on a device is
unknown. The Maestro wait that could match the previous session's home was
closed in #125 and is a separate problem.

### Change

- Session links run one at a time. Each fetches the client and signs out until
  the server says no session is left, because `clerk.signOut` does nothing
  while a stale response has left the client with no sessions. A session the
  server has already ended is dropped locally.
- Clerk writes the responses to its own requests into the client the link
  reads, so an older one can replace the link's answer before it is read. An
  answer therefore only counts when that client shows the same sessions after
  two requests in a row. If the server ends the session between those requests
  and an older response replaces the second answer, the app keeps the ended
  session until Clerk's next native update.
- After a link finishes, it keeps the app on what the link asked for: its
  session, or none after a sign-out. If a late response activates a session a
  link ended, or drops the link's own, the link corrects it. It restores its
  own session only if the server still lists it, then checks again in case the
  session ended meanwhile. A sign-in also checks before it finishes. If the
  ticket fails, the app stays signed out.
- Any other session counts as a sign-in from elsewhere only if the server lists
  it. Each link also remembers the sessions it saw, so a late response can't
  pass one off as new after it has ended.
- A sign-out, a sign-in from elsewhere or a failed check ends the watch. A
  failed check drops the link's session and any session the check activated.
- A check that is running when someone signs in elsewhere asks Clerk again and
  follows that session. Its older answer also empties Clerk's list of
  sessions, and the app's own "Sign out" does nothing for a session that isn't
  listed. So the check puts the active session back on the list.
- The sign-in screen closes when the server confirms the new session, so home
  is not shown early. If Convex refuses the active session, the screen says so
  and offers "Try again" and "Sign out". If Clerk drops the session during that
  wait and the check fails, it shows the error. If the server has ended the
  session, the screen closes to a signed-out home. While offline it keeps
  checking.

Clerk's own `signOut` and `setActive` can still overlap outside these links.
That is how the SDK behaves in any build, and this doesn't change it.

Clerk's reload asks for the client with `_include_client`. Whether the server
then sends it twice was not checked. If it does, two cases that also need a
sign-in elsewhere and a failed request still end wrong: the app can end signed
out while that sign-in is valid, or on that session after it has ended.

A session that no link has seen, such as one restored at launch, is kept if a
late response activates it and the check on it then fails. Without the server's
answer it can't be told from a new sign-in.

If someone signs in elsewhere after the ticket is redeemed but before Clerk
activates its session, the link fails and the app can stay signed out while the
new session is valid. The old link code does the same.

If Clerk has loaded a sign-in made elsewhere but not announced it when a link's
last request before signing out is answered, the link misses it. A sign-out
link then leaves that session on the server, and a sign-in link fails. Maestro
never signs in from two places at once.

Release builds still redirect both links home before any of this runs.
AuthView sign-in, token selection and the Convex handshake are unchanged.
AuthView doesn't sign out first, so it was not tested for this race.

`apps/native/tests/session-link-clerk.test.tsx` runs the link against the
installed Clerk packages. At least one test fails when any of these is removed:
the queue, the fetch before sign-out, its confirmation, the watch after a
sign-in or a sign-out, its first or repeated check, the wait for a running
check or the report of a failed one.
`apps/native/tests/session-link.test.tsx` covers the screen and the release
redirect.

### Not covered

The Maestro suite was not run. It creates Clerk users and seeds a shared
development deployment. [The roadmap](../TODO.md) section 8 keeps the device
runs open.

## F20b shared halls and table changes, isolated checks (2026-12-18)

On `feat/pilot-manual-table-controls` at `f6774f1a510b160a4ef5ca3aa80f867a0371f852`,
`pnpm check` passed with 2,172 tests across five workspaces. A copy of the
backend loaded on anonymous local Convex at `http://127.0.0.1:33817` with
a dummy issuer. Generated types matched the checkout. No shared deployment
or external delivery was used. The optional numbering fields need no reset.

- The focused backend run passed 66 tests across fixed tables, manual
  pairing and push. Synthetic draws covered Swiss and bracket numbering,
  independent meeting seats, fixed requests, swaps, awards, scores, stale
  writes, cancellation, advancement and rewind. Held assignments stayed
  out of player and public responses. Simulated detailed push showed the
  moved table at release.
- Five web suites passed 49 tests. Staff saved a starting number, reviewed
  a draw and swapped held bracket matches across a table filter. A stale
  score draft and old slip preview could not be submitted or printed.
  Web and native player tests checked the release announcement and hidden
  tables during a hold. The focused native run passed 37 tests. Client
  checks used DOM fixtures and simulated subscriptions.
- Live multi-client use, physical printing and device announcements remain
  open. Follow [shared halls and table changes](pilot-device-checks.md#shared-halls-and-table-changes).
  Check other events' ranges with their scorekeepers. Occupancy is per round.

**Pending integration checks.** F21 should copy the event's starting
number as a draft setting and leave requests, round counters and match
moves behind. For F26, verify that a standings hold neither unlocks
released tables nor changes pairing visibility, print revisions or alert
timing. Neither branch was included in this run.

### F20b with F21 and F22, 2026-12-18

At `65827a1ba676b688183851163191a858e317e2fb`, including
`dev/pilot-readiness` through `2b252a38`, focused local suites with
`VITEST_MAX_WORKERS=2` passed 95 backend, 58 web and 40 native tests.
The backend ran in memory and the clients used simulated subscriptions.

- A source event started at 101 with a fixed table at 102, a manual move
  and a Swiss pairing edit. The draft retained 101, with no roster, fixed
  requests, rounds, matches or inherited counters. A new request at 37
  left the first ordinary table at 101. A changed starting number invalidated
  an open copy review.
- Visiting judges, scorekeepers and coverage helpers saw no held tables
  and could neither set the starting number nor move a match. They saw
  the final table at release. The organizer could no longer move it.

**F26 follow-up.** Independently hold standings and pairings in both
orders, including across a cut and rewind. Check that standings release
does not publish a held assignment, change a pairing print revision,
repeat an alert or unlock released tables. F26 was outside this run.

## Milestone 1 rehearsal, 2026-12-12

**Development rehearsal with PDF output.** Free, unlisted Standard test
event `28G7B5` ran at `9137b4da5ca2456be36e5efd97ae7d63925c3856` on
`main`. Convex development deployment `dev:perceptive-guanaco-394` was
synced from this checkout. Clerk development accounts used test tickets.
The web app ran at `http://localhost:3108` in Playwright Chromium
151.0.7922.34. The installed Paper Pairings Expo development client
(`com.paperpairings.app`) ran the checkout's Metro bundle on an iPhone
17 Pro simulator with iOS 26.5. The native binary was reused. Its build
revision was not established.

The exercise used the web UI for role checks, print previews and rewind,
the iOS UI for registration, deck entry and two result reports, and app
queries and mutations for setup, bulk entries, pairing and scoring. The
field played five best-of-three Swiss rounds and a single-elimination Top 8.

- **Admission and decks.** The iOS player joined through the event code.
  Fourteen simulated accounts and two guests filled the other seats. Owner,
  Admin and Staff each checked in a player through the web roster. Starting
  at 16 of 17 failed as expected. An Admin recorded a reason for including
  the last player. Standard release `standard-20261212100624-v1` rejected
  the iOS player's 59-card list and accepted 60 cards. The draft survived a
  tab change. A Staff correction added one sideboard card, appeared on iOS
  and preserved the original. All 15 submitted lists checked legal. The
  two guests had recorded exceptions.
- **Pairings and corrections.** Round one awarded a 2–0 bye. Breaking two
  held tables and swapping opponents invalidated the open print preview.
  The player saw a three-minute extension, confirmed a 0–0–3 draw on iOS
  and earned one point. A partial round-two score survived a History visit.
  Rewinding the published round before any player entered a result invalidated
  its preview and reopened round one with all scores intact. An Admin reversed
  table 4 from 2–0 to 0–2. The journal retained both scores. A guest withdrew
  between rounds. The replacement round had eight tables, a new opponent
  on iOS and a cleared draft. A second rewind after result entry was refused.
- **Reconnect and release.** A signed-out web spectator stayed on round one
  while offline with its Convex socket closed. It caught up to the replacement
  round two on reconnect without reloading. During the held Top 8 the public
  view and native history stopped at round five and iOS showed pairings
  pending. Owner, Admin and Staff printed table order, name order and slips
  respectively before release. All four tables matched the published web
  view. The iOS player's table and opponent matched the sheet.
- **Finish.** The iOS player reported a 2–0 final and finished first at
  7–0–1 with 22 points. After relaunch, reopening the code showed the
  completed event, history and standings. All 17 public and signed-in
  ranks matched. An independent calculation from game scores using exact
  fractions, bye exclusions, playoff advancement and fixed tiebreaks matched
  all 136 round ranks and records. Both Letter and A4 final PDFs matched all
  17 ranks, records, point totals and 51 displayed percentages.

**Separate recovery drill.** A fresh in-memory `convex-test` database used
numbered stand-ins, the saved tournament seed and per-entry tiebreak values.
The replay applied the manual pairing changes, corrected scores and withdrawal.
It verified each table and bye before entering scores, completed the event,
then compared the eight reconstructed standings against the saved results.
All 48 pairings including the bye and all 136 standings rows matched on
rank, points and match record. This established competitive reconstruction
only. Account, deck and journal restoration and a hosted database restore
were outside the drill.

**Standings correction, 2026-12-12.** The original check reproduced a
ranking bug. Both calculations sorted players who missed the cut by
cumulative tiebreakers. Swiss places 9, 10 and 11 became 10, 11 and 9
after the playoffs. The PDF comparison established agreement with the
implementation but missed the requirement to preserve Swiss order.

Replaying the same saved games in an isolated database with the working
tree fix on `9137b4da` preserved the Swiss order of all nine nonqualifiers
through all three playoff rounds. The bracket, scores and Top 8 placements
were unchanged. The original development event and PDFs retain the old
ranks. On the same development deployment, the public, player and organizer
web views and the iOS simulator now show “Champion” in place of “Still active”
for the winner. The label is derived when reading the completed event.

**Open in [§8](../TODO.md#8-event-day-outputs-and-client-parity).**
Chromium captured the app's print sheets as PDFs at the print call. No
printer was configured, so the system dialog, physical output and paper
posting remain unverified. Keep a paper fallback. The separate Maestro
fixture, Android, physical devices and accessibility checks remain open.

## F26 local standings review, 2026-12-17

On `feat/pilot-standings-review`, `pnpm check` passed at `7c4ec603` with
2,170 tests. Rebasing onto `ecb3137f` produced `7bd1eefe` with identical
implementation and tests. Only the upstream roadmap changed.

- An isolated anonymous Convex instance at `http://127.0.0.1:34726`
  accepted the schema and functions. A synthetic organizer and two players
  completed a free Swiss round. Public and player queries returned no standings
  until release. Closing the event kept the released round provisional.
  Approving the final preview changed the public label to final.
- Ten Convex tests covered automatic publication, staff and audience gates,
  staff printing, stale approvals, held cuts, profiles, name changes, late
  entry, disqualification, replacement, rewind, cancellation and finals.
  Web tests checked a stale dialog and provisional results on a closed event.
- In a separate local copy, 114 backend, 22 web and 37 native tests passed
  with the code from F21 (`2664062d`), event staff (`f1aed786`) and
  reinstatement (`808c51a4`) over the fixed-table and registration base.
  An additional check found that F21 omitted `reviewStandings` from its
  copy policy. Both weekly-copy cases failed until the local experiment
  added that setting to the allowlist. All 20 cloning and review tests then
  passed. That adjustment belongs in integration once the cloning code lands.

These checks used synthetic data, a placeholder issuer and component tests.
They did not exercise a shared deployment, external delivery, a browser,
physical printing or a native device.

## F26 pilot integration, 2026-12-18

On `feat/pilot-standings-review`, `pnpm check` passed all 2,270 tests at
`a2e8fcec` on the pilot base through `2b252a38`. After #111, the native
typecheck and 259 targeted tests passed at `871ea80d`. After #112, the
web typecheck and 395 targeted tests passed at `c10de313` on `56576f9e`
(169 backend, 186 web including the public page and join route, 40 native).
All runs used `VITEST_MAX_WORKERS=2`.

- F21 copies the standings review setting into a fresh draft. The original
  keeps its rounds, approvals and standings. Changing the setting invalidates
  a pending copy.
- Visiting judges, scorekeepers and coverage staff cannot read, print or
  approve held standings. Event roles alone grant no registered-only access.
- The decklist directory opens at the configured time. Opponent access
  follows published pairings and ends after the result, even during a hold.
- The organizer drop tests use the current confirmation token. A reinstated
  player outside a no-cut bracket stays dropped in the released standings
  until a new approval shows the correct eliminated placement.

These checks used isolated fixtures. They did not include the pending
event-scale branch, shared deployments, external delivery or device runs.

## F26 with the frozen field-size candidate, 2026-12-18

On `feat/pilot-standings-review`, `54e0a4fa` merged scale candidate
`89137283` after pilot `143c4409`. The checks below used
`VITEST_MAX_WORKERS=2`.

- At `bf235d8d`, 425 targeted tests and all 2,331 workspace tests passed.
  The suites covered a held table move, published tables staying locked
  through review and rewind, visiting staff permissions, private deck checks,
  copying policy without approvals, reinstated placement and retained rows.
- After pilot `67c47fb3` (#116), 79 targeted backend tests and all 2,347
  tests in `pnpm check` passed at `5108e3b1`. A batch of late entrants stayed
  out of the approved standings until staff released the revised field.

The [field-size runner](rehearsals.md#milestone-4-local-field-sizes) used
SQLite Convex `precompiled-2026-12-17-eff3605` on separate loopback ports.
The 2,048-player runs used `--review-standings --paced --metrics` with
eight scoring clients. Some runs overlapped. Local identities bypassed JWT
verification. No shared backend, paid entry, delivery, browser or device
was involved.

- With eight concurrent registrations per wave, the Swiss runs at
  `eac0d396` and `bf235d8d` required 1 and 32 serial retries respectively.
  The bracket opener at `44d151e7` required 13. All three verified the
  standings after recovery and exited nonzero for those registration
  conflicts. Automatic Swiss and bracket runs passed at 17 on `bf235d8d`.
- With `--serial-registration --bracket-first` at `9bc507cc`, 2,048
  registrations and 1,024 scores passed without retries. Rewind revoked
  the release. Recompletion reproduced the placements, rejected the old
  approval token and required fresh approval before the same redraw.
- The Swiss control at `9bc507cc` stopped when SQLite removed a journal
  during disk sampling. At `ea937914`, a simulated missing journal in a
  17-player run verified the bounded retry and cleanup.
- At `ea937914`, the 2,048-player Swiss control with `--serial-registration`
  completed all registrations, 3,072 Swiss results and seven playoff
  results without retries. Public and entrant rows matched each approved
  preview. Both rewinds revoked the reopened release. Recompletion required
  fresh approval. The held Top 8 draw stayed private. Publishing pairings
  kept the approved rows unchanged until staff released the 2,040
  eliminations. Closing left that table provisional until the final release
  matched all staff placements. The final release used 2,116 queries and
  wrote 2,050 documents. The disposable instance was removed.

## F26 reviewed names and rewind, 2026-12-18

At `abd2988b` on `feat/pilot-standings-review` (pilot `f7495821` and
names candidate `77738076`), 516 focused tests passed with two workers.
The four-round case released rounds one and three. Rewind revoked round
three and skipped unreleased round two. Both player and public views
restored round one's ranks, records and statuses with the current account
name and the original organizer-assigned name. Clock changes preserved
an open review. A rename invalidated it.

The isolated [read probe](rehearsals.md) passed at 16 and 2,048 with
`--metrics --review-standings` on SQLite Convex
`precompiled-2026-12-17-eff3605`. At 2,048, when round two was held,
the public and entrant queries read 4,101 and 4,104 documents respectively.
They took only names from the newer standings. After approving round two
the counts were 2,053 and 2,056. Rewinding round three restored round one
with the new name at 2,052 and 2,055 reads. Pairing history retained the
paired name. A separate test checked that neither standings path scanned
the roster. These are single-query measurements with synthetic players,
not a simultaneous subscriber load test. Both local instances were removed.

## F26 local keyboard and recovery integration, 2026-12-18

On `feat/pilot-standings-review`, `bdeac43821167a3cd4e49aaa1d178391c476006d`
combined pilot `96481e0c`, keyboard `70424882` and recovery `9b4fa2cc`.
With `VITEST_MAX_WORKERS=2`, 520 focused tests and all 2,418 tests in
`pnpm check` passed. A 1,025-player Swiss test checked both reader feeds
with retired seats still present, after recompletion and after scheduled
deletion. The prior approval kept its records and the current name until
a fresh release.

- The keyboard runner passed all eight combinations of public and player
  views, light and dark themes, and 17 and 2,048 rows in Chromium
  `151.0.7922.34`. Focus and expanded details survived a released cut.
  Removing ranks moved focus within the list, and an empty release showed
  the no-placement message. The runner supplied synthetic query results.
- On SQLite Convex `precompiled-2026-12-17-eff3605`, the 16-player name
  probe verified rename and rewind. At 17, reviewed Swiss play through
  the final release, all three reviewed recovery probes and an automatic
  standings control with late admission passed.
- At 2,048, the [recovery probes](rehearsals.md#swiss-recovery-under-roster-changes)
  used `--review-standings --serial-registration --metrics --paced --delay-cleanup`.
  With `--late`, staff saw the new entrant while both reader feeds kept the
  approved 2,047 rows. Rewind restored round one. Recompletion rejected
  the stale token and a fresh release showed all 2,048 players. The
  discarded draw had zero matches, 2,047 seats and one bye revision
  pending. After the 30-second delay those counts were zero. The new
  draw and released standings were unchanged.
- The first `--automatic` run rewound both rounds but could not check
  cleanup. The Convex CLI printed only a diagnostic for an empty match
  table. At `c89ffe3c5fb13969d1ed5df1aece5201f4ff6df6` only the CLI
  handling from `d28e9ffc` was applied to the pinned runner. It accepts
  that specific diagnostic with successful exit and empty output.
  The 520 focused tests and `pnpm check` passed again with two workers.
- On that revision, two of 1,024 concurrent concessions needed serial
  retry. The recovered run verified cleanup and exited nonzero for those
  conflicts. A repeat passed without retries for all 2,048 serial
  registrations and 1,024 concessions in eight-client waves.
  Rewinding both rounds revoked the standings and left the sampled match
  histories empty. The 3,072 discarded seats and 1,024 automatic result
  revisions drained to zero. Both feeds still returned no standings.

These checks used disposable loopback instances and synthetic identities.
Shared deployments, JWT verification, subscriber load, physical devices,
assistive technology and the subsequent voice-control changes remain
outside this verification.

## F26 consecutive Swiss rewinds, 2026-12-18

On `feat/pilot-standings-review`, `674d93e47b3bb9d8cc7c4aab6a795d6ce2640f92`
combined pilot `1d53ee91` and recovery `4ea82cec`. With
`VITEST_MAX_WORKERS=2`, 522 focused tests and all 2,434 workspace
tests in `pnpm check` passed.

- The 1,025-player field spec ran with automatic publication and with
  staff approval. In review mode, staff released three rounds. Rewinding
  held round four restored the round-two approval. Removing round three
  restored round one. The public and entrant tables matched the earlier
  approvals, and the profile projection used the same round and record.
  A rename reached round one while the removed round's rows and the
  reopened round's invalid snapshot still existed. A subsequent drop
  changed the live status but left the approval intact. Scheduled cleanup
  removed the retired row and preserved the earlier release.
- A temporary in-memory adapter ran the [four recovery probes](rehearsals.md#swiss-recovery-under-roster-changes)
  at 17 players in both modes. The first late-entry attempt used a stale
  fixture roster after rewind. Refreshing the adapter's roster after
  rewind let all eight cases pass.
- At 2,048, the in-memory `--automatic-third --review-standings` run
  scored two rounds, recorded 1,024 concessions in round three and
  approved each table. Both rewinds restored the expected ranks. A
  rename reached the approved first round without publishing the later
  drops. All 2,048 retired round-three rows were present before scheduled
  cleanup and none remained afterward. The entrant table stayed identical.

These checks used synthetic identities, Convex Test and controlled timers.
The adapter refreshed queries directly. No deployment, network subscription,
live transaction budget or wall-clock cleanup timing was tested.

## F26 review dialog and keyboard checks, 2026-12-18

At `fcf8fc2c` with pilot through #131, 522 focused tests and all 2,434
workspace tests passed with two workers. The standings keyboard runner
passed at 17 and 2,048 rows. A separate compatibility build with
`fe0f7b3a` passed the same eight cases with the new voice-command labels.
A jsdom reproduction then showed focus leaving the dialog for the
document body after Escape and after release removed the opener.

At `5c5800b2` with pilot through #132, 269 focused web tests passed,
including both focus regressions. All eight [standings keyboard cases](design/README.md#public-and-player-standings)
passed in Chromium 151.0.7922.34, including the transition from a focused
rank to an empty release. The local route fixtures passed 24 focus cases
in Chromium and WebKit 26.5. The 68 accessibility scans reported no
violations and retained 60 popup references and 64 contrast checks for
manual review. Those scans use synthetic routes. The staff confirmation
tests used jsdom. Physical keyboards, voice input and screen readers remain
manual checks.

At `7e8c33ac`, 597 focused tests and all 2,440 workspace tests in
`VITEST_MAX_WORKERS=2 pnpm check` passed. The eight public and player
keyboard cases, 24 focus cases and 68 accessibility scans passed again.
Those cases did not cover scrolling through the approval preview. A
separate Chromium reproduction with 17 ranked and 24 unranked records
showed that Tab from the final ranked player moved to Close while the
last unranked record was still out of view.

At `78645963`, 343 focused web, native and core tests and all 2,440
workspace tests passed. The nine Chromium keyboard cases included the
mixed approval preview. Tab reached the unranked heading, End exposed the
last record and Escape restored focus to the opener. The 24 focus cases
and 68 accessibility scans passed with the same manual checks. A separate
17-player in-memory bracket rehearsal failed at the preview assertion.
The runner expected nine active players despite 15 byes and one match
winner advancing.

At `eca5f7d8`, after the bye-count fix in `9242c11a`, the 17- and
128-player bracket rehearsals passed approval, rewind, recompletion and
draw regeneration. All 15 byes and the match winner advanced at 17.
These runs used synthetic Convex Test data and direct query refreshes
without a live subscription. The two-worker workspace check passed 2,440
tests. The 502 focused tests, nine keyboard cases, 24 focus cases and 68
accessibility scans passed with the same manual checks as `5c5800b2`.

## Automatic card refresh, 2026-12-12

The working tree based on `791217b6` was pushed to the personal Convex
development deployment `dev:perceptive-guanaco-394`. A manual invocation
of the scheduled action imported Scryfall release
`scryfall-1797113187281-1ba0d66681bae3e7`. A repeat invocation kept the
same version. The public catalog matched a local run of the importer.
All 36,692 names and aliases survived the paste parser with printing details.

Using that catalog, the shared checker accepted both versions of the
native test deck in all six Constructed formats. It rejected a 59-card
deck and a known ban in each format. Repeating the ban check with a
simulated week of feed delay returned unverified. An isolated backend
test exercised a truncated archive, preservation of the previous release
and recovery after a successful refresh.

Later the same day, the same development backend received a weekly
schedule for Thursdays at 12:00 UTC. The age threshold changed from
48 hours to nine days so a normal week no longer triggers manual review.
Failed refreshes still trigger review immediately. Both `pnpm cards:refresh`
and `pnpm cards:status` returned the active version above.

This exercise did not observe a scheduled interval, deploy a pilot client,
run Maestro or verify physical output.

## Card preview storage, 2026-12-12

The working tree based on `791217b6` initialized the compressed preview on
personal development `dev:perceptive-guanaco-394` with the same Scryfall
release as above. All 36,692 entries were sorted and the decoded SHA-256
matched the public metadata. An obsolete hash returned null.

| Cold preview               | Documents | Database bytes | Serialized result bytes |
| -------------------------- | --------- | -------------- | ----------------------- |
| Lookup buckets and release | 129       | 1,264,516      | 1,403,518               |
| Gzip preview               | 1         | 311,446        | 415,077                 |
| Separate metadata          | 1         | 357            | 293                     |

Database figures use transaction metrics from equivalent uncached reads.
Result sizes use UTF-8 Convex JSON, including base64 for the 311,298-byte
gzip. They exclude transport framing and compression. A warm client needs
only the metadata subscription.

A separate local import produced the same gameplay hash. The local Node
build compressed the same rows to 313,428 bytes, compared with 311,298
on Convex. The browser bundle decoded the same rows as all 128 lookup buckets.
Two concurrent readers and a simulated restart with an IndexedDB test
implementation made one download. All six formats passed checks for a
legal list, a known ban and the nine-day fallback. Web, iOS and Android
bundles built locally. Native cache restart and partial writes were
tested with a mocked Expo filesystem. No device or browser session was
used for this verification.

## Chromium restart and Standard follow-up, 2026-12-18 UTC

The [catalog browser suite](../apps/web/e2e/README.md#card-catalog-and-browser-restart)
passed both cases in 25.5 seconds at 04:25 UTC. The tested tree matches
`cd81e170e75c29e871add1a38d1283a6242633b4` (web app at `243d0f72` plus
the tests and guide). Vite served `http://localhost:3128` on macOS 27.2.1.
Playwright 1.62.1 used headless Chromium 151.0.7922.34, tracing off,
and separate Clerk development sessions for the event. The pilot was
`dev:perceptive-guanaco-394` (`https://perceptive-guanaco-394.convex.cloud`).
The deployed backend SHA was unavailable. No deployment changed.

**Manual refresh.** After `pnpm cards:status` returned no catalog, the
coordinating agent ran `pnpm cards:refresh` once around 04:17 UTC. The
cause of the missing catalog was not established. This was separate from
[Thursday's scheduled run](#scheduled-scryfall-refresh-2026-12-17).
Read-only status checks confirmed `scryfall-1797545178881-55d96dfe35ba5cb6`
from the [22:06 UTC export](https://data.scryfall.io/default-cards/default-cards-20261217220618.jsonl.gz)
on December 17, with no delayed flag. The gameplay SHA-256
`f9047915e6de3744ea195add62d8f3e9651468391d507407c84bef09dbb2049a`
and all six counts matched Thursday's earlier export. Standard had 5,459,
Modern 23,003, Pioneer 15,371, Legacy 32,427, Vintage 32,445 and Premodern 5,375.

**Browser restart passed.** The signed-out checker began with an empty
temporary profile. Outgoing Convex sync frames showed one
`cardCatalog:preview` request. IndexedDB held 311,348 gzip bytes whose
decoded SHA-256 matched the requested hash. After Chromium exited, a
new process opened the same profile. The record was present before the
checker opened. Both processes subscribed to `cardCatalog:latest`, rated
60 Islands legal and flagged Black Lotus as outside Standard. The second
process made zero preview requests. The profile was removed after the run.

**Standard enforcement passed.** A new free, unlisted test event
`6H9HZ5` used one synthetic player. The editor flagged an invented name
as unverifiable. The player did not submit that draft. With 59 Islands
and one Black Lotus, the editor showed Illegal and Convex refused the
save. The browser console reported `DECKLIST_REFUSED` with rule
`ineligible`. The draft remained editable. Replacing it with 60 Islands
saved revision 1. The organizer added one Forest to the sideboard
and supplied a correction reason.
Staff could still inspect the original 60 Islands with no Forest. The
player saw the corrected sideboard without reloading. The audit query
returned exactly two `decklist_submitted` entries, player 60/0 and
organizer 60/1. Both recorded legal Standard verdicts with enforcement
on and the manual release above. Single-card autocomplete was blocked
during the correction.

During test development one background profile update hit the shared
`upsertMe` rate limit. The final run used in-app manager links to reduce
sign-in writes and passed without rate-limit errors. No limits were reset.
Three earlier unlisted fixtures remain. Registration is open on `N8XTXX`
and `ZFWATC`, and `MQYA1E` is unpublished.

At 04:29 UTC both cases passed again in 24.1 seconds on `873cdaf0`
after integrating `8483afda` and tightening the catalog and connection
checks. Event `E6K6A0` reproduced both saved verdicts and the refusal.
The cold and restarted processes again made one and zero preview queries
respectively. Neither run covered the later venue changes in #97.

This check followed up on the [December 17 rehearsal](#organizer-adjudication-and-standard-rehearsal-2026-12-17)
with 17 players. The catalog was unavailable during that event (`34M3S9`).
Its two submissions and staff correction remain **unverified** at save.
A read-only check at 04:30 UTC still found the completed event and its
test workspace, created at 03:13 UTC before the manual refresh. This
does not establish when or why the catalog disappeared. Check catalog
status again before the release rehearsal.

This run did not repeat the tournament or change earlier events. Native cache
persistence, physical iOS and Android checks, camera scanning, printer
output and paper posting remain unverified by this run.

### Local native preview restart, 2026-12-18 UTC

Both development clients reused the catalog after process termination at
05:43–05:44 UTC. The [standalone Metro test](../apps/native/README.md#local-preview-restart)
ran the code at `90a256373cb2fe6c19d6c5885ad5961d95aea3e7` (app at
`140d5066`, before #103) on loopback port 8097 with Expo 56.0.23 and
`expo-file-system` 56.0.11 JS. An earlier iOS attempt decoded the fixture
but failed to persist it when Metro could not resolve the lazy filesystem
import. The recorded runs used eager bundling and a fresh private cache
directory for run `92BB80EB-D722-4FA3-9919-5AA75E07FFCD`.

| Device                                             | Cold PID | File before | Pulls | Relaunched PID | File before | Pulls |
| -------------------------------------------------- | -------- | ----------- | ----- | -------------- | ----------- | ----- |
| iPhone 17 Pro simulator, iOS 26.5                  | 78581    | Absent      | 1     | 80117          | Present     | 0     |
| PaperPairings_API_36 emulator, Android 16 (API 36) | 3676     | Absent      | 1     | 4095           | Present     | 0     |

Each launch used the unchanged `nativePreview` adapter, real Expo file
operations and shared core. All four returned the single expected row
from `[["Restart Fixture","LLLLLL",0]]` (uncompressed SHA-256
`79e6e00b6c3cf8f513eaa7c89f422fd47ba169e7db3057f6192134e0de0bc9ac`)
and read back all 48 matching gzip bytes. Pulls count calls to the local
fixture callback. It could supply bytes only on a cold start. The device
runner used `open --relaunch` with the same development client URL.

Both installed clients identified as `com.paperpairings.app` 0.1.0 (1).
Their source revisions were unknown. Installed file SHA-256 values were
`3c7bf787ed230e17131202ed54618a2a8854300ba32f7bfaa7387b6bb80218f5`
for iOS `PaperPairings.debug.dylib` and
`3375baa996f963b3411b77fa745d531bef1d8a94e4051231ca4238bc4b40ebd6`
for Android `base.apk`. Separate local production exports contained the
adapter filename and none of the harness markers (`PREVIEW_RUN`,
`preview-restart-`, `Restart Fixture`).

This verifies local adapter reuse with a redirected cache root. It did
not exercise login, the deck screen, live catalog queries, a deployed
build, physical devices or cache eviction. No hosted data changed.

## Vite 8.4.4 local maintenance checks, 2026-12-19

**Passed locally.** Tested `4af65a0d93d72569734139d10fda7f00db4b3736`
on macOS 27.2.1 (arm64), Node 24.24.0 and pnpm 11.9.0. The
[Vite advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7)
covers the old 8.0.16 and identifies Rolldown as the source of the Vite 8
fix. The catalog now starts at [8.4.4](https://github.com/vitejs/vite/releases/tag/v8.4.4).
Both lockfile peer variants use [Rolldown 1.5.1](https://github.com/rolldown/rolldown/releases/tag/v1.5.1)
within Vite's `~1.5.0` range. The
[later notice](https://github.com/advisories/GHSA-qppr-rxr4-jjq2)
applies only to 8.4.0-beta.1.

- A clean `pnpm install --frozen-lockfile` passed. Compared with `580ad0ca`,
  all 23 added package versions matched registry integrity metadata and
  none carried deprecation notices. GitHub's reviewed npm advisories showed
  no active matches for those versions or Vite's five direct dependencies.
  All 1,754 snapshot keys shared with the base retained identical values.
  The wider dependency audit remains open.
- `pnpm -r list vite rolldown --depth Infinity` and local module resolution
  found only 8.4.4 and 1.5.1. Web, backend, shared and tournament-core
  declare Vite directly. Native uses it through Vitest and the pilot uses
  the hoisted copy. All nine Vite peer ranges accepted 8.4.4, including
  the React and Tailwind plugins, TanStack Start and Vitest. The
  `pnpm peers check` report matched `580ad0ca`, including the existing
  Expo, ESLint and `utf-8-validate` warnings.
- The [combined pilot](rehearsals.md#combined-local-rehearsal) passed with
  `FIELD_PORT=49641`, Playwright 1.62.1, Chromium 151.0.7922.34 and Convex
  `precompiled-2026-12-17-eff3605` on loopback ports 49641 and 49642.
  Synthetic event `ZFZV6B` covered live updates, reconnect, corrections,
  standings and PDFs. Replay recovered all 47 matches in `26H52H`.
  Both disposable backends reported cleanup.
- `pnpm check:performance` passed the web build, seven offline SSR
  routes and both offline Expo exports. Vite warned about a client chunk
  over 500 kB. Entry JS was 345,496/375,000 gzip bytes and entry CSS was
  30,721/32,000. All client JS and CSS totaled 789,312/830,000 gzip bytes
  across 113/165 files. Hermes bytecode was 9,750,110/10,000,000 bytes on
  iOS and 9,937,532/10,200,000 on Android. Budgets were unchanged.
- `VITEST_MAX_WORKERS=2 pnpm check` passed 2,870 workspace tests
  (175 shared, 1,293 backend, 529 core, 237 native and 636 web) and six
  budget tests. Vite warned that its planned native config loader would
  reject ES module syntax in the native app's CommonJS Vitest config.

These local checks used no exposed dev server, exploit tests, hosted
authentication or source map uploads. They do not verify a deployment,
native compilation or physical devices.

## Expo platform checks, 2026-12-18

Local checks on macOS 27.2.1 at `2913b887` used Expo 56.0.23 and CLI
56.1.26 with dummy public settings, dotenv loading off and Sentry uploads
disabled. Compared with `140d5066`, `expo config --type public --json`
removed web from the platform list and dropped the web output and favicon
settings. All other public values matched.

The native platform test passed. An explicit `expo export --platform web`
exited 1 at the platform check, before Metro or static rendering, and left
the temporary output directory empty. The native build script exported
exactly two Hermes bundles, iOS (9,672,246 bytes) and Android (9,858,972
bytes), confirmed against `metadata.json`. This exercise covered local
exports only. No native compilation, device run or deployment took place.

## Native player rehearsal, 2026-12-12

Maestro 2.12.1 ran on an iPhone 17 Pro simulator with iOS 26.5, Clerk
development accounts and Convex `dev:perceptive-guanaco-394`. The backend
and Metro bundle came from `fa963f30` (same tree as `d009e545` on main).
The runner and deck flow included local test changes. The installed Expo
development client (`com.paperpairings.app`) was reused. Its binary revision
was not verified.

The first run passed approval and withdrawal (`02-approval`) and cancelling
then confirming a drop without revealing a held opponent (`23-held-drop`).
In `22-deck`, the iOS number pad dismissal left 608 copies instead of 60
and the sideboard input never appeared. The flow now dismisses the keyboard
through the Deck tab and checks the maindeck total before continuing.

All three flows passed together in 1m 59s on rerun `e03c761f`.
`22-deck` preserved the draft across a visit to Standings,
submitted 60 Forests with one Island in the sideboard, then removed the
Island and resubmitted. The two `decklist_submitted` audit events recorded
revisions 1 and 2 as legal with Standard enforcement enabled against
`scryfall-1797113187281-1ba0d66681bae3e7`. The runner checks both verdicts
because a list saved for staff review also reaches the saved screen.

Android, physical devices, the remaining manual and accessibility checks
and physical printing remain open in [§8](../TODO.md#8-event-day-outputs-and-client-parity).

## F27 opponent decklists, isolated branch checks, 2026-12-17

On `feat/pilot-opponent-list` at `17cb6708`, `pnpm check` passed with
2,172 tests. Separate targeted runs passed 68 backend, 6 web and 38
native tests. An isolated Convex process on `127.0.0.1:45972` accepted
the schema and functions with a placeholder issuer.

- In-memory Convex tests checked both audiences in private events, invite
  revocation, held and released pairings, byes, missing lists, paper
  exceptions, unauthorized direct reads, corrections, stale forms and
  replacement matches after rewind. Losing confirmation or active status,
  recording a result, disqualification and cancellation closed match
  access. Directory checks retained their separate publication rules.
- Web and native component tests used simulated subscriptions and DOM
  rendering. They checked corrections, refusal, disconnect and replacement.
  The native score survived opening and closing the reader and cleared
  when the match changed.

No shared deployment, external delivery, live sign-in, browser or device
session was used. [Device checks](pilot-device-checks.md#player-workflow)
and integration with F25 Companion support remain open.

## F27 with declared Companions, isolated branch checks, 2026-12-18

After integrating #103 on `feat/pilot-opponent-list`,
`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,196 tests at `3d4172b7`.
Targeted runs at `db84ce5c` passed 91 backend, 27 web and 40 native cases.
Web and native component tests used simulated subscriptions and DOM
rendering. Both readers marked one copy in the sideboard count and removed the marker
when staff cleared the declaration. In-memory tests also checked that
ending a catalog delay changed live review without changing publication
of the accepted, recognized revision.

An isolated Convex backend on `127.0.0.1:45972` ran the functions from
`3d4172b7` with a fixed catalog, synthetic identities and a placeholder
issuer. In a private, free Modern event, the registered directory showed
the saved catalog spelling during a hold. Match withheld the opponent.
After release, a live subscription showed the declared copy and updated
when staff cleared it. Only the staff inspection returned the original
paste and correction reason. Anonymous, organizer and wrong-seat reads
of the match link returned no list.

An illegal declaration withdrew the list. An unresolved name kept it
hidden. Restoring eligibility required a fresh link, as did replacing
the round after rewind. Reporting the replacement result ended match
access and left the directory available. No shared deployment, external
delivery, real sign-in, browser or physical device was exercised.
[Device checks](pilot-device-checks.md#player-workflow) remain open.

## F25, F27 and F28 in local Chromium, 2026-12-19

The [player decklist rehearsal](pilot-player-decks.md) passed again at
`6da96cd7059cda6c6dcc9164becedb82d94eb819` with Chromium 151.0.7922.34
and disposable loopback Convex. Synthetic players verified private reuse,
live corrections, revoked access and score retention on the same pairing.
`VITEST_MAX_WORKERS=2 pnpm check` and `pnpm perf:web` passed there.
Hosted authentication and physical device checks remain open.

## Cross-client pilot rehearsal, 2026-12-12

The pilot target is `dev:perceptive-guanaco-394`. The backend and clients
used `fa963f30` with Clerk development accounts and the local test changes
above. Test events were separate from the earlier 17-player rehearsal.
The web app ran in Chromium at `http://localhost:3108`. Port 3000 was in
use by a different project, so an isolated copy of the Playwright suite
used port 3108. All eight checks passed, including corrections, a mid-round
concession and the signed-out publication boundary.

### iOS and web

The full Maestro 2.12.1 suite passed 23/23 in 12m 23s on the iPhone 17 Pro
simulator (iOS 26.5, run `5d0bf93a`). The runner verified both Standard
verdicts. The paid cases exercised the unset web-origin branch. No checkout
or camera scan took place.

The same player used the web controller and the Expo development client on
an iPad Pro 13-inch simulator running iOS 26.5 in phone compatibility mode.
Organizer actions used the development backend. The following checks used
fresh unlisted events.

- Approval unlocked the web controller. Both clients showed the same
  meeting seat, opponent and five-minute extension. A partial 1–0 score
  survived switching tabs. Rewinding and re-pairing reset it.
- iOS confirmed a no-game draw. Web showed 0–0–3 and the organizer
  corrected it to 2–1. The held final kept history and standings at round
  one. Both clients then showed the released opponent, the 2–0 final and
  the same four ranks, including the champion on six points.
- Replacing a held pairing invalidated the open drop confirmation and the
  server rejected the old token. Double-tapping a fresh confirmation
  produced one drop and one concession. A between-round drop preserved a
  2–0 bye. A drop after reporting preserved the played win. An unreported
  mid-match drop became a 0–2 concession.
- Web refused an ineligible card and retained both boards. Disabling
  enforcement allowed the save for review. After enforcement resumed, a
  staff correction required review of the newer revision on iOS. A changed
  deadline froze the draft and the server refused a late save. After
  reopening, Chromium went offline just after submission and reconnected.
  The third revision showed 60 Islands and two sideboard Forests on both
  clients. This exercised browser connectivity, not a phone radio outage.
- With accessibility-medium text, the running iPad app initially clipped
  text. Relaunching reflowed the tabs into two rows and exposed the final
  match action by scrolling. Spoken feedback and physical-device behavior
  still need the [device checklist](pilot-device-checks.md).
- The iPhone accessibility tree identified the maindeck name and quantity
  by row. Dragging dismissed the keyboard. Switching accounts with an
  unsaved Forest showed the new account's registration screen. Returning
  to the original account opened a clean editor with no submitted list.
  The one-card draft exposed a singular/plural error in the minimum-size
  warning, corrected locally after the device runs.

The rehearsal exposed a drop warning that survived tournament completion.
The local fix ties the warning to the current drop token. Its regression
test failed before the fix and passed afterwards. The approval, deck and
held-drop flows passed again on the iPhone simulator after the change
(`05c54f7e`, 1m 56s). Local `pnpm check` passed all 1,719 tests.

### Android emulator

The Pixel 8 emulator uses Android 16, API 36, ARM64. The local debug
build of `com.paperpairings.app` was 0.1.0 (1), APK SHA-256 prefix
`4574eff87d3240f9`. The app opened the pending registration and changed to
the four player tabs after approval. The Device panel failed to capture
the Android screen on retry. The follow-up used the pinned agent-device CLI.

### Catalog fallback

All 35 tests in the isolated catalog, decklist legality and drop suites
passed. Missing and delayed feeds accepted uncertain lists for staff review.
Recovery rechecked the list without replacing the verdict at acceptance.
The pilot catalog was left intact. Verification of the actual Thursday
cron remains separate.

## F28 private decklist reuse, 2026-12-17

On `feat/pilot-deck-reuse` at `4428ec6b`, `pnpm check` passed all 2,164
tests. The targeted suites passed separately with 22 backend, 17 web and
38 native tests. The functions loaded on an isolated anonymous Convex
backend (`precompiled-2026-12-17-eff3605`) with a dummy issuer.

- In-memory Convex tests denied cross-account reads and saves. A private,
  completed Modern event supplied the current corrected list without the
  original paste or staff reason. Standard enforcement refused the copy,
  manual review accepted it and a subsequent edit passed enforcement.
  The cutoff blocked another save. The source stayed unchanged.
- DOM-backed editor tests covered explicit copying and submission, protection
  of unsaved work, refusal, edits and account changes. No authenticated
  browser, device, shared deployment or external delivery was exercised.

F25 was separate. A merge check against `5cbc4ced` found one conflict in
`beginDeckEntry`. The [December 18 integration checks](#f28-with-companion-and-opponent-access-2026-12-18)
supersede that finding.

## F28 with Companion and opponent access, 2026-12-18

At `95e57406` on `feat/pilot-deck-reuse`, including pilot readiness
through `55fb219a` (#110), `VITEST_MAX_WORKERS=2 pnpm check` passed
2,266 tests. Focused runs passed 68 backend, 41 core, 38 web and 42 native
tests. An isolated local Convex backend (`precompiled-2026-12-17-eff3605`)
loaded the functions with a dummy issuer.

- In-memory Convex tests followed a corrected private declaration through
  a paper exception, a new catalog, a Standard refusal and Modern staff
  review. The copied declaration counted once within the sideboard. In a
  released match, both the opponent and directory readers followed the
  destination correction. An ineligible revision revoked both links.
  The private source, original paste and correction reason stayed unchanged.
- DOM tests exercised explicit replacement and submission, refused edits,
  account changes and loss of access. Removing an earlier native row kept
  the declaration on the right card. Removing that card cleared it.
- The first scratch comparison used pre-integration F27 at `6e284be6`
  with a local adjustment for the Companion label. All six combined web
  reader tests then passed with the unmodified reader at `58c1cbc0` and
  again after #110 merged. The integrated reader and test file matched
  the second scratch run byte for byte.

At `b3627b19`, the same full check passed 2,268 tests and the focused
suites passed 191. The additional web and native cases checked labels
for simultaneous events and what stays on file until resubmission.

These checks used synthetic data and simulated client subscriptions.
No authenticated browser, native device, shared deployment or external
delivery was exercised.

## Android and web, 2026-12-13

The [Pixel 8 emulator](#android-emulator) ran the debug client with Metro on
port 8082. The same test account used Chromium on port 3108. Both clients
used `dev:perceptive-guanaco-394`. These checks used unlisted Standard
events and separate organizer and player sessions.

- Android kept both boards across tab changes. The first save contained
  60 Forests and one sideboard Island. The second removed the Island.
  Both stored verdicts were legal with enforcement on. Airplane mode was
  switched on just after resubmission. The saved boards matched on
  reconnect. This did not establish whether a write was still in flight.
- Enforcement blocked Black Lotus and preserved the draft. Disabling
  enforcement allowed a save for staff review. Restoring enforcement
  blocked the next attempt. A staff correction to 60 Islands and one
  sideboard Forest required review. Closing the deadline disabled editing.
  Switching accounts showed the registration form. Switching back showed
  the corrected list without the unsaved draft.
- Both clients showed table 1 with Guest 1 for the meeting. Replacing the
  held pairing closed the drop dialog without exposing the new opponent.
  Publication showed Guest 3 and 55 minutes including the extension.
  A 1–0 entry survived tab changes and cleared on rewind and re-pairing.
  Android cancelled then confirmed a no-game draw. Both clients showed
  0–0–3, then the organizer's correction to 2–1.
- While the final was held, history and standings stopped at round one.
  Both clients showed Guest 2 after release, a 2–0 final and the same four
  ranks with the champion on six points. No stale drop message remained.
- In separate events, cancelling then double-tapping a fresh held drop
  produced one `player_dropped` and one `match_conceded` audit entry.
  Between rounds the bye stayed 2–0. A reported 2–0 win also stood.
  Dropping during an unreported match gave a 0–2 concession.
- At accessibility-medium the tabs wrapped to two rows. The match action,
  last standings row and drop controls were reachable. The accessibility
  tree exposed board and row descriptions on deck inputs. TalkBack,
  soft keyboard behavior and physical safe areas remain on the
  [hardware checklist](pilot-device-checks.md).

### Android font changes and Maestro

Changing text size during play recreated the Android activity. Increasing
it returned the player to Home. Restoring it later triggered a duplicate
Clerk provider error. The Expo config now lets React Native handle
`fontScale` changes in place. After rebuilding (debug APK SHA-256 prefix
`76c633e9c8655ba8`), changing from large to accessibility-medium and back
kept the Deck tab and unsaved Forest. During the live increase the
Standings label wrapped inside its tab. The emulator is back at large.

The debug client exited with a native SIGSEGV on the first launch after
installation and again when relaunching after camera denial (`19b95a99`).
Reopening the development link worked. Both traces showed
`MountingCoordinator::pullTransaction(bool) const+524` on `mqt_v_js`.
The matching arm64 React Native library (build ID prefix `156a9f47`)
mapped the call to `MountingCoordinator.cpp:103`, where Fabric asks a
delegate whether to override the transaction. The cause and impact on a
release build were unknown at the time.

Maestro and the agent-device snapshot helper both need Android's UI
automation service. Release the helper before starting Maestro. The
launcher must also be ready before it receives the Metro link. The
shared flows now wait for the server list or app, handle the platform's
camera denial prompt and return from a typed code using native navigation.
The iPhone simulator rerun of `20-scan-permission`, `21-scan-typed` and
`22-deck` passed 3/3 in 2m 21s (`42f2565e`), including the audit check.

On Android, Maestro 2.12.1 passed 22 of 23 flows in run `8f7be685`.
Both Standard verdicts in the audit log were legal with enforcement on.
The paid flows used the unset web-origin branch. The only failure was
the selector for the second Android camera refusal. Android 16 uses a
separate button ID for permanent denial. In `fb42f8d7` the emulator
remembered the previous refusal and used that ID on the first prompt.
The deck passed again. Both runs' audit records were checked directly
because the runner skips its audit check if any flow fails.

The permission flow accepted either denial prompt and verified the blocked
state before and after relaunch in `a3dc7af5`. Repeating it in `da1d45a4`
exposed a second problem. Expo's stored permission history skipped the
first prompt after a permanent denial. The flow now clears local app data
on the dedicated Android emulator before sign-in. In `19b95a99` both
prompts appeared and the blocked state was correct before the crash.

The final Android rerun (`88bee2cc`) passed `20-scan-permission` and
`22-deck` together in 1m 53s. The scanner kept Settings and typed entry
available after relaunch. The runner confirmed two legal Standard
revisions with enforcement on. All 23 Android flows passed across runs.
Local `pnpm check` passed all 1,719 tests. The intermittent startup crash
was open at the end of this run. Its [cause and fix](#android-startup-crash-root-cause-and-cold-starts-on-expo-58-2026-12-27)
are recorded separately.

## Android fresh installs and scanner relaunches, 2026-12-18

The earlier `mqt_v_js` SIGSEGV did not recur in three fresh installs and
six cold relaunches after denial. This run did not find the cause, which is
[recorded separately](#android-startup-crash-root-cause-and-cold-starts-on-expo-58-2026-12-27). Metro
served a copy of the app source through a fixture entry point with
Clerk stubbed as signed out and Convex pointed at an unused local port.
The scanner opened by deep link. This left the normal app entry point,
sign-in, live data updates and authenticated Maestro path untested.
The run did not cover camera capture, release builds or physical devices.

The temporary APK and logs were discarded. The
[§8 roadmap](../TODO.md#8-event-day-outputs-and-client-parity) still
calls for checking startup with a release build on a physical device
and rebuilding the existing Android development clients for `expo-blur`.

| Install | First launch PID | First relaunch PID | Second relaunch PID |
| ------- | ---------------- | ------------------ | ------------------- |
| 1       | 2654             | 3513               | 3966                |
| 2       | 4313             | 4916               | 5224                |
| 3       | 5586             | 6177               | 6462                |

On every launch, `pidof com.paperpairings.app` returned the same PID at
the development launcher and after home and the scanner rendered. The
first refusal left Allow camera available. Accessibility snapshots showed
“Camera access is off”, “Open Settings” and “Type a code instead” after
the second refusal and on re-entering the scanner after each restart.
`adb -s emulator-5636 logcat -b crash -d` was empty at the end.

### Build identity

Local debug build at `bd352735042112e6b0971167ad837715e0a376ca`,
`com.paperpairings.app` 0.1.0 (1). In `apps/native`, Expo 56.0.23
prebuild (`--platform android --no-install`) generated a fresh
`android` project from the repository config. Gradle 9.3.1
(`:app:assembleDebug --offline --max-workers=2 --no-daemon --build-cache`
with `-PreactNativeArchitectures=arm64-v8a -PreactNativeDevServerPort=18936`)
succeeded with JDK 17. Expo's bundled template identified itself as
57.0.9 and suggested newer dependencies. The build kept the locked Expo
and React Native 0.85.3 versions with `expo-dev-client` 56.0.27.

- All three installs used the same APK with SHA-256
  `529e5960b5bb43987013c4ef6334ab8d1ce564c20f92d2588defb60c52933ce4`.
  I checked the installed `base.apk` hash on the first install only. It matched.
  Gradle linked `expo-blur` 56.0.4 and the APK contained `ExpoBlurTargetView`.
  The merged MainActivity manifest included `fontScale`. In the APK,
  `aapt2 dump xmltree` showed `configChanges=0xc0000fb0`, including
  `fontScale` (`0x40000000`) and `assetsPaths` (`0x80000000`).
  This run did not test live text resizing.
- Packaged arm64 `libreactnative.so` build ID
  `156a9f475237d6c326fbf9b0893d3bf9646f8e00` matches the prefix in the
  [earlier crash record](#android-font-changes-and-maestro).

### Isolated setup and procedure

1. Create a disposable Pixel 8 AVD with
   `system-images;android-36;default;arm64-v8a` revision 2. This run used
   emulator 37.3.10, Android 16 build `BE2A.250530.026.D1`, two cores,
   3 GiB RAM and host graphics. ADB initially reported `emulator-5636`
   offline. Boot took 69 s. Confirm the AVD name and `sys.boot_completed=1`
   before installing. Scope installs and port forwarding to the new serial.
2. In a temporary project under `apps/native/e2e/`, copy the native
   `src`, assets, TypeScript and Metro configs. Use Expo Router with
   `main` set to a local `index.js` importing `expo-router/entry`.
   Resolve `@clerk/expo` and its subpaths to a local stub with a
   pass-through provider, loaded signed-out hooks, no user or token
   and empty auth views. Use dummy public settings and point Convex at
   unused `http://127.0.0.1:18937`. Disable dotenv, telemetry and Sentry
   uploads. Leave the Sentry DSN unset.
3. Start Metro with `EXPO_OFFLINE=1 EXPO_NO_METRO_LAZY=1`, IPv4 first,
   `--localhost --dev-client --scheme exp+paper-pairings-native --port 18936`
   and reverse TCP 18936 on that emulator. Wait for Development Servers
   before opening
   `exp+paper-pairings-native://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A18936`.
   Dismiss the first-run menu and verify the signed-out home and tabs.
4. Open `paperpairings://scan`. On each fresh install, tap Allow camera,
   deny the Android prompt and repeat once. From the blocked scanner, relaunch
   the package with agent-device `open --relaunch` twice per install,
   repeating the launcher, home and scanner checks each time. Uninstall
   before each reinstall to clear Expo permission history. Remove the
   reverse mapping, Metro server, temporary project and AVD afterward.

Before the first app launch, a Metro bundle request returned HTTP 404
with the hoisted router entry as `main`. The local `index.js` entry
returned HTTP 200. This was a fixture setup error.

## Swiss rematch avoidance, 2026-12-17

Local A2 verification on `test/pilot-swiss-verification` used the pairing
and progression code at `c380ff41` (including #89), with tests and benchmark
in `f827851a`. No shared deployment or pilot build was tested. The host was
an Apple M4 Pro running macOS 27.2.1, Node 26.13.1, pnpm 11.9.0 and Vitest
4.1.8.

### Regression and minimum repeats

From the repository root, the focused command passed 123 tests across six
suites. Run the benchmark separately on an idle host.

```sh
pnpm --filter @paper-pairings/backend test convex/pairing.convex.spec.ts swissRematches swiss.convex.spec.ts generative.convex.spec.ts manualPairing.convex.spec.ts tournaments.convex.spec.ts
pnpm --filter @paper-pairings/backend exec vitest bench --run convex/pairing.bench.ts
```

- The [independent oracle](../packages/backend/convex/pairing.convex.spec.ts)
  tries every partner recursively until it proves a minimum. Of all 32,768
  six-player histories, 24,823 admitted zero repeats, 7,753 required one,
  191 required two and one required three. The matcher agreed on every graph.
  For 1,000 seeded histories of 8–11 players, the oracle removed the
  prescribed bye first. Both shuffled and power pairings attained the
  minimum (zero through five), covered the field exactly once and gave
  identical ordered tables on reversed input.
- The [mutation tests](../packages/backend/convex/swissRematches.convex.spec.ts)
  used transaction limits in `convex-test`. In phase one, held edits arranged
  seven or nine rounds of wins against future drops and round-robin draws
  among the trailing players. After the drops, the reviewed board command
  generated round 8 for 16 players and round 10 for 20. Every table crossed
  groups. Both rounds stayed held until explicit publication. With
  three and seven players, rewinding across the phase boundary and
  regenerating round three preserved the bye, seats and table numbers.
  Three players exhausted all byes and opponent pairs before the forced
  repeat in round four.
- As a negative control, in a disposable copy replace only
  `packages/backend/convex/model/pairing.ts` with its version at `80f162cb`
  and run the focused command with `-t 'floats the entire|phase two opens'`.
  All four tests failed with that matcher. The pure fixtures reproduced
  one and three unnecessary repeats respectively.

### Local timing and limits

The [benchmark](../packages/backend/convex/pairing.bench.ts) checks the
partition and expected repeat count before timing `buildSwissPairings`,
including ordering and repairs. These are synthetic round-128 inputs.
They exclude history reads, fixture construction and persistence.

| Players and history                                | Minimum repeats | Samples | Mean (ms) | p99 (ms) |
| -------------------------------------------------- | --------------: | ------: | --------: | -------: |
| 2,048 with the last 128 already mutually paired    |               0 |   1,764 |     0.283 |    0.353 |
| 254 with fresh edges only within two groups of 127 |               1 |   1,037 |     0.482 |    0.599 |
| 128 with all opponents exhausted                   |              64 |     139 |     3.617 |    3.886 |

A separate run used a disposable loopback Convex backend
`precompiled-2026-12-17-eff3605` with SQLite and a synthetic organizer.
The times below are single client wall-clock measurements in milliseconds
for `tournaments/rounds:advance`, including local HTTP, database work and
any retries. They do not measure server CPU or establish a deployment limit.

| Players | Generate round 2 | Generate round 3 | Unique pairs through round 3 | Distinct byes |
| ------: | ---------------: | ---------------: | ---------------------------: | ------------: |
|      17 |             11.0 |             10.3 |                           24 |             3 |
|     128 |             25.8 |             25.5 |                          192 |             0 |
|     512 |            299.5 |            421.3 |                          768 |             0 |
|   2,048 |            281.2 |            304.2 |                        3,072 |             0 |

To repeat on an isolated local backend with delivery disabled, use
`organizations:createOrganizerOrganization`, then
`tournaments/testing:createTestTournament` with that organization,
`dummyPlayerCount` as above, `autoStart: true`, `roundsToGenerate: 3`
and `seed: 99`. For rounds one and two, generate test results, call
`rounds.completeRound`, read `rounds.getPairingsBoard` and pass its
`advanceTarget` as `expectedTarget` to `rounds.advance`. For all three
rounds, check `rounds.listRoundPairings` for complete player coverage,
duplicate unordered registration pairs and repeated byes. Round three
was generated only.

At 2,048, `testing.generateTestRoundResults` hit the 4,096-read limit before
pairing. An immediate scoring attempt on a fresh event also hit the local
4 MiB/s write limit. The successful run used individual
`rounds.recordMatchResult` calls (first listed player wins 2–0), waiting
3.5 s after generation before scoring and 2 s after completion before
reading the board. The bulk simulator remains limited at that size.
The 512-player run logged write retries. These runs do not certify
throughput under load or the full 128-round lifecycle.

**Pilot follow-up.** Repeat the [held Swiss review](rehearsals.md#swiss-pairing-review)
on the identified release candidate. Record the scorekeeper's checks and
publication outcomes for the 17-player rehearsal, including changed or
regenerated tables. Local verification alone cannot retire that review.

## F8 local verification, 2026-12-13

The late-entry branch `feat/m2-late-entry` started at `3c57828b`. The
local verification used the `apps` tree `bdb9340d` and `packages` tree
`7ac36c4c`. The optional registration field needs no database reset.
Local `pnpm check` passed all 1,740 tests.

- In-memory Convex tests covered admission with held and published pairings
  and between rounds. The printed tables and slip data stayed unchanged.
  Full-history rankings agreed with the stored Swiss standings after entry,
  completion, rewind and replacement. In best-of-one, three and five, a
  missed round and a sweep gave three points and 50% own GWP. The opponent
  received 100% for both percentages.
- An isolated T3 Code browser fixture used the Registrations dialog with
  simulated responses. At 1280 × 800 in light mode, the email preview
  showed both losses and Escape cancelled with focus back on the trigger.
  At 375 × 667 in dark mode, a name-only preview changed from held to
  published, cleared the reason and required a second confirmation.
  The dialog returned to the fixture after that confirmation.
- The browser exercise covered the form only. The authenticated roster,
  end-to-end printing, live subscriptions and native devices still need
  rehearsal on an integrated build. No deployment or shared data changed.

## Recording the next verification

For each deployment exercise, append a dated record with:

- Environment and URL or native build identifier, deployed SHA, and provider
  mode. For native, include OS/device and build profile.
- Scenario and expected outcome, including the refusal/retry cases that matter.
- Observed outcome and evidence, such as a CI run, Sentry issue, or sandbox
  event reference. Never record secrets, invite grants, or player details.
- Remaining failures, missing coverage, and the roadmap task they keep open.

For payments, verify both signed endpoints and the current refund recovery
paths. For monitoring, verify browser, SSR, native, and Convex separately,
including source locations. For Vercel, verify the deployed app's auth and
data flows in addition to build/start success. Configuration instructions
live in [environment](environment.md); having those instructions is not a
record that they were followed.

## F17 local venue checks, 2026-12-17

On `feat/pilot-venues` at `2c7ac8f6`, `pnpm check` passed with 2,122
tests. The six targeted web suites (48 tests) and all 92 native tests
also passed with `TZ=Asia/Tokyo`. These use DOM-backed components.
Coverage includes a New York spring transition, both fall-back deadline
instants, convention refunds, venue selection and city filters across pages.

An isolated anonymous Convex process on `http://127.0.0.1:3210` accepted
the schema and functions. Using a synthetic organizer and a placeholder
issuer, the local CLI saved a venue on an independent tournament, reused
it for a convention and created a child with that default. After publishing
both tournaments, an anonymous city, format and date query returned both
with the correct zone and normalized address. Neither exposed the directory
ID or the unpublished parent. Convex tests also covered cross-organization
refusals and changing a parent without moving its children.

No shared deployment, real sign-in, payment, delivery, browser session or
physical device was exercised. [Phone and printed poster checks](pilot-device-checks.md#organizer-confirmation-and-venue-time)
remain open.

## Web dialog cleanup, local checks (2026-12-18)

On `67c47fb3`, six isolated venue runs and six paired with the tournament
copy dialog passed without reproducing the intermittent jsdom exception.
A temporary assertion checked whether Radix had dispatched close autofocus
by the end of cleanup. It caught a pending event in the venue test in
three of three isolated runs and three of three paired runs. All six
checks passed after the fix. The temporary assertion was removed.

On `test/pilot-dialog-teardown` at `0e1bd5a9`, with `VITEST_MAX_WORKERS=2`,
`pnpm check` passed all 2,328 tests. The 19 targeted web suites covered
the 16 updated suites, the new cleanup tests, the organization profile
and the payout card. All 141 tests passed, including close autofocus
with real and fake timers. Venue
passed six more isolated runs, six paired with the tournament copy dialog
and three paired with the unchanged deck check dialog. These were local
tests with jsdom and stubbed data. The combined pilot build still needs
its own run.

## F11 table tools, isolated branch checks (2026-12-13)

Tested on `feat/m2-table-tools` from `3c57828b`. The Git trees for
`apps/web/src` and `packages/backend/convex` were `2d82bf4443f7` and
`759094c8c9e1`. The optional match fields require no database reset.

- The in-memory Convex tests verified that seven results at ten tables
  with one empty table left two active tables and three missing results.
  The final missing result blocked completion. Reporting, staff entry,
  drop concessions and simulation cleared the flag. Rewind and cancellation
  retired it and retained the staff journal. Player, public and print
  projections were unchanged.
- An isolated Chromium 151 fixture rendered the web Pairings table,
  Overview ledger, live status and player timer with synthetic query and
  mutation data. Light and dark themes passed at 360×800 and 1280×800,
  with an additional dark check at 320×800. Staff found a table beyond
  page one, granted, edited and removed time, marked and reopened the
  table, then entered a result. Search, page and keyboard focus survived
  dialog closure. The adjusted deadline agreed with the player countdown
  during pause, restart and an overtime grant. Before the start, staff
  saw the extension waiting for the round timer.
- The authenticated browser suite against a shared deployment, physical
  devices, screen readers and the merged Milestone 2 rehearsal remain open.
  Verify missed rounds and adjudicated results when F8 and F9 are integrated.

## F24 table deck checks, local rehearsal (2026-12-17)

Rehearsed the [web workflow](decklist-legality.md#check-a-table-on-the-web)
on `243d0f72` with the F24 changes applied. The Git trees were `adf0517b5c1a`
for apps and `02f2ded79507` for packages. The same F24 changes landed on the
feature branch in `41ca95a7dfa3` after updating the base to `8483afda` for
other test and documentation changes.

- A temporary Chromium fixture mounted the web Pairings table against
  an isolated local Convex backend (`precompiled-2026-12-17-eff3605`).
  At 1280 × 800 light and 375 × 690 dark, a synthetic owner opened both
  submissions. A correction from another client replaced the current cards
  and dismissed an open extension draft. The owner then granted seven
  minutes and removed the extension. Both player match queries returned
  the extra time without boards or notes. The dialogs fit both widths
  and closing the check restored keyboard focus to the table menu.
- 38 focused backend tests and 24 focused web tests passed. They covered
  membership loss, stale writes, replacement pairings, byes, missing lists,
  exceptions, corrections and disconnect handling. Revocation and connection
  changes were simulated in tests, outside the Chromium run.
- Repeated both Chromium runs on `8cebddb4a858` after changing the query
  to require a fresh subscription on reopen and keeping the pairing names
  through profile changes. All 39 focused backend and 24 focused web tests
  passed, including a profile rename and simulated revocation across reconnect.
- After syncing through `b82654af` (#99 and #100), tested `1faf2059451b`
  with four players. A fixed seat moved the second match to table 1 before
  publication. At both Chromium sizes, table 1 showed the moved players'
  boards. Only those two players received seven minutes. The correction,
  removal, privacy and focus checks passed again. The combined focused
  suites passed 52 backend and 29 web tests. Playwright listed both free
  approval scenarios. They were not executed.
- The fixture used local test identities and live subscriptions. It skipped
  Clerk sign-in, full route navigation, physical cards and devices. No
  shared deployment, external delivery or native judge workspace was
  tested. F24 requires no schema change or database reset.

## F24 Companion review, isolated tests (2026-12-18)

Tested `b5a86bc6e68a` with F25 through `e86296d8`. Single-worker runs
passed 54 shared decklist tests, 58 backend tests and 27 web tests. Package
type checks and focused lint passed. In-memory Convex and web component
fixtures covered both declarations, sideboard counts, missing and delayed
card data, restriction text, a paper exception and a correction that
changed only the declaration. That correction dismissed an open time draft.
The server rejected stale edits and removals. Unauthorized callers could
not read the check, and the player match omitted cards and review details.

Private checks still require active organization membership. The proposed
visiting judge role has no private decklist access. These tests did not
include F22 assignments, its timer changes, a browser rehearsal or a
deployment. The earlier Chromium results predate the Companion display.

## F24 with event staff, isolated tests (2026-12-18)

Tested `a4e45c93c206` with dev through `8f065ed9`. Convex fixtures denied
all three visiting roles access to private boards even with the correct
match and registration IDs. A visiting judge could grant initial time
with a reason. That grant invalidated an open organizer form. Tests
covered edits and removal by an organization member, the visitor limits
and revoked assignments. A visiting judge needs active organization
membership to inspect private submissions.

The focused backend and web suites also covered changed Companions,
manual re-pairing, guest exceptions and checks retired after a result.
These were local automated tests. The Chromium runs above predate the
event staff and Companion integrations.

## F9 adjudication, local integration checks (2026-12-13)

Tested `feat/m2-adjudication` with F8 at `8d5df128` and F11 at
`9c6aa099`. The Git trees for `apps` and `packages` were `4d6e4e92deee`
and `1332eee8b47a`. The new audit variants require no database reset.

- The focused in-memory Convex run passed 269 tests, including exact ranking,
  cuts, bracket walkovers, rewind and manual pairing. A missed round could
  receive neither an award nor an empty-table flag. A forfeit, single or
  double no-show, or automatic DQ loss cleared a live flag. Corrections
  kept drops in place. A double loss in the final produced no champion.
  DQ removed placements while preserving opponents' tiebreakers and held
  pairing privacy.
- An isolated Chromium fixture used the web Pairings and Registrations
  menus with synthetic query responses and captured mutation arguments.
  At 1280 × 800 in light mode and 375 × 690 in dark mode, staff recorded
  a forfeit, kept one of two absent players in, corrected an award and
  cancelled then confirmed a DQ. The dialogs fit both widths and returned
  keyboard focus to their menu buttons.
- Playwright discovered both organizer scenarios. Running them against
  authenticated live subscriptions requires a deployment with the new
  functions. That run, native device checks and the full Milestone 2
  rehearsal remain open. No deployment or shared data changed.

## F22 visiting staff, local checks (2026-12-17)

On the pilot base `7b1fd44b`, the implementation at `7ac5b848` ran on
an isolated anonymous Convex backend with synthetic identities. Two
independent clients subscribed as the same scorekeeper. Both saw the
assignment waiting for publication, live and then unavailable after the
Owner revoked it during play. The second client's stale score was refused.

At `e091d9e5`, `pnpm check` and `pnpm build:web` passed. The focused
Convex run passed 29 tests across event staff, F7, return contracts and
extensions. These covered two live sibling events, private links, player
rights, archived workspaces, venue isolation, stale edits and journal
attribution. A mounted web component test used simulated query updates
to check removal of unsaved inputs and table data. See the
role matrix and operating steps recorded at that revision. The feature
was later removed.

After integrating pilot base `489c36aa`, `pnpm check` (2,166 tests) and
`pnpm build:web` passed at `6cdbc19b`. The 32 focused backend and 13 web
tests covered fixed-table privacy, blocked publication and completion,
stale advancement and deferral of indistinguishable player names to an
organizer. Regenerated the API types on isolated Convex. In a repeat of
the two-client check both clients saw released table 37. Changing the
private request to 94 left both views unchanged. The server refused a
visiting scorekeeper's seating edit, an organizer's stale advance and
a score submitted after revocation.

No Clerk browser rehearsal, shared deployment, real invitations, payments
or external delivery were involved. This checks connected clients. An
offline tab can retain data it received until it reconnects.

On 2026-12-18 at `cdd542fa`, 55 focused backend tests passed, including
code expiry, assignment and code limits, revocation at zero balance,
convention child access, empty tables and cleanup. The isolated two-client
check passed again with the limits enabled. The released table stayed
at 37 after the private request changed to 94. Both connected clients lost
the board on revocation and the stale score was refused.

## F10 conduct, local integration checks (2026-12-13)

Tested `feat/m2-conduct` with F9 at `94629af1`, including F8 and F11.
The Git trees for `apps` and `packages` were `a56feddba42c` and
`0dc51af9ec47`. The private tables and journal indexes need no data reset.
Organization scope and the [12-month retention proposal](audit-policy.md#private-conduct-history)
still need review before real data is used.

- In-memory Convex tests verified warning isolation, Claim and collision
  handling, staff membership checks, page auditing, amendments and voids.
  A stale award, revoked review and invalid ruling left no partial writes.
  A DQ between rounds required no match revision. Corrections and rewind
  remained visible and repeat links were refused. Expiry hid details at the
  cutoff and cleanup preserved scores and placements.
- Chromium 152 ran an isolated fixture with synthetic responses using the
  Pairings menu, shared registration history dialog and F9 confirmations
  at 1280 × 800 in light mode and 375 × 680 in dark mode. Both layouts fit.
  Warning, forfeit, DQ and linking sent the expected operations. Focus
  returned to the menu. Opening prior events, amending, voiding and
  simulating revocation cleared or replaced the previous view as expected.
- Local web build and native iOS and Android exports passed. The authenticated
  deployment rehearsal with live subscriptions and native device checks
  remain open. No shared data or deployment changed.

## Milestone 4 field sizes, 2026-12-18

On `test/pilot-event-scale`, backend `fdc580b4` and runner `4e55ab97`
completed all four local tournaments, including the regenerated Top 8
and all seven playoff results. One 2,048-player registration needed a
retry. No hosted target, shared data, payment or delivery was involved.

**Baseline.** On December 17, `ecb3137f` (including #96 and #99) with the
`bec756dc` runner passed at 17, 128 and 512 using
`pnpm exec node scripts/field-size/run.mjs --browser`. At 2,048, all
registrations and 3,072 individual Swiss scores succeeded. Two real
mutations exceeded 4,096 queries. Rewinding held round three failed at
700 ms while looking up revisions. The same round and draw remained.
Advancing to Top 8 failed at 431 ms while eliminating nonqualifiers.
Round three stayed complete with the same ranking, 2,048 active and no
playoff round. Neither run used fixture enrollment or the
[previously limited bulk scorer](#swiss-rematch-avoidance-2026-12-17).

**Local setup.** The [loopback commands](rehearsals.md#milestone-4-local-field-sizes)
ran on an M4 Pro, macOS 27.2.1, Node 26.13.1, pnpm 11.9.0 and SQLite Convex
`precompiled-2026-12-17-eff3605`. Each field started empty with synthetic
identities. Waves used up to eight HTTP clients, one organizer for scores
and one anonymous live observer. These are single-run client milliseconds.
Four-second pauses between heavy operations at 512 and 2,048 are excluded.
Some registration time overlapped local tests.

| Players | Register total / p95 | Pair R1 / R2 / R3 | Scoring per round / worst p95 | Publish / live tail maxima | Complete / read standings maxima |
| ------: | -------------------: | ----------------: | ----------------------------: | -------------------------: | -------------------------------: |
|      17 |            790 / 483 |      13 / 13 / 13 |                       18 / 18 |                    22 / 12 |                           16 / 8 |
|     128 |          4,959 / 297 |      23 / 31 / 31 |                  173–181 / 26 |                    26 / 17 |                          30 / 14 |
|     512 |         28,329 / 528 |     67 / 102 / 93 |                  763–858 / 30 |                    67 / 42 |                         117 / 32 |
|   2,048 |        104,223 / 443 |   225 / 360 / 426 |              4,154–8,233 / 89 |                  362 / 105 |                        563 / 211 |

| Players | Held rewind / redraw | Cut / rewind / recomplete / regenerate | Complete tournament |
| ------: | -------------------: | -------------------------------------: | ------------------: |
|      17 |              14 / 12 |                      15 / 15 / 12 / 15 |                  10 |
|     128 |              36 / 31 |                      53 / 53 / 31 / 53 |                  11 |
|     512 |             138 / 93 |                   180 / 282 / 99 / 221 |                  32 |
|   2,048 |            656 / 668 |                  587 / 646 / 502 / 670 |                  18 |

**Transaction usage at 2,048.** Each change stayed atomic. The local
backend charges queries for patches and deletes that the limit-enabled
test harness misses. Adapter metrics included access, audit and fact writes.

| Mutation           | Queries (limit 4,096) | Documents read / written |  Bytes read / written |
| ------------------ | --------------------: | -----------------------: | --------------------: |
| Held Swiss rewind  |                 3,146 |           12,308 / 3,079 |     4,815,455 / 2,351 |
| Top 8              |                 2,109 |            8,199 / 4,099 | 3,874,870 / 1,744,251 |
| Cut rewind         |                 2,126 |            6,177 / 4,101 | 3,682,345 / 1,614,978 |
| Swiss recompletion |                 2,119 |           11,283 / 4,101 | 6,710,313 / 1,594,988 |
| Regenerated Top 8  |                 2,109 |            8,198 / 4,098 | 4,046,190 / 1,743,952 |

- All seats, fixed table, ranks, points, opponents and live scores matched.
  No repeated Swiss pairs across 24, 192, 768 and 3,072 matches. The odd
  field awarded three distinct byes to the lowest eligible player.
  Held draws stayed hidden. Rewind restored the field and prior public
  standings. Redraw reproduced the tables and bracket. Champion and final
  places agreed. Overcapacity, unauthorized staff access and stale scores
  were refused.
- Headless Chromium 151.0.7922.34 at 360 × 740 passed keyboard round
  navigation, name search, tab switching and row expansion without page
  overflow. The accessibility tree exposed search value, ranks and expanded
  details. Reaching the last standing from the first took 2,047 Tabs at
  capacity. Only the web results component ran. Actual screen readers,
  devices, the full app, thousands of observers and hosted capacity remain
  unverified.
- **Residual limits.** One `registerSelf` exhausted conflict retries at
  2,048. Serial recovery took 15 ms and the runner exited nonzero. Earlier
  runs also saw contention on the tournament document at 512 and 2,048.
  Repeat the large-field command without `--paced` to probe the separate
  local 4 MiB/s write throttle. During development `TooManyWrites` blocked
  recompletion at 512 and immediate cut rewind at 2,048. The conflicts
  and throttle depend on timing. Peak sampled disk use was 217,384 KiB.
  The runner removed each instance.

At `551b20f2`, 91 targeted tests and all 2,159 workspace tests passed.
The 17 and 2,048 regressions use `registerSelf` with transaction limits,
check registration fact versions 1–4 after each transition and exclude
reopened standings from staff, entrant, public and profile reads.
**Reset older pre-production databases**
for required seat round IDs and [registration fact counters](outbox.md).

```sh
pnpm --filter @paper-pairings/backend test fieldSize.convex.spec.ts swiss.convex.spec.ts swissRematches.convex.spec.ts fixedTables.convex.spec.ts publicResults.convex.spec.ts outbox.convex.spec.ts users-profile.convex.spec.ts publication.convex.spec.ts
pnpm check
```

### Bracket-first rewind after #101–103

On the same local binary, `a356dc45` included `dev/pilot-readiness`
at `e86296d8`. The [bracket-first probe](rehearsals.md#milestone-4-local-field-sizes)
passed at 17. At 2,048 the first round completed (2,817 queries) and the
second rewound (2,631). Repeating completion failed on a registration patch
at the 4,096-query limit. All 1,024 results had been entered individually.

At `9d873f4e`, inserting bracket standings with the correct exit status
avoided per-loser lookups and repairs. Large bracket rewinds deleted 512
old rows and hid the remainder until replacement. The same 2,048-player
probe used the following transactions. All registrations and scores passed
on the first attempt. The repeated standings and regenerated draw matched.

| Operation               |  ms | Queries | Documents read / written |  Bytes read / written |
| ----------------------- | --: | ------: | -----------------------: | --------------------: |
| Complete opener         | 545 |   1,093 |            6,158 / 4,100 | 2,342,488 / 2,324,966 |
| Rewind second round     | 454 |   3,144 |            6,164 / 4,104 |   2,646,004 / 777,090 |
| Recomplete opener       | 723 |   2,629 |            9,231 / 5,637 | 4,608,335 / 2,325,291 |
| Regenerate second round | 210 |   1,090 |            4,105 / 1,540 |   1,580,782 / 470,748 |

The 17-player bracket probe and Swiss event through final standings also
passed. At 2,048 the Swiss run completed through all seven playoff results
and final places without retries. The Top 8 cut, rewind, Swiss recompletion
and regeneration used 2,109 / 2,126 / 2,119 / 2,109 queries respectively.
Client times were 1,113 / 3,049 / 2,079 / 5,564 ms on a busy host. Both
runs removed their disposable data. The following probes used the same
`FIELD_BACKEND` as above. The focused run passed 65 tests at `9d873f4e`.
The two-worker workspace check passed 2,189 tests at `d4ffb0e1` after
#104 and #105. After the next pilot merge (`f25daec1`, through #111),
the organizer drop regression obtains the roster confirmation token.
The full-field measurements above predate those subsequent merges.

```sh
pnpm exec node scripts/field-size/run.mjs 2048 17 --bracket-first --paced --metrics
pnpm exec node scripts/field-size/run.mjs 17 --metrics
pnpm exec node scripts/field-size/run.mjs 2048 --paced --metrics
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test fieldSize.convex.spec.ts bracketFirstPhase.convex.spec.ts publicResults.convex.spec.ts forfeits.convex.spec.ts drops.convex.spec.ts outbox.convex.spec.ts
VITEST_MAX_WORKERS=2 pnpm check
```

The bracket probe stops after regenerating round two. Full-field rewind
after a high-ranked DQ, late entry, or a second rewind of an automatically
scored round may require extra writes and remains unmeasured. The semifinal
rewind after a cut ran only in the test harness. Local identities bypassed
JWT verification. The four-size timings and Chromium checks above remain
specific to their original builds.

## Standings names and match-player reads, local checks (2026-12-18)

**Scope.** Synthetic accounts and guests only. The starting tree
`a8922a6d` combined pilot `143c4409` with scale candidate `89137283`.
With that backend the new audience tests passed, but both rename tests
failed. After two completed Swiss rounds, changing two names and rewinding
a held or released third round restored the old first-round names. One
old name became visible on the event page even though the current name
was email-shaped.

**Audience checks.** The [standing name tests](../packages/backend/convex/standingsNames.convex.spec.ts)
compare both audience settings before and after pairing release. Each row
assumes only the stated access at a public event.

| Viewer                    | Management and Player View                                                                                                  | Event-page results                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Owner                     | Stored standings names and held pairings in management. No entrant view.                                                    | Same release and redaction rules as a spectator.                        |
| Active organization Staff | Same management reads as Owner. No entrant view.                                                                            | Same as Owner.                                                          |
| Visiting judge            | No managed standings, held tables or entrant view. Visiting board shows released tables with address-shaped names withheld. | No additional rights.                                                   |
| Confirmed entrant         | Stored display names, including email-shaped text, and a self marker. No management access.                                 | Can read registered-only results. Names still redacted, no self marker. |
| Signed-out spectator      | Neither management nor entrant access.                                                                                      | Event audience only. Held round IDs fall back to the prior release.     |

The visiting staff tests (since removed with the feature)
also covered Scorekeeper and Coverage. The contact fallback removed in #39
and the public name filter in #52 address different cases. No contact
field supplies a missing name. An address entered **as a display name**
can still be seen by other entrants, including when it matches an enrollment
address. #52's last review and #59's Player View rule preserve the stored
text there. Public results withhold text with characters on both sides of
`@`, including spaces and single-label domains. A leading handle passes.
No access or redaction rule changed.

**Repair.** Rewind carries the confirmed registration names and corrected
participation states into the newly current standings together. It patches
only changed rows and keeps roster reads out of standings subscriptions.
Older selected standings keep their stamps until promoted. Standings
print previews withhold email-shaped text. Event-page matches keep their
pairing names. Tests cover changes in both directions across the filter,
recompletion, later sign-in after completion or cancellation and a rename
on each side of a playoff rewind at 17 and 2,048.

**Local capacity probe.** At `220f1608`, Convex local backend
`precompiled-2026-12-17-eff3605` ran on 127.0.0.1 ports 45161 and 45162
with disposable SQLite storage. The [read probe](rehearsals.md#standings-names-and-match-player-reads)
used 2,048 separate self-registrations, 1,024 two-player tables per Swiss
round and individual 2–0 results in rounds one and two. It changed one
account name while round three was held. Pairings in the first two rounds
were explicitly released. Round three had no scores.

The disposable copy measured `ctx.meta.getTransactionMetrics()` after each
handler and on either side of the match-player index read. The first two
rows are **included** in the relevant totals. Counts are per execution.
The public request for held round two returned scored round one.

| Operation                                 | Database queries | Documents read | Bytes read |
| ----------------------------------------- | ---------------: | -------------: | ---------: |
| Unscored seats alone                      |                1 |          2,048 |    629,674 |
| Scored seats alone                        |                1 |          2,048 |    801,706 |
| Owner pairings, held first round          |               65 |          3,077 |    913,708 |
| Public matches, first round held          |               61 |              3 |      1,129 |
| Public matches, first round just released |               63 |          3,075 |    913,456 |
| Public matches, second round held         |               63 |          3,076 |  1,172,812 |
| Public standings, third round held        |               62 |          2,053 |  1,520,263 |
| Entrant standings, third round held       |               77 |          2,056 |  1,520,985 |
| Rewind third round                        |            3,145 |         12,309 |  4,779,543 |
| Public standings after rewind             |               62 |          2,052 |  1,450,410 |
| Entrant standings after rewind            |               77 |          2,055 |  1,451,132 |
| Owner standings after rewind              |               67 |          2,053 |  1,450,357 |
| Public matches, reopened second round     |               63 |          3,076 |  1,172,904 |
| Entrant history, two rounds               |               88 |             19 |      6,320 |

Rewind reported `documentsWritten` of 3,080, including 3,072 deleted
matches and seats, and `bytesWritten` of 3,015. It left 951 of 4,096
database queries. All three
standings views carried the new name in round one. The reopened second
round showed the original pairing name. Sampled peak disk usage was
113,196 KiB. The runner removed its instance.

**Limits.** This run preceded CSV integration and the configurable port
option. Short generated names, serial writes, one rename and a single
viewer per read do not measure mass renames, a high-ranked DQ, the
late-entry rebuild, repeated rewinds, long histories, subscriber fan-out
or hosted capacity. Each additional changed row can cost a patch. The
existing sign-in walk is capped at 1,024 tournament registrations per
account. Local identity simulation bypassed token verification. No devices,
external delivery, hosted backend or independent standings review mode
were exercised.

**Integration checks.** `3218fa9f` includes pilot `67c47fb3` through #116.
The full workspace check passed all 2,335 tests, including 1,089 backend
tests. All 119 tests in the 11 focused suites passed. The 16-player loopback
smoke check passed with the configurable port and removed its data.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test standingsNames.convex.spec.ts fieldSize.convex.spec.ts publicResults.convex.spec.ts publication.convex.spec.ts tournaments-player-identity.convex.spec.ts eventStaff.convex.spec.ts roundPrint.convex.spec.ts returnContracts.convex.spec.ts drops.convex.spec.ts disqualification.convex.spec.ts lateEntry.convex.spec.ts
FIELD_PORT=45161 pnpm exec node scripts/field-size/reads.mjs 16 --metrics
VITEST_MAX_WORKERS=2 pnpm check
```

### Full-field Swiss recovery, 2026-12-18

**Reproduction.** At `2869ead0` (runner only on `e8714755`), all three
2,048-player runs below hit the local 4,096-query limit. Each failed
rewind left the same round and pairings, including their results. The
runner rechecked all visible ranks or the absence of completed standings.

- The DQ removed the round-two leader, sixth in round one, from 2,048
  places. Rewinding held round three failed after 400 ms.
- With 2,047 starters, an organizer admitted one guest during held round
  three of four. Admission took 2,138 queries. The guest had three misses
  and ranked with two completed losses. Rewind failed after 619 ms.
- One self-drop per table produced 1,024 concessions. Rewinding held
  round two succeeded (1,609 queries, 267 ms). Rewinding the reopened
  first round without recompleting failed after 1,067 ms.

Use `FIELD_BACKEND` from the [loopback runbook](rehearsals.md#milestone-4-local-field-sizes)
with `precompiled-2026-12-17-eff3605`, Node 26.13.1 and pnpm 11.9.0.
Reproduce each failure separately at `2869ead0` with these commands.

```sh
pnpm exec node scripts/field-size/run.mjs 2048 --dq --paced --metrics
pnpm exec node scripts/field-size/run.mjs 2048 --late --paced --metrics
pnpm exec node scripts/field-size/run.mjs 2048 --automatic --paced --metrics
```

**Recovery.** The [recovery probes](rehearsals.md#swiss-recovery-under-roster-changes)
ran one event at a time, with waves of up to eight requests. At 17,
rewind used 135 queries for the DQ and 135 for late admission. The
consecutive rewinds used 106 then 115. All three controls passed without
retries (`74b9b7d5` for DQ and admission, `4360bb96` for concessions).
At 2,048, the runner added `--delay-cleanup` to each command above at
`4360bb96`. The automatic probe ran at `9b4fa2cc`, whose backend and
runner were identical to `4360bb96`. Client milliseconds exclude pacing and cleanup.
Transaction counts include access, audit and scheduling. Each scheduled
job is a separate transaction outside these totals.

| Operation                     |  ms | Queries | Documents read / written |  Bytes read / written |
| ----------------------------- | --: | ------: | -----------------------: | --------------------: |
| DQ, disqualify                | 335 |   2,137 |            4,129 / 2,060 | 3,058,289 / 1,529,074 |
| DQ, rewind R3                 | 532 |   3,147 |           12,310 / 3,079 | 5,636,022 / 1,456,518 |
| DQ, complete R2 again         | 786 |   2,121 |           11,281 / 4,100 | 6,443,626 / 1,524,962 |
| DQ, redraw R3                 | 541 |      71 |           10,250 / 3,079 |   5,329,876 / 919,873 |
| Late entry, admit             | 633 |   2,138 |           11,277 / 4,106 | 6,441,039 / 1,527,734 |
| Late entry, rewind R3         | 742 |   3,151 |           19,475 / 5,128 | 9,024,557 / 1,457,218 |
| Late entry, complete R2 again | 653 |   2,121 |           11,280 / 4,100 | 6,442,855 / 1,524,820 |
| Late entry, redraw R3         | 481 |      70 |           10,251 / 3,076 |   5,330,623 / 918,815 |
| Concessions, rewind R2        | 143 |     585 |              6,163 / 519 |     2,185,761 / 2,432 |
| Concessions, rewind R1        | 322 |   3,145 |           11,276 / 3,077 |     5,668,117 / 1,621 |

With the DQ, both prior ranks were first. The remaining 2,047 players
kept their order. With the guest, rewind removed just the third miss
and the new draw included all 2,048 players. After each redraw the
discarded matches were gone but 2,048 or 2,047 seats and one automatic
revision remained. Four scheduled jobs per rewind removed them. The new
pairings did not change.

Both consecutive rewinds committed and restored registration. This
runner then failed to parse an empty match table. It exited nonzero
without verifying the pending or drained rows for that case. The next
run recognizes the CLI's explicit empty-table diagnostic.

**Registration conflicts.** At `2869ead0`, three DQ registrations,
one late-field starter and one automatic-field registration exhausted
optimistic concurrency retries. Serial recovery took 49, 18 and 22 ms
respectively. At `4360bb96`, three DQ registrations needed serial recovery
(55 ms). The other fields had no retries. Each recovered run exited
nonzero. These were write conflicts, distinct from the expected capacity
refusal on an extra registration. No conflict occurred during scoring.

#### With standings name repair from #126

At `d28e9ffc` (including `96481e0c`), the same probes used
`FIELD_PORT=45861` and renamed one continuing entrant while the third
round was held in each DQ and late-entry event. The 17-player controls
passed without retries. DQ and late-entry rewind used 136 and 135
queries. Consecutive rewinds used 106 and 115.

| Operation                     |  ms | Queries | Documents read / written |  Bytes read / written |
| ----------------------------- | --: | ------: | -----------------------: | --------------------: |
| DQ, disqualify                | 267 |   2,137 |            4,129 / 2,060 | 3,058,289 / 1,529,074 |
| DQ, rewind R3                 | 415 |   3,136 |           12,299 / 3,070 | 5,628,810 / 1,450,125 |
| DQ, complete R2 again         | 573 |   2,121 |           11,281 / 4,100 | 6,443,611 / 1,524,959 |
| DQ, redraw R3                 | 434 |      71 |           10,250 / 3,079 |   5,329,852 / 919,870 |
| Late entry, admit             | 561 |   2,138 |           11,277 / 4,106 | 6,441,039 / 1,527,734 |
| Late entry, rewind R3         | 631 |   3,148 |           19,475 / 5,128 | 9,024,539 / 1,457,215 |
| Late entry, complete R2 again | 611 |   2,121 |           11,280 / 4,100 | 6,442,840 / 1,524,817 |
| Late entry, redraw R3         | 509 |      70 |           10,251 / 3,076 |   5,330,599 / 918,812 |
| Concessions, rewind R2        | 152 |     584 |              5,139 / 519 |     1,776,141 / 2,432 |
| Concessions, rewind R1        | 309 |   3,144 |           10,252 / 3,077 |     5,258,517 / 1,621 |

The first two full fields used `d28e9ffc`. The automatic field used
`5b4b9a34`, including #128 and #129. The full-field rewinds left at
least 948 queries unused. The DQ removed the round-two leader, tenth
after round one. All 2,047 remaining ranks and all 2,048 ranks in the
guest event matched an independent calculation from the stored random
tiebreaks and scheduled 2–0 results, including byes and misses. Staff
and public standings matched through promotion, recompletion and redraw.
Registered standings identified the renamed player on promotion. The
first standings kept the original name until promoted. The second
round's public and staff pairings kept it afterward. The new draw used
the new name. Renaming preserved the release target. Reusing that
target on the replacement was refused and the draw stayed held.

Both redraws passed while 2,048 and 2,047 old seats respectively and
one revision each were pending. The consecutive rewinds returned to
registration with 1,024 active players. A continuing and a dropped
entrant each saw no history. There were zero old matches, 3,072 old
seats and 1,024 concession revisions pending across six jobs. All
three probes checked the drain to zero. The highest sampled disk usage
across these runs was 146,260 KiB. All disposable instances were removed.

One DQ-field registration (24 ms serial recovery) and one self-drop
(35 ms) exhausted conflict retries. Both runs exited nonzero despite
successful recovery. Late entry passed on the first attempt. Some runs
overlapped local checks. These timings do not establish capacity.

The focused command passed 152 tests at `d28e9ffc`. The workspace
check passed 2,407 tests at `5b4b9a34`, including registration approval.
The full fields used free, open registration. Neither F26 standings
approval nor browser rendering was exercised. Unmeasured cases include
mixed or bulk roster changes, later rounds with longer histories, maximum
name lengths, a combined retained snapshot deletion and mass rank repair,
cleanup job failure and normal scheduler timing at 2,048. The probes
used impersonated identities on loopback. They exercised no hosted load,
real JWTs, external delivery or payments.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test --maxWorkers=1 fieldSize.convex.spec.ts disqualification.convex.spec.ts lateEntry.convex.spec.ts drops.convex.spec.ts publicResults.convex.spec.ts swiss.convex.spec.ts standingsNames.convex.spec.ts adjudicationReview.convex.spec.ts entryTransitions.convex.spec.ts guestEnrollment.convex.spec.ts roundPrint.convex.spec.ts
VITEST_MAX_WORKERS=2 pnpm check
```

#### Later consecutive rewinds and retained standings

At `4a8bcd61`, two played rounds preceded 1,024 self-drop concessions
in round three. The 17-player control passed. At 2,048, two concessions
needed serial recovery (64 ms). The first rewind used 585 queries
(202 ms). The second hit 4,096 after 373 ms while deleting retained
standings. The draw and all 2,048 round-two ranks survived rollback.
Unlike rewinding the opener, removing round three also required updating
1,024 participation statuses in the promoted round-one standings.

Reproduce at `4a8bcd61` with the same local binary. Use the
[recovery commands](rehearsals.md#swiss-recovery-under-roster-changes)
on the later build to repeat all four cases.

```sh
FIELD_PORT=45861 pnpm exec node scripts/field-size/run.mjs 2048 --automatic-third --paced --metrics --delay-cleanup
```

At `5ff9efae`, the second rewind scheduled removal of the discarded
standings by ID. The 17-player control used 103 then 139 queries. At
2,048, the later case passed without retries. Both continuing and
dropped players saw only their first two rounds. A rename updated the
promoted standings while 3,072 retired seats, 1,024 automatic revisions
and 2,048 discarded standings rows still existed. All 2,048 ranks
matched before the rename, afterward and after six jobs removed all
retired rows. The opener and roster cases ran at `960f2791`, which
added only a regression and runbook changes. The opener produced the
same pending counts, then drained to zero. Two opener registrations
needed serial recovery (29 ms), leaving the run nonzero.

| Operation                     |  ms | Queries | Documents read / written |  Bytes read / written |
| ----------------------------- | --: | ------: | -----------------------: | --------------------: |
| Later, rewind R4              | 183 |     581 |              7,190 / 519 |     3,301,816 / 2,432 |
| Later, rewind R3              | 368 |   2,118 |           11,285 / 2,055 |   6,126,900 / 730,496 |
| Opener, rewind R2             | 128 |     580 |              5,139 / 519 |     1,776,141 / 2,432 |
| Opener, rewind R1             | 218 |   1,092 |            8,204 / 1,029 |     3,803,413 / 1,621 |
| DQ, disqualify                | 260 |   2,134 |            4,129 / 2,060 | 3,058,289 / 1,529,074 |
| DQ, rewind R3                 | 418 |   3,134 |           12,301 / 3,072 | 5,630,230 / 1,451,545 |
| DQ, complete R2 again         | 551 |   2,117 |           11,281 / 4,100 | 6,443,611 / 1,524,959 |
| DQ, redraw R3                 | 432 |      67 |           10,250 / 3,079 |   5,329,852 / 919,870 |
| Late entry, admit             | 547 |   2,135 |           11,277 / 4,106 | 6,441,039 / 1,527,734 |
| Late entry, rewind R3         | 632 |   3,144 |           19,475 / 5,128 | 9,024,539 / 1,457,215 |
| Late entry, complete R2 again | 558 |   2,117 |           11,280 / 4,100 | 6,442,840 / 1,524,817 |
| Late entry, redraw R3         | 420 |      66 |           10,251 / 3,076 |   5,330,599 / 918,812 |

The DQ case passed without retries (round-one rank eight, round-two
rank one). One of 2,047 starters in the guest event exhausted registration
conflict retries, recovered in 16 ms and left a nonzero exit. The admission
itself succeeded on the first attempt. Every rank, rename, historical
pairing and stale release check passed again. Both redraws preceded
cleanup and survived it unchanged. The largest rewind left 952 queries
unused. Sampled peak storage was 162,692 KiB. All four instances were
removed. The focused and workspace commands above passed 153 and 2,408
tests respectively with the additional consecutive rewind regression
at `960f2791`. The local runs used the same limits and exclusions as
above. They covered mass drop repair with a retained snapshot, but no
simultaneous DQ and admission or later multi-phase recovery.

#### Full bracket concessions and manual Swiss byes, 2026-12-18

**Reachability and failures.** At `82f09881` (runner only on #131,
`63342315`), both 17-player controls passed. Both 2,048-player events
failed at the local 4,096-query limit. Each failure left the same current
round, pairings, results and all 2,048 staff and public round-two ranks.

- Two Swiss rounds with no cut sent everyone to single elimination.
  One reviewed self-drop at each of 1,024 tables produced only automatic
  concessions. The [rewind rule](../CONTEXT.md) permits removal of those
  awards. Rewinding the held second bracket round took 3,143 queries
  (506 ms), reopening the first with 1,536 retained rows. Removing that
  opener failed during synchronous cleanup (347 ms). One self-drop had
  needed serial recovery after a write conflict (29 ms).
- With 2,047 starters, staff broke 1,023 tables in held round three
  of four and awarded 2,046 manual byes alongside the generated bye
  (40,017 ms). [Manual pairing](../packages/backend/convex/model/manualPairing.ts)
  lets staff award both freed players a bye. The lowest-ranked rule
  governs automatic selection. A guest admitted afterward took the last
  seat and missed all three rounds. Admission used 2,135 queries (513 ms).
  Rewind failed deleting matches (494 ms) and left all three misses intact.

Use the [loopback setup](rehearsals.md#milestone-4-local-field-sizes)
with `precompiled-2026-12-17-eff3605`, Node 26.13.1, pnpm 11.9.0 and
`FIELD_PORT=47631`. Reproduce the failures at `82f09881` in sequence.

```sh
pnpm exec node scripts/field-size/run.mjs 2048 --bracket-drops --metrics --paced --delay-cleanup
pnpm exec node scripts/field-size/run.mjs 2048 --manual-byes --metrics --paced --delay-cleanup
```

**Automatic standings on the pilot branch.** The
[recovery commands](rehearsals.md#bracket-concessions-and-manual-swiss-byes)
at `359290d3` included `dev/pilot-readiness` at `e835dbf7`. Both
17-player controls passed. The bracket rewinds used 113 and 154
queries and the Swiss rewind used 171. The full fields registered
serially on the same binary and port. Times are client milliseconds
excluding pacing. Queries include access, audit and scheduling but
exclude the separate cleanup transactions.

| Operation                  |    ms | Queries | Unused of 4,096 | Documents read / written |  Bytes read / written |
| -------------------------- | ----: | ------: | --------------: | -----------------------: | --------------------: |
| Bracket, rewind R4         |   974 |   2,119 |           1,977 |            8,215 / 2,055 |   4,294,115 / 411,966 |
| Bracket, rewind R3         |   558 |   2,119 |           1,977 |           10,775 / 2,056 |   5,782,793 / 730,753 |
| Bracket, complete R2 again |   953 |   2,117 |           1,979 |           11,282 / 4,101 | 6,476,596 / 1,526,342 |
| Bracket, redraw R3         |   455 |      65 |           4,031 |            4,107 / 1,541 |   2,287,947 / 471,051 |
| Swiss, admit guest         | 2,501 |   2,135 |           1,961 |           11,277 / 4,106 | 6,441,064 / 1,527,734 |
| Swiss, rewind R3           | 2,082 |   2,120 |           1,976 |           19,474 / 4,104 | 9,216,576 / 1,457,215 |
| Swiss, complete R2 again   | 1,434 |   2,117 |           1,979 |           11,280 / 4,100 | 6,442,840 / 1,524,817 |
| Swiss, redraw R3           | 1,594 |      66 |           4,030 |           10,251 / 3,076 |   5,330,599 / 918,812 |

Twelve of the 1,024 self-drops in waves of eight exhausted conflict
retries. All recovered serially in 845 ms. The run exited nonzero.
Both rewinds, recompletion, redraw and cleanup passed. The drops
survived. A continuing and a dropped player saw only their Swiss
history. A rename reached the promoted standings and replacement
bracket while the historical pairings kept the original name. The
new bracket seated 1,024 active players while 3,072 seats, 1,024
automatic revisions and 1,536 old standings rows awaited six jobs.
All drained to zero without changing the redraw or rankings.

Adding `--serial-drops` at `ab04738e` stopped during registration
when SQLite removed its journal while the disk guard sampled it.
At `c2e552c7`, with the F26 guard's single retry for that race, the
same full bracket control passed without registration, scoring or
drop retries. The 1,024 serial self-drops took 92,855 ms. Each rewind
again used 2,119 queries (1,136 and 746 ms). Pending counts and the
drain matched the concurrent run. The storage limit stayed at 1 GiB.

The Swiss run passed without retries. The 3,069 serial edits took
104,515 ms. The guest kept two missed rounds and appeared in the
redraw. The old match ID and pairing release target were rejected.
All 2,048 ranks and the renamed entrant's historical and current names
matched. The redraw stayed unchanged while four jobs removed 2,047
bye matches, 2,047 seats and 2,047 revisions.

**With standings review.** At `7805e429`, including F26 at `38b01a71`
through #133, both 17-player controls and both 2,048-player runs
passed without retries. Use the same port and binary and the
[review commands](rehearsals.md#bracket-concessions-and-manual-swiss-byes),
adding `--serial-drops` to the full bracket. The largest sampled
instance used 200,172 KiB. All disposable instances were removed.

| Operation                  |    ms | Queries | Unused of 4,096 | Documents read / written |   Bytes read / written |
| -------------------------- | ----: | ------: | --------------: | -----------------------: | ---------------------: |
| Bracket, approve R3        |   314 |   2,110 |           1,986 |            4,105 / 2,050 |  3,246,864 / 2,162,299 |
| Bracket, rewind R4         |   593 |   2,119 |           1,977 |            8,215 / 2,055 |    4,570,829 / 412,040 |
| Bracket, rewind R3         |   455 |   2,119 |           1,977 |           10,775 / 2,056 |    6,989,253 / 999,091 |
| Bracket, complete R2 again |   879 |   2,117 |           1,979 |           11,282 / 4,101 |  7,013,354 / 1,526,342 |
| Bracket, redraw R3         |   649 |      65 |           4,031 |            4,107 / 1,541 |    2,288,081 / 471,051 |
| Swiss, admit guest         | 1,161 |   2,135 |           1,961 |           11,277 / 4,106 |  8,050,216 / 2,064,109 |
| Swiss, rewind R3           | 1,275 |   2,120 |           1,976 |           19,474 / 4,104 | 10,825,860 / 1,993,667 |
| Swiss, complete R2 again   | 1,261 |   2,117 |           1,979 |           11,280 / 4,100 |  8,051,964 / 1,524,817 |
| Swiss, approve new R2      |   654 |   2,111 |           1,985 |            4,106 / 2,050 |  3,050,354 / 2,060,803 |
| Swiss, redraw R3           |   921 |      66 |           4,030 |           10,251 / 3,076 |    6,403,933 / 918,812 |

In the bracket event, staff approved rounds one and three but held
round two. Both rewinds restored the first approval with its original
statuses and current names. Staff saw all 1,024 drops. The old round-two
preview failed after recompletion. In Swiss, readers kept 2,047 approved
places through admission and returned to the first approval on rewind.
Staff saw 2,048 places. Replaying the old approval failed. Fresh approval
included the guest. Both redraws preceded cleanup, with the same pending
counts and drain as in automatic publication.

At `7805e429` the focused run passed 84 tests across the seven suites
below. The field-size regressions ran separately as part of the workspace
check at `d1a41d73` (evidence update only), which passed all 2,443 tests,
including 1,147 backend tests.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test --maxWorkers=1 manualPairing.convex.spec.ts drops.convex.spec.ts lateEntry.convex.spec.ts standingsNames.convex.spec.ts standingsReview.convex.spec.ts publicResults.convex.spec.ts swiss.convex.spec.ts
VITEST_MAX_WORKERS=2 pnpm check
```

At `ef6d3d0b` both publication modes passed the mixed Swiss regression.
A contested match disappeared immediately while 1,025 retired byes
awaited cleanup. The 17- and 128-player bracket controls also passed
the added checks for advancing players ahead of drops and replacement
pairings seeded from the recompleted Swiss ranks. These extra assertions
postdate the runs at `7805e429`. Use the same loopback port and binary.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test --maxWorkers=1 fieldSize.convex.spec.ts -t 'late admission and more'
pnpm exec node scripts/field-size/run.mjs 17 128 --bracket-drops --review-standings --serial-drops --serial-registration --metrics
```

**After #135.** At `44bb9051`, based on `d38fbf57`, the 84 focused
tests above and the three field-size cases below passed. The workspace
check passed all 2,444 tests, including 1,147 backend tests. Both
17-player review controls passed without retries and removed their
instances. The bracket rewinds used 113 and 154 queries and the Swiss
rewind used 171.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/backend test --maxWorkers=1 fieldSize.convex.spec.ts -t 'rewinding a reopened bracket|late admission and more'
VITEST_MAX_WORKERS=2 pnpm check
pnpm exec node scripts/field-size/run.mjs 17 --bracket-drops --review-standings --metrics --serial-registration --serial-drops
pnpm exec node scripts/field-size/run.mjs 17 --manual-byes --review-standings --metrics --serial-registration
```

At `9cfdc517` both 2,048-player review runs passed again with the same
commands as at `7805e429`, including `--serial-drops` for the bracket.
Both runs now rejected cleanup scans above 8,192 rows per table. The
bracket passed the added ordering and seeding checks. Its rewinds took
431 and 433 ms at 2,119 queries each (1,977 spare). The Swiss rewind
took 701 ms at 2,120 queries (1,976 spare). Both redraws preceded
cleanup. The pending counts and drain matched the earlier runs. No
registrations, scores or drops needed a retry. Both instances were
removed, with a sampled peak of 205,748 KiB.

**Limits.** The full bracket runs with F26 used serial self-drops.
The concurrent drop conflicts observed at `359290d3` remain unresolved
and were not retested at full scale with F26. Both probes used free,
open registration and impersonated loopback identities. Only the
disposable scheduler delayed cleanup by
30 seconds. Each job takes up to 512 IDs per collection, at most 2,048
deletes and 512 revision lookups. These are bounds from the code.
The probes checked the drain without measuring individual jobs. Timings
include variable local load. No hosted capacity, real authentication,
payments, external delivery, browser rendering, failed cleanup or normal
scheduling at scale was tested.

**Follow-up, 2026-12-19.** At `6fc12c9e`, the
[concurrent bracket checks](concurrent-drops.md) ran 1,024 self-drops
in waves of eight at 2,048 players in each publication mode. Both
passed on loopback without exhausting retries. The earlier conflicts
remain unexplained.

## Scheduled Scryfall refresh, 2026-12-17

**Passed on the pilot** `dev:perceptive-guanaco-394`
(`https://perceptive-guanaco-394.convex.cloud`). Convex execution logs
identified `Cron` as the caller of `catalogRefresh:refresh` for Thursday's
12:00 UTC schedule. The action started at 12:00:31.016 UTC and completed
at 12:01:28.510 UTC. Request `14986135a726f32d` linked the action to
`cardCatalog:latest` and `cardCatalog:publish` through parent execution
`30def20d-d59c-44fa-b1b2-7709b1f34e9f`. All three completed without
errors or retries. The logs did not identify the deployed Git SHA.

At 12:11:05 UTC, `pnpm cards:status` returned
`scryfall-1797501978319-3cc790826d4e65cc` from the
[Default Cards export](https://data.scryfall.io/default-cards/default-cards-20261217100618.jsonl.gz)
dated 10:06:18.319 UTC. The export was 2h 4m 47s old, within the nine-day
freshness window. The `delayed` failure flag was absent.

The public `cardCatalog:preview` query returned 311,348 gzip bytes.
Decompression yielded 1,252,753 bytes of JSON. Its SHA-256 matched
`contentHash` exactly at
`f9047915e6de3744ea195add62d8f3e9651468391d507407c84bef09dbb2049a`.
Metadata stayed unchanged across the read. Of 36,696 rows, 34,935 were
canonical names. Counting legal canonical cards independently reproduced
all six reported totals — Standard 5,459, Modern 23,003, Pioneer 15,371,
Legacy 32,427, Vintage 32,445 and Premodern 5,375.

Verification was read-only. No manual refresh, deployment or reset ran.

## Web standings keyboard navigation, isolated checks (2026-12-18)

On `fix/pilot-standings-keyboard` at `928a49fb`, based on
`dev/pilot-readiness` at `ecb3137f`, `pnpm check` passed all 2,158
tests across five workspaces. The targeted command
`pnpm --filter @paper-pairings/web test standings-rows.test.tsx tournament-public-results.test.tsx player-controller.test.tsx`
passed all 17 tests. These include publication gates, focus during updates
and browser shortcuts.

`pnpm exec node scripts/standings-keyboard/run.mjs` passed eight cases in
headless Chromium 151.0.7922.34 at 360 × 740. The [runner](../scripts/standings-keyboard/run.mjs)
mounted the public results and player standings components with app styles,
synthetic query answers, 17 and 2,048 players, and light and dark themes.

1. On public results, Tab through Matches and its panel to Find a player.
   Type `Brook` and check that only one match remains. Shift+Tab twice,
   press Right to open Standings and Tab through its panel.
2. Tab into the first row. Press Space to expand it, End to focus the last
   row and Enter to expand that row. At 2,048 players the jump took one
   End press in place of 2,047 Tabs. The long last name and tiebreakers
   fit horizontally with at least 80 px clear below the focused button.
3. Chromium's accessibility tree contained one list item and button per
   rank. Check the first and last expanded states, last-row focus, rank,
   name, tiebreakers, the player-only “(you)” marker and a collapsed
   dropped row. Only one row had a zero tab index.
4. Down stayed on the last row. Up, Tab and Shift+Tab returned to the
   penultimate row. Down and Space collapsed the last row. Home and Up
   kept focus on the expanded first row. Chromium text search
   (`window.find`) found the last player. Shrinking to three rows moved
   focus to the last remaining row. Focus stayed on the following link
   when shrinking to one row and when repopulating an empty list. Clicking
   a row then pressing Down moved from the clicked rank.

These checks used no app shell, signed-in session, backend or deployment.
They did not exercise F26 approval, the separate field-size rehearsal, real
screen readers, browser Find controls or physical devices. Repeat with the
full routes and fixed bars on the pilot build. All rows remain mounted.
This exercise measures keyboard travel and does not establish a render or
backend capacity limit.

## Standings keyboard checks with the scale candidate, 2026-12-18

On `fix/pilot-standings-keyboard`, merge `525f8772` brought in
`dev/pilot-readiness` at `143c4409` (through #115). Merge `3cf61cb5`
added the frozen `test/pilot-event-scale` candidate `89137283`. These
checks used `VITEST_MAX_WORKERS=2` and isolated local fixtures. The
earlier field-size measurements, including the 2,047 Tabs, describe their
original builds.

### Component updates and player navigation

At `dfed9911`, all 17 focused tests passed with
`pnpm --filter @paper-pairings/web test standings-rows.test.tsx tournament-public-results.test.tsx player-controller.test.tsx`.
The [keyboard runner](../scripts/standings-keyboard/run.mjs) passed all
eight combinations of public and player views, 17 and 2,048 entrants, and
light and dark themes in Chromium 151.0.7922.34 at 360 × 740. Run
`pnpm exec node scripts/standings-keyboard/run.mjs` to repeat.

- With synthetic 24/20 px top/bottom insets and 72/80 px header/footer
  heights, Home and End kept the focused rank clear of both boundaries.
  Space and Enter expanded the first and last rows. Chromium exposed all
  ranks, names, expansion and focus in the accessibility tree.
- Switching the fixture to round two changed the displayed game win
  percentage from 50% to 62.5% without losing focus or either expansion.
  Up, Tab, a simulated rewind and Shift+Tab returned to the penultimate
  rank. Removing the focused rank moved focus to the new last rank.
  Changing the list while focus was on the following link left it there.

The updated [layout suite](../apps/web/e2e-layout/run.mjs) in `dfed9911`
passed with `pnpm --filter @paper-pairings/web test:layout` and again
with `--original-viewport`. Each run checked 40 states × 11 sizes × two
themes in Chromium and WebKit (1,760 cases per run). The additional
24-player route interactions used [synthetic insets](design/web-safe-areas.md#coverage)
at 390 × 844 and 667 × 375 in light mode and 844 × 390 and 1024 × 768
in dark mode. Down and Up cleared the measured footer and sticky status.
End and Enter exposed the last row within the side and bottom insets.
On phones Tab reached Match, then Standings and More. Opening More and
returning through Standings with the keyboard restored the expanded last
rank on reverse Tab. WebKit used Option+Tab for button navigation.

`VITEST_MAX_WORKERS=2 pnpm check` passed at `dfed9911` with 2,315 tests
across five workspaces.

### Public results on local Convex

At `86ad025c`, with the [local binary](rehearsals.md#milestone-4-local-field-sizes)
`precompiled-2026-12-17-eff3605` selected in `FIELD_BACKEND`, the command
was `pnpm exec node scripts/field-size/run.mjs 17 2048 --browser --paced`.
Both fields used new SQLite instances, synthetic accounts and one observer.
Other local tests ran concurrently. The 17 registrations passed on the
first attempt. At 2,048 the initial burst took 154,362 ms and six writes
exhausted conflict retries. All six recovered serially in 401 ms.

The command exited 1 for those six conflicts. The four browser checks all
passed in Chromium 151.0.7922.34 at 360 × 740, in light and dark for both
fields. On the previous round, searching for the last entrant matched one
pairing. Switch to Standings, Tab through the panel, press Space on rank
one, then End and Enter. The last rank took one End press at both sizes.
The accessibility tree showed focus and expansion on that rank. Up, Tab,
Shift+Tab and Home checked exit, return and the first row's expansion.
The page fit horizontally. Both events completed through verified final
places and removed their local data. The sampled peaks were 20,388 and
211,588 KiB.

The field-size browser used the real public results component against
loopback. The layout and controlled player checks used simulated data.
Screen-reader speech, physical cutouts, live authentication, staff approval,
hosted load and release deployment remain unverified.

## Standings focus during a live cut, 2026-12-18

After integrating #117, `VITEST_MAX_WORKERS=2 pnpm check` passed 2,330 tests
at `6f3e0741`. A subsequent Chromium regression test simulated a top-eight
cut that added status lines above an expanded rank. At 360 × 740 the
focused last row in a 17-player public field ended at 796 px, beyond the
660 px boundary above the simulated footer. DOM focus alone missed this.

At `3c571bdf`, the same workspace command passed 2,357 tests. The
[controlled fixture](../scripts/standings-keyboard/run.mjs) passed in both
themes and both views with 17 and 2,048 players. It checked that the
expanded rank stayed clear of both bars after the cut and that a rewind
left the scroll position alone when focus was outside the list. At both
revisions, the 17 focused tests, the Chromium and WebKit layout checks and
the 17-player loopback rehearsal with `--browser` passed. Only the local
ports changed in the disposable runner copy (44781 and 44782). These runs
used simulated insets and did not test spoken output or physical devices.

## F20a fixed tables, isolated branch checks (2026-12-17)

On `feat/pilot-accessible-seating` at `fc68fb93`, `pnpm check` passed
(2,118 tests across five workspaces). The backend functions also loaded
on an anonymous local Convex instance with a dummy issuer. No shared
deployment or external delivery was used. The optional registration field
needs no reset.

- In-memory Convex tests exercised Swiss table displacement, break and
  re-pair, stale release, a later round and rewind. Bracket tests checked
  seed positions, opening byes, advancement and redraw. Incompatible
  requests rolled back, including on automatic publication. A deliberately
  inconsistent hold blocked print, release and completion.
- Web component tests exercised staff edits, conflict feedback and print
  previews by surname, by table and as slips on held and released data.
  Web and native player components displayed the same table in successive
  rounds after release. Player and public query checks found no request
  metadata. These component tests used simulated subscriptions.
- Still open for F20a: live multi-client checks, physical venue access,
  Letter/A4 paper and device announcements on iOS and Android. Follow the
  [fixed table checklist](pilot-device-checks.md#fixed-accessible-tables).

At `9ac4c6a1` on the same branch, the isolated local Convex load and
`pnpm check` passed again (2,120 tests). New regressions verified that a
reservation at 9999 leaves ordinary Swiss re-pairing numbers local to the
draw and that a held match with an entered result stays at its recorded
table during direct, displaced and manual pairing attempts. The physical
checks remain open.

At `1274bff0`, the local Convex load and `pnpm check` passed (2,126 tests).
The added checks covered held bracket edits, refusal of a malformed match,
Swiss to Top 4 and back through rewind, reinstatement, DQ, clearing a
request after cancellation, the roster menu, and the staff notice surviving
tab navigation. The reminder for restoring temporary changes lasts for the
open workspace. It does not follow staff across reloads or devices.
Live and physical checks above remain open.

At `6702fd52`, the local Convex load and `pnpm check` passed (2,128 tests).
The manual pairing dialog and tournament workspace kept conflict feedback
within the event. Refusals identify players by searchable roster tags.
Dismissing an error kept the restoration reminder. The clear-only dialog
and erasure after completion were covered. Hardware and live multi-client
checks remain open.

## F25 local Companion checks, 2026-12-17

On `feat/pilot-companion-review` at `44c775a3`, `pnpm check` passed all
2,177 tests. The targeted runs passed 54 shared, 54 backend, 42 web and
39 native tests. Fixed catalog fixtures covered declared and ordinary
copies, legality and size failures, unresolved names, changed declarations,
staff corrections, private originals and eligible shared lists. Web and
native used DOM-backed component tests.

An isolated anonymous Convex instance at `http://127.0.0.1:3210` loaded
the schema and functions with a placeholder issuer and no catalog. In a
free Modern event, a synthetic player submitted a Companion repeated under
Sideboard. The saved check counted one sideboard card and sent the list to
staff as unverified. A synthetic organizer cleared the declaration on
revision two. The organizer could inspect the original declaration and
paste. The player response omitted the original and correction reason.

No shared deployment, bulk refresh, authenticated browser or device run
was performed. Staff still verify the starting deck restriction manually.
The separate F24 pairing view was outside this check.

## Native tournament Checkout preparation, 2026-12-18

Local checks on `feat/pilot-native-checkout-return` at `9e03cb6e`, based
on `dev/pilot-readiness` at `67c47fb3`. `VITEST_MAX_WORKERS=2 pnpm check`
passed all 2,358 tests. Expo SDK 56 exported the iOS and Android bundles
offline with two workers and the build switch set to `sandbox`. Neither
bundle was installed or connected to a deployment.

- The targeted Convex checkout, refund and convention suites passed
  106 tests with synthetic records and a mocked Stripe gateway. Checks
  included unchanged default URLs, private entry, approval, a completed
  session racing a retry, withdrawal, duplicate delivery and viewer
  isolation. The native read returned paid without a confirmed seat both
  after a late cancellation with no refund and before a failed seat's
  full refund settled. Only the latter changed to refunded.
- The ten core tests and 14 web return and auth tests passed. Both app
  links rendered without a web sign-in. The 15 native DOM-backed tests
  covered dismissal, foreground and link ordering, duplicate and late
  returns, account and event changes, Back, retry and listener removal.
- A read-only comparison included Claim at `6f87334a`, registration fields
  at `68a70fa3`, invitations and waitlist at `13694d53`, native reconnect
  at `f424bbe9` and web outcome copy at `418f82e2`. No combined build was
  tested. Integration must preserve claim handling, intake answers, offer
  and revision checks, reconnect gating, and the separate web copy fixes.
  The web route fixtures will need search and shared status support.

Both [switches](payments.md#native-tournament-checkout) remain off by
default. No live provider, Stripe sandbox, wallet, signed delivery or
hardware exercise took place. The [physical checks](pilot-device-checks.md#native-tournament-checkout)
and current-release payment verification remain open.

## Combined native and web payment returns, 2026-12-18

On `feat/pilot-native-checkout-return`, merge `3d5a2e6daedbe95482580cb4631f700634f10ce4`
combined the prepared native branch at `5723d119` with the pinned web
payment copy at `418f82e2b11605de074e3bd4cf0d82f55cd854a0`. The fetched
`dev/pilot-readiness` base was already present at `67c47fb3`.

`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,370 tests and the dependency,
format, type and lint checks. The focused suites passed 163 tests with
the same worker limit.
The 24 web and 15 native component tests used the real shared payment
state mapping with synthetic query results. Ten core tests covered the
mapping and link validation. The four backend suites passed 114 tests
using in-memory Convex and a mocked Stripe gateway. Both tournament
return queries showed a partial refund when only fees had settled. The
native read changed to a full refund once the entry cost settled too.
Neither client promises a refund on a paid order without a confirmed seat
or attributes a partial refund to a particular component of the price.

This exercise covered only the payment copy dependency. Claim, registration
fields, invitations and waitlist, convention work and native reconnect
remain outside the combined revision. Native Checkout is still disabled
by default and restricted to sandbox use. No deployment, external delivery,
provider transaction, wallet, device run or new bundle export was part of
this verification. The [device and release gates](payments.md#native-tournament-checkout)
remain open.

## Organizer sidebar and player report focus, isolated web checks, 2026-12-18

On the merged base `768d0194`, opening the mobile sidebar or Report result
with Enter and dismissing with Escape left focus on the document body.
Both failures reproduced at 390×844 in light mode with each motion preference
in Chromium and WebKit. The report case also incremented the player's wins
before dismissal.

On `fix/pilot-dialog-focus` at `fb26bcbb`,
`pnpm --filter @paper-pairings/web test:layout --focus` exercised the route
tree at `http://layout.test` with in-memory fixtures and other hosts blocked.
Headless Chromium 151.0.7922.34 and WebKit 26.5 on macOS 27.2.1 ran at
390×844, 667×375 and 1440×900 in light and dark, with normal and reduced
motion preferences. All 24 combinations passed. The standard
`pnpm --filter @paper-pairings/web test:layout` run also passed in both
engines across 40 states, 11 viewport sizes and both themes.

- On `/admin`, Escape returned visible keyboard focus to the mobile header
  toggle. Space reopened the sheet. Navigation to Conventions followed by
  Escape, outside click, touch close, Control+B and a switch to desktop
  while open exercised the header and desktop toggles. The desktop rail
  kept focus through collapse and expansion.
- On `/tournaments/LOCAL/play`, keyboard editing changed the preview,
  Escape returned visible focus to Report result and reopening reset the
  draft. Browser Back with the dialog open focused the event page's main
  landmark. Pointer and emulated touch dismissal on both surfaces produced
  no keydown or editable-field focus. Chromium could still show its native
  focus ring after a sidebar tap.
- `VITEST_MAX_WORKERS=2 pnpm check` passed all 2,328 tests. The focused
  score, player controller and tournament progress suites passed 26 tests.
  A mocked 2–0 submission sent one report. Match replacement sent none.
  Both returned focus to Current match.

Chromium used Tab and Shift+Tab. Plain Tab skipped buttons in this WebKit
environment, so the WebKit run used Option+Tab and Option+Shift+Tab.
This checks browser focus behavior under both motion preferences. Physical
keyboard and touch behavior, soft keyboards, screen readers and the wider
section 10 audit remain open. No credentials, live writes or deployment
were involved.

## Combined web accessibility and focus checks, 2026-12-18

On `fix/pilot-web-accessibility` at `732972f3`, Escape restored focus to
the mobile sidebar trigger and Report result under both motion preferences.
The body-focus finding at `0b146fbf` predates the dialog fix. See the
[combined verification record](design/web-accessibility.md#combined-browser-verification)
for the exact inputs, browser coverage and manual checks still needed.
This was an isolated run with synthetic data.

At `18b59157` the same branch passed the expanded keyboard, dialog focus,
motion, layout and accessibility checks after integration with #129.
A follow-up at `62727c34` passed the 60 accessibility scans with additional
focus contrast checks. See the [current matrix and remaining risks](design/web-accessibility.md#current-matrix-and-remaining-contrast-risks)
for the revisions, unresolved checks and manual verification still needed.

## Web popup and tab checks, 2026-12-18

At `d64adacc4bf6d2ee1a35010bf0b9a404eee7420c` on
`test/pilot-popup-tab-audit`, Chromium passed 68 page scans and 60
open-popup scans with synthetic data. The [popup and tab guide](design/web-popup-tab-audit.md)
accounts for all 60 closed references and 64 contrast samples that axe
still reports as incomplete. All 81 focused tests, 24 separate dialog
focus cases and 1,760 layout combinations passed.
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,406 tests.
This local run leaves pilot hardware, voice input, screen readers and
deployment unverified.

## Native tournament Checkout with admission and charge reconciliation, 2026-12-18

Local revision `521683b4234340d58b27c3800b94c822324606d8` on
`feat/pilot-native-checkout-return` started from `2d2ac890`, including
the payment outcome fixes. Fetched dev `67c47fb3` was already present.
Merge `16cecb8e` included convention scheduling and its dependencies at
`8d3293aeff55522570ffcb6080f5e9de9f00a126`. Merge `a8c67ba2` then
included charge reconciliation at `18ff3c923b049c038a03df1e7ea53267fd390d1a`.

`VITEST_MAX_WORKERS=2 pnpm check` passed all 2,601 tests plus dependency,
format, type and lint checks.
The focused runs used the same worker limit and passed 905 tests.

- The 40 native and 419 core tests covered cold and warm returns, app
  foreground verification, HTTP viewer checks, lost responses, offer
  revisions, private answers, Claim, Back, retries, late links and listener
  disposal. The native tests used DOM fixtures and mocked browser events.
- The 269 backend tests used isolated Convex data and payment doubles.
  They covered admission, approval, invitations, offer expiry, convention
  conflicts, badge and tournament payments, refunds and payouts. Fee
  observations left both products' checkout data and quoted amounts
  unchanged. They created no refund or change to the native status read.
  A subsequent cancellation still used the original processing estimate.
- The 177 web tests covered the explicit app link, both products' return
  states, registration and the organizer payment view.
- Expo SDK 56 exported iOS and Android offline with two Metro workers,
  first with the build switch unset and then with `sandbox`. SHA-256
  prefixes for the iOS and Android Hermes bundles were `ed5771fdabd4`
  and `23431779d2da` by default, `4180484cf701` and `67cdc1e677a0`
  with the opt-in switch.

Native checkout remains disabled by default. No deployment, external
delivery, real provider, wallet or device was used. The
[isolated sandbox and physical checks](pilot-device-checks.md#native-tournament-checkout)
and release review remain open.

## Native checkout after pilot dev integration, 2026-12-18

On `feat/pilot-native-checkout-return`, merge `9bed774447f2c4e3084ade377bbd9cf873171ce0`
combined the earlier preparation at `f1414b07` with pilot dev at `bbf78aaf`
through #133. It retains the convention scheduling dependencies at
`8d3293ae` and the charge reconciliation history. This local verification
does not establish that every dependency has landed on dev.

- The merged accessibility fixtures initially selected the pairing print
  response on the standings screen. With the correct sheet, its light
  focus outline measured 2.46:1. The same focus style as the other print
  controls brought the outline to 6.07:1 in light and 8.36:1 in dark.
  The isolated Chromium 151.0.7922.34 accessibility run passed 104 page
  and 88 popup scans. Axe marked 140 closed references and 72 contrast
  samples incomplete. The [popup and tab checks](design/web-popup-tab-audit.md)
  exercised named controls and sampled rendered colors. The extra screens
  have separate limits from the baseline and timer cases.
- At `d11cb165b4c9bbe01746bf615d7a511efe7f1640`, 918 focused tests
  passed with two workers (50 native, 419 core, 271 backend and 178 web).
  A delayed Checkout response could previously launch the browser after
  withdrawal. Synthetic fixtures now cover withdrawal, a replacement order,
  a changed admission, payment and an event filling during retry. Other
  checks covered a confirmed seat without a purchase, a Custom Tab closed
  without backgrounding the app, the default web return URL and unchanged
  badge payments.
- At `dc2d1eefa227be4b300dd6a4678efe24f12b0a78`, the focused suites
  passed 922 tests with two workers (53 native, 419 core, 272 backend
  and 178 web). A new order observed while checking the account stopped
  the app action before send. If the web order reached the server first,
  the attempted app filing left the existing session and order untouched.
  A live update from the app's own filing after send still opened Checkout
  once. Mid-minute offer expiry removed payment actions from both screens
  and prevented a delayed handoff. The web route tests used TanStack
  search matching to check malformed and ordinary returns.
- At the same revision, `VITEST_MAX_WORKERS=2 pnpm check` passed
  dependency, formatting, type and lint checks and all 2,627 tests.
  This included 1,217 backend tests with the existing scale timeouts.
- Expo SDK 56 exported iOS and Android offline at `dc2d1eef` with one
  Metro worker and no dotenv file. SHA-256 prefixes for the iOS and
  Android Hermes bundles were `1302726a8098` and `d16ab8ef3b79` with the build
  switch unset, `9dd2cb49ff3e` and `aaf434f9faec` with `sandbox`.
  An earlier export that reused the default Metro cache still compiled
  the sandbox switch as false on iOS. The recorded runs used separate
  temporary directories. In the Hermes bytecode, `nativeCheckoutEnabled`
  returned false in both default bundles and true in both sandbox bundles.

Both native switches remain off by default. The app tests used DOM fixtures
and mocked browser events. No deployment, real provider, external delivery,
wallet or physical device was used. The [device and sandbox checks](pilot-device-checks.md#native-tournament-checkout)
remain open.

## Native checkout with updated convention scheduling, 2026-12-18

Local merge `d834848c3e2a6083a24c62d38c1eabb20956b952` on
`feat/pilot-native-checkout-return` combines checkout at `f267905d`
with the scheduling pin `1131ddc9163cab72419a9b0fd788efc985899b89`.
The merge retained the checkout request and reconnect tests alongside
the separate private intake, Claim and consent checks. The standings
fixture includes unranked entrants, alternating favorite ranks and the
standings print sheet for both ordinary and review routes.

- The focused runs passed 1,139 tests with two workers. They covered
  all 162 native tests, 450 core, 209 web and 318 backend tests. Cases
  included payment returns, reconnect after an empty standings release,
  retired offers, invitation revisions and private registration answers.
- Chromium 151 passed 120 page scans and 92 popup checks. Across 96 tab
  captures the lowest text contrast was 11.87:1 and the lowest tab focus
  contrast was 6.07:1. The [popup and tab audit](design/web-popup-tab-audit.md)
  reported no axe violations. Incomplete observations included 144 closed
  popup references, 72 tab contrast checks, 56 hidden focus checks and
  56 sidebar contrast checks behind dialogs. The audit separately exercised
  focus containment, popup return and rendered contrast.
- Chromium and WebKit passed layout checks for 42 states at 11 sizes in
  both themes.
  Both engines passed focus and motion checks in three sizes with
  standard and reduced motion. All eight Chromium standings keyboard
  cases passed for 17 and 2,048 players.
- Expo SDK 56 exported iOS and Android offline with one Metro worker,
  a fresh cache per mode and no dotenv file. The iOS and Android Hermes
  bundle SHA-256 prefixes were `18ed704c4b7f` and `c537562b1748` by
  default, `3bb266d7931f` and `87b6185d1951` with the sandbox switch.
  The compiled checkout switch returned false in both default bundles
  and true in both sandbox bundles.
- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
  and lint checks and all 2,647 tests with existing timeouts.

These local checks used in-memory browser routes, synthetic data and
mocked payments. Native checkout remains off by default. No deployment,
external delivery, real provider, wallet or physical device was used.
The [device and sandbox checks](pilot-device-checks.md#native-tournament-checkout)
remain open.

## Native checkout with scheduling through #141, 2026-12-18

Local merge `44180aae37ab95a32c578842f541e5a4e35b6e44` on
`feat/pilot-native-checkout-return` joined `3b291083` (including
`f267905d`) with scheduling at `b568fb04ef9b2e31cf522302d402312f924b1da5`.
Checkout checks the admission revision the account saw before Claim,
the expected open order and the current offer. The merged tests cover replay
after answer deletion for direct and approved filings.

Tested revision `ff2cbb5a36a01fd3cd4340c0d8d1e77b4bcd2ff6` changed the
same 39 paths relative to scheduling as the previous checkout preparation
relative to `1131ddc9`.

- New native tests reproduced untrimmed publisher IDs and a missed
  browser handoff when re-entry changed the admission revision before
  the HTTP response arrived. Registration and checkout now trim
  the publisher ID the same way.
  Only the first order observed after sending can match the response.
  A different order or a subsequent revision change blocks the handoff.
- With two workers, 1,214 focused tests passed (193 native, 455 core,
  219 web and 347 backend). The app action refused expired offers and
  expired invitation references before the scheduled cleanup ran.
  A fresh filing required the current revision and new answers. Retrying
  after erasure left those answers deleted. A registration-only staff
  enrollment could be claimed without creating a payment order.
- Chromium passed 120 page scans and 100 popup checks. The 96 tab
  captures measured minimum text contrast of 11.87:1 and minimum tab
  focus contrast of 6.07:1. The [accessibility audit](design/web-popup-tab-audit.md)
  reported no axe violations. Its incomplete checks included 160 closed
  popup references, 128 contrast observations and 56 hidden focus checks.
- Expo SDK 56 exported offline with one Metro worker and a fresh cache
  for each mode. The Hermes checkout function returned false in both
  default bundles (iOS and Android SHA-256 prefixes `000409cb9baa` and
  `405679747db7`) and true in both sandbox bundles (`f3934a532d27` and
  `958da7b745ee`).
- `VITEST_MAX_WORKERS=2 pnpm check` started at 17:35:17 Eastern and
  passed dependency, format, type and lint checks and all 2,752 tests
  in 178 files with the existing timeouts.

Local synthetic fixtures, in-memory browser routes and payment doubles
only. No device, real provider, external delivery or deployment was used.
Native checkout remains disabled by default. Physical device checks,
including an Android bank or password-manager app switch, wallet testing,
isolated provider verification and release review remain open.

## Native checkout with signed-out roster links, 2026-12-18

Local merge `95c7702dfedebd76b5b50e7335638421ac128c55` on
`feat/pilot-native-checkout-return` has parents
`aed50404c4ef1245b67539831356611e34cc6df0` and
`3a3789f3b8e21a2569c9d036c6cdeca8564cf340`. It preserves the
[roster checks](registration-only.md#signed-out-links-2026-12-18)
and the earlier checkout verification.

- All 967 focused tests passed with two workers (197 web, 125 native,
  393 core and 252 backend). The tournament route resolved the event
  format before any payment prompt. A visible roster redirected for
  ordinary web returns and both app outcomes with a verified, signed-out,
  pending or unverified viewer. No seat or order query ran in those cases.
- The signed-out private or missing event prompt stayed generic, including
  when a valid app link was available. The browser offered the link for
  success and cancellation without requiring a web login. Malformed returns
  followed the web flow. The ordinary tournament and badge paths continued
  to use the shared server-state dispatch.
- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
  and lint checks and all 2,780 tests in 178 files with existing timeouts.

These checks used rendered components, synthetic data, mocked authentication
and payment doubles. The native switches remain off by default. No live
browser, device, provider, external delivery or deployment was used. Device,
wallet and isolated provider verification remain open.

## Native checkout after scheduling #145, 2026-12-18

Merge `4c2d2c45` joined checkout at `aa617f50` with pilot dev at
`2b567f4f`, retaining `f267905d` and the roster and invitation revisions.
At `35da5b47f728ef5e91aff374a8e0941976820a22`, 1,256 focused tests
and all 2,781 tests in 178 files passed. Fresh offline Hermes bundles
returned false for default iOS and Android builds (SHA-256 prefixes
`e7a0991a80e8` and `2347f61bb37b`) and true for sandbox builds
(`86e6ea981375` and `80727ed05130`).

Chromium and WebKit passed the in-memory layout harness for 42 states
at 11 sizes in both themes. The standings fixture deliberately uses the
standings print sheet on both ordinary and review routes. In each engine,
round, phase, final and filtered round downloads matched the print rows
and expected CSV bytes. The 14 backend CSV tests passed.

Regression tests reproduced two gaps at that revision. An app filing
delivered after a web withdrawal reopened the entry, and joining from
a scan left the camera route under the payment screen. At
`9c17f27c7a49025742cf27bdd9a918888abaaf4f` the checks verified that
a delayed request cannot undo either of two withdrawals or restore old
answers. Scanned and typed joins placed the event above Home and below
payment in the simulated navigation stack. Tests also covered missing
account expectations, pending order reads and noncanonical links while
a browser is open.

- 1,263 focused tests passed with two workers (201 native, 456 core,
  219 web and 387 backend).
- Dependency, format, type and lint checks passed, along with all
  2,788 tests in 178 files.
- Offline Expo exports used one Metro worker and a fresh cache for each
  mode. The compiled switch returned false on iOS and Android by default
  (SHA-256 prefixes `cd3df4d50ccd` and `ab8eed6f9003`) and true in the sandbox
  builds (`0b68990a2333` and `98fe40090382`).

Both full runs used `VITEST_MAX_WORKERS=2 pnpm check` with the original
timeouts. All checks used local fixtures and payment doubles. No provider,
device, delivery or deployment was involved. Native checkout stays off by
default. Signed device builds, wallet and bank app switching, and an
isolated provider rehearsal remain [release gates](pilot-device-checks.md#native-tournament-checkout).

## Native checkout after staff withdrawal, 2026-12-18

At `3b08ff7a`, a delayed first filing could reopen a withdrawn staff
seat with no order or admission revision. The test created an unwanted
checkout session using the old answers. At
`8c225e116d5be94ff1a0bdc5795210df6a4b2dcc`, the same test rejected
the delayed filing after Claim and withdrawal. Re-enrolling the same
row and withdrawing again invalidated the first cancellation. Only
a fresh filing against the current cancellation opened checkout.

- Native component tests covered stale handoffs for the same staff row,
  a malformed link with an empty port and changes in capacity, lifecycle
  and badge eligibility. The existing join decision already removed both
  payment actions when admission was blocked.
- All 1,269 focused tests passed with two workers (206 native, 456 core,
  219 web and 388 backend). `VITEST_MAX_WORKERS=2 pnpm check` passed
  dependency, formatting, type and lint checks and all 2,794 tests in
  178 files with the original timeouts.
- Offline iOS and Android exports used the same native sources at
  `49bff517` and `8c225e11`. The compiled switch returned false
  by default (Hermes SHA-256 prefixes `8163a323c609` and `4593579854f6`)
  and true in sandbox builds (`1cc0426826d0` and `ee4b5ca0473c`).

These results used synthetic data, browser doubles and mocked payment
sessions. Native checkout remains off by default. No deployment, device,
wallet, external delivery or real provider was involved.

## Native checkout after a Guest collision and rewind, 2026-12-18

Local revision `81e9d30340512ef4a3f859301eb673fc310c6902` covered a
cancelled Guest left behind when the account had a conflicting entry in
another event. Only the matching viewer received the cancellation
comparison. A second withdrawal invalidated the earlier value and a
reviewed filing reused the Guest row. Neither the registration ID nor
the comparison value appeared in the return links.

- A rewind retired an offer before its future deadline and before the
  scheduled sweep. Join removed payment actions in default and sandbox
  builds. Cold returns to visible rosters went to the event before sign-in
  or payment reads. Hidden and missing events shared a generic sign-in.
- During the first focused run, the scheduled refund finished before the
  capacity-race test observed its pending state. The test now controls
  the scheduler and still checks both player views before and after the
  explicit refund worker run.
- The repeat focused run passed 1,276 tests (212 native, 456 core,
  219 web and 389 backend). `VITEST_MAX_WORKERS=2 pnpm check` passed
  dependency, formatting, type and lint checks and all 2,801 tests in
  178 files with unchanged timeouts.
- Fresh offline iOS and Android exports compiled the switch to false
  by default (Hermes SHA-256 prefixes `4a300c16ed1c` and `a65063f2e695`)
  and true for sandbox builds (`16c8ba1941ec` and `9db667af6108`).

These checks used local fixtures, simulated navigation and payment doubles.
Native checkout remains off by default. Device, wallet, Android app switch
and isolated provider checks remain open. No deployment or delivery occurred.

## F24 phone handoff, local rehearsal (2026-12-19)

At `d51334a247d9` the [judge handoff](deck-check-rehearsal.md#phone-handoff-and-reconnect-2026-12-19)
passed in touch-emulated Chromium and WebKit against disposable loopback
Convex. The unchanged desktop Chromium check, 61 focused backend tests
and 44 focused web tests passed. On the same application code,
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,874 workspace tests and
six budget tests with the original timeouts. Physical equipment and venue
connectivity remain untested.

## Expo 58 dependency checks, 2026-12-20

Local branch `upgrade/pilot-expo-58` from `8b5456d5`, Node 24.24.0 and
pnpm 11.9.0. The live check used `node scripts/advisories/check.mjs`
with the reviewed public package names and no exceptions.

| Revision                             | Locked versions | Critical | High | Moderate | Low |
| ------------------------------------ | --------------: | -------: | ---: | -------: | --: |
| `8b5456d5` before upgrades           |           1,744 |        0 |    2 |       21 |   1 |
| `3991ba7b` 14 in-range upgrades      |           1,747 |        0 |    2 |       18 |   1 |
| `788c037c` Expo 57 and shadcn 4.24.1 |           1,572 |        0 |    1 |       10 |   0 |
| `95cdf9cd` Expo 58.1.4               |           1,583 |        0 |    0 |        9 |   0 |
| `455ffb1e` transitive fixes          |           1,605 |        0 |    0 |        0 |   0 |

The first two rows came from the isolated upgrade review on the same
lockfiles. Expo 57 removed [Zod 3](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
Expo Router 58.1.1 removed the query-string path to
[decode-uri-component](https://github.com/advisories/GHSA-qr28-fpjm-wq7f).
Only Zod 4.6.7 remained. The final live check exited 0. The offline
input review, singleton guard and Expo version check passed. The ESLint
9 peer warning from @eslint/js 10 predates the upgrade.

At `95cdf9cd`, `VITEST_MAX_WORKERS=2 pnpm check` passed dependency,
format, type and lint checks, 2,881 Vitest tests and 15 Node tests.
`pnpm check:performance` passed all seven web routes and
both native exports. Excluding Sentry's web replay and feedback packages
kept Hermes under the original limits, with 9,012,299 bytes on iOS and
9,099,426 on Android. Metro warned about Sentry probing an unavailable
internal Expo Router store. Verify route attribution during the hosted
Sentry rehearsal. No events were sent.

A separate frozen install with synthetic settings and a loopback Convex
origin generated fresh native projects. The iOS arm64 simulator Debug
build passed without signing on Xcode 27.3, including ClerkExpo 1.2.0
without the old Swift patch. Gradle built an arm64 Android debug APK
with JDK 17, temporary SDK Platform 37.0 and Build Tools 37.0.0 alongside
36.0.0. The generated Android project retained the one-shot mutation
interceptor. Neither app was launched. Rebuild development clients from
SDK 56 or 57 and verify sign-in and account recovery on both platforms.

Chromium and WebKit passed keyboard focus and motion checks at three
widths with both themes and motion preferences. Layout passed for 42
states at 11 sizes in both themes on each engine. These checks used
local fixtures. No shared services were deployed.

### Remaining moderate findings resolved

The live check at `455ffb1e` found no advisories across 1,605 locked
versions. The nine previous findings covered eight advisories because
`semver` appeared in two affected ranges. The reviewed public package
names lost `cssesc` and `@package-json/types` and gained no new names.
The exception list stayed empty.

| Package                   | Previous → installed            | Findings                                                                                                                                                                                                                            |
| ------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `glob`                    | 13.0.6 → 14.0.9                 | [Cancellation](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [unbounded ignore expansion](https://github.com/advisories/GHSA-qxr8-q827-836c), [missed absolute exclusions](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) |
| `minimatch`               | 10.2.6 → 11.0.19                | [Resource exhaustion](https://github.com/advisories/GHSA-g3hv-75wg-m249), [incorrect literal matching](https://github.com/advisories/GHSA-c859-jr93-m5j4)                                                                           |
| `semver`                  | 6.3.1 → 6.3.2 and 7.8.5 → 7.8.6 | [Excessive CPU use when parsing ranges](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)                                                                                                                                          |
| `terser`                  | 5.48.0 → 5.51.4                 | [Source text exposed through source maps](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)                                                                                                                                        |
| `postcss-selector-parser` | 6.0.10 → 6.1.6                  | [Excessive CPU use when parsing selectors](https://github.com/advisories/GHSA-rj75-hqrm-r3gf)                                                                                                                                       |

The [overrides](../pnpm-workspace.yaml) target Tailwind Typography,
Sentry's bundler plugins, Expo Fingerprint and typescript-estree. Remove
each override once its parent installs a patched release independently.
Updating `eslint-plugin-import-x` from 4.16.2 to 4.20.4 within TanStack's
range fixed its import of the removed `minimatch.makeRe` API.

At `455ffb1e`, `VITEST_MAX_WORKERS=2 pnpm check` passed dependency,
format, type and lint checks, 2,881 Vitest tests and 15 Node tests.
Expo's version check passed. Chromium and WebKit passed all 42 layout
states at 11 sizes in both themes using `node e2e-layout/run.mjs`
after the pnpm launcher stalled during setup in the temporary checkout.

A clean offline frozen install passed Expo fingerprinting and
`pnpm check:performance` for all seven web routes and both native exports.
Local fixtures checked file inclusion and exclusion with both installed
Sentry bundler plugins, Tailwind selector parsing and Terser output without
embedded source text. The previous Sentry Router warning remained. No
source maps were uploaded. Native binaries were not rebuilt in this pass.

## Android startup crash, root cause and cold starts on Expo 58, 2026-12-27

react-native-screens 4.26.2 caused the intermittent `mqt_v_js` SIGSEGV in
the [Maestro record](#android-font-changes-and-maestro). `main` picked up
the upstream fix when Expo 58 (#173, merged to `main` in #174) moved it to
4.31.0, so no patch is carried here.

### Cause, traced 2026-12-13 on Expo 56

This investigation ran on the branch of #77, which was closed unmerged
at `0a9b7c82`. It used the Pixel 8 emulator (Android 16, API 36, arm64).

`ScreensModule.initialize()` runs on the JS thread, adds a lifecycle
listener and calls `setupFabric()`. If the React context is already
resumed, React Native also posts `onHostResume()` to the UI thread,
which calls `setupFabric()` too. Both threads then reached
`NativeProxy::nativeAddMutationsListener`, which checked and assigned
`screenRemovalListener_` without a lock. One assignment could free the
listener that the other thread was copying into Fabric's delegate list.
The next mount called through the freed object in
`MountingCoordinator::pullTransaction`.

- Both tombstones from the original run showed a live control block for
  `RNSScreenRemovalListener` paired with a pointer to a different, freed
  allocation. Four crashes reproduced without instrumentation matched.
- A build instrumented to hold both callers until they met logged calls
  from the main thread and `mqt_v_js` on all 6 starts. One start
  registered a mismatched pointer and crashed at the same frame.
- Opening Metro from the development launcher with the camera denied
  crashed 2 of 20 starts. Reinstalling before each launcher start crashed
  0 of 12. Opening the Metro link at launch crashed 0 of 25.
- The #77 flow caught the unpatched build in one of two runs.

[Upstream #4413](https://github.com/software-mansion/react-native-screens/pull/4413)
fixed this in 4.28.0 with an install lock and one process-lifetime
listener. A backport of it to 4.26.2 passed 40 launcher starts and 12
forced meetings without a crash.

#77 also returned early if a resume arrived after the proxy was
invalidated. Upstream has no such check in native code. A crash there was
only reproduced in a standalone C++ simulation. In React Native 0.88.2,
reload clears the instance and stops the JS thread before invalidating
modules, and `setupFabric()` returns early once the instance is gone. A
late install would have to stall between that check and the native call,
so I judged it too unlikely to justify a patch.

### Cold starts on 4.31.0

I built an arm64 debug client from `24227329` with Expo 58.1.4, React
Native 0.88.2 and JDK 17 (APK SHA-256 prefix `148c53a3f04ebd0a`). It ran
signed out on the Android 16 emulator (`BE2A.250530.026.D1`) with Metro
on port 8081. I ran Maestro directly, so nothing was seeded.

The #77 version of the flow failed on its second start. Expo 58's launcher
reopened the last bundle by itself and never showed the server list.
`26-android-cold-start` now clears the app's data before each start.
It then passed all ten starts in 2m 43s. Maestro recorded ten launcher
checks, ten Metro links and twenty home checks. Android logged a new
process for each start, and its crash buffer was empty.

**Remaining risk.** At the old rate of about 1 crash in 10 starts, ten
clean starts would happen by chance about 35% of the time. That rate came
from the camera-denied loop, and the reinstall loop never crashed. The
rate with cleared data is unknown, so this flow may be less sensitive.
The upstream source is the stronger evidence. Release builds and physical
hardware remain untested. The flow was not run against 4.26.2 after this
change.

## Clerk TanStack Start 1.8 on web, 2026-12-29

Branch `t3/upgrade-clerk-web-1x` at `6847093d`, Node 26.13.1 and pnpm
11.9.0 on macOS. The web app moved from `@clerk/tanstack-react-start`
0.29.13 to 1.8.1 and its theme from `@clerk/themes` to `@clerk/ui` 1.48.0.
The lockfile now resolves one Clerk generation. The live advisory check
listed the same findings as `main`.

Headless Chromium ran a local production build and Vite dev against the
Convex development deployment and the Clerk development instance, signed in
with a test ticket. The browser loaded clerk-js 6.50.6. The same probe on
`5ca5667a` in Vite dev, with clerk-js 5.128.3, supplied the comparison.

| Scenario                                    | Before                                        | After                                           |
| ------------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| Sign-in, reload and sign-out on `/settings` | Passed                                        | Passed                                          |
| Server response for `/settings`             | Carried the user until sign-out               | Same                                            |
| `/sign-in` widget in light and dark         | Themed                                        | Same apart from small spacing and badge changes |
| `/sign-up` widget in light                  | Rendered                                      | Rendered                                        |
| Forced `getToken` while offline             | `null` at once                                | `ClerkOfflineError` after about 15 seconds      |
| Ten seconds offline across a token refresh  | Not run                                       | Stayed signed in                                |
| About 85 to 100 seconds offline             | Page read as signed out, even after reconnect | Same                                            |

The last row is an existing gap on web, and shorter outages can hit it.
Convex drops the viewer when a refresh returns no token, and nothing
restarts the handshake when the connection returns. Before, any refresh
attempted offline was enough. Now the browser must also stay offline for
Clerk's retries, about 15 seconds. Settings then offers sign-in although
the Clerk session is live. A page load recovers. Native has its own
[recovery](native-reconnect.md).

`organizer-happy-path` and `invite-links` stopped in `createTestTournament`
because the "Name" label now matches two controls. `organizer-happy-path`
failed the same way on `5ca5667a`. The Clerk ticket setup before them passed.

Not checked: Google OAuth, `/sign-up` in dark mode, a hosted deployment,
production Clerk keys, session tokens with the `convex` audience and
sign-in on a native build.

### Merged with main at `f8d31cdc`, 2026-12-30

The merge kept main's newer TanStack Start, `srvx` and Sentry with Clerk
1.8.1. A local production build without Sentry settings ran in headless
Chromium against the same development services. Ticket sign-in, the server
response for `/settings`, reloads and sign-out passed. Ten seconds offline
stayed signed in, and 75 seconds offline still needed a reload. `/sign-in`
and `/sign-up` rendered themed in light and dark. The organizer already had
a player name, so the new name dialog did not open. The live advisory check
found nothing across 1,596 locked versions.

## Dependency re-audit after #174 and #175, 2026-12-29

This covers main at `242273298f741f18e0bcd9500a0981e80a8ef4f7` and the
lockfile fix `464e524d63bc679a7b8908f892cdc06e4aab2be9` on
`t3/re-audit-production-and-tooling`. No exceptions were applied.
Every run used Node 24.24.0, pnpm 11.9.0 and the existing
[checker](dependency-advisories.md). Each covered 1,610 locked versions.

| Run (UTC)          | Where                                                                                 | Revision   | Critical | High | Moderate | Low | Exit |
| ------------------ | ------------------------------------------------------------------------------------- | ---------- | -------: | ---: | -------: | --: | ---: |
| 21 December, 19:52 | Hosted, [scheduled](https://github.com/jayXYZ/tournament-os/actions/runs/50885204080) | `ae3f389e` |        0 |    0 |        0 |   0 |    0 |
| 28 December, 20:57 | Hosted, [scheduled](https://github.com/jayXYZ/tournament-os/actions/runs/52384008389) | `24227329` |        0 |    1 |        0 |   2 |    1 |
| 29 December, 05:08 | Local                                                                                 | `24227329` |        0 |    3 |        2 |   3 |    1 |
| 29 December, 05:09 | Local, fixed lockfile                                                                 | `464e524d` |        0 |    0 |        0 |   0 |    0 |

The first three runs read the same lockfile (Git blob `3ae2efa5`), which
#175 did not change. The registry's answers changed. All seven `node-forge`
notices entered GitHub's database on 28 December, four of them after that
day's run. New notices can take time to reach the audit. GitHub reviewed the `parse5`
notice 22 minutes before the 21 December run, which did not report it.
The fixed lockfile is blob `1a7ccf73`. A
[manual hosted run](https://github.com/jayXYZ/tournament-os/actions/runs/52455448123)
on it was still queued when this was written.

### Findings and fix

- **`parse5` 8.0.1, dev-only.** [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84)
  lets two consecutive low surrogates crash the parser. It arrives through
  `jsdom`, which only the test suites use. Updated to 8.1.1, which
  requires `entities` 9.0.0 (previously 8.1.0).
- **`node-forge` 1.4.5, labelled production.** The highs are
  [GHSA-9qhm-wq3j-j774](https://github.com/advisories/GHSA-9qhm-wq3j-j774) in
  `forge.http` host checks and [GHSA-q5xr-2c22-5qfr](https://github.com/advisories/GHSA-q5xr-2c22-5qfr)
  in base64 and PEM decoding. Two moderate and three low notices cover the
  same release. The only paths are Expo CLI and its code-signing package,
  which run on developer and build machines. Neither calls `forge.http`.
  The decoding flaw lets an altered certificate keep a valid signature.
  Neither calls `verifyCertificateChain()`, the main path in the notice.
  The code-signing package does call `certificate.verify()` on
  certificates that can come from PEM, so avoid untrusted ones on
  1.4.5. Updated to 1.5.0, which fixes all seven.
- **Follow-up for `node-forge` 1.6.0.** The maintainers list three moderate
  notices that still affect 1.5.0, in [RSA-KEM](https://github.com/digitalbazaar/forge/security/advisories/GHSA-pfg3-2pqj-6j84),
  [Ed25519](https://github.com/digitalbazaar/forge/security/advisories/GHSA-v3vf-h8hh-9hjq)
  and [TLS sessions](https://github.com/digitalbazaar/forge/security/advisories/GHSA-77vm-jqgc-x9wh).
  The audit did not report them yet. Neither Expo package calls those APIs.
  Release 1.6.0 fixes them but was under pnpm's one-day minimum age.

The parents already accept these versions, so no manifest, override or
fingerprint changed. The lockfile diff touches only these three packages.
`pnpm update` also moved Babel and Node type packages, so I edited the
entries with the registry's integrity hashes. `pnpm install --lockfile-only`
left the result unchanged and a frozen install passed.

### Local checks on the fixed lockfile

- `VITEST_MAX_WORKERS=2 pnpm check` passed at `57e13355`, which only adds
  documentation. It ran 2,901 Vitest tests and 15 Node tests.
- A local fixture generated an Expo signing certificate, reloaded it from
  PEM, signed a buffer and verified it with Node's crypto. It also issued
  a certificate from a CSR and refused a mismatched key. The same fixture
  parsed consecutive low surrogates with `parse5` and `jsdom`.
- `pnpm perf:native` exported both platforms within budget, with Hermes
  bundles of 9,018,693 bytes on iOS and 9,105,681 on Android.
- `pnpm perf:web` built the app, then **failed** its entry CSS budget at
  196,122 bytes against 195,000. The [hosted run on main](https://github.com/jayXYZ/tournament-os/actions/runs/52114219953)
  failed at the same size after #175, before this fix. The budget is
  unchanged here. All seven SSR routes passed in a temporary copy of the
  script with a higher CSS limit.

`expo install --check` asks for five newer Expo patches, already tracked in
[#178](https://github.com/jayXYZ/tournament-os/issues/178). They are not
part of this fix. No native binary, signing service or deployment was tested.
The weekly job has not yet passed on main with the new lockfile. This audit
is not a release approval.

## `ws` advisory fix, 2026-12-30

This covers the overrides on `t3/fix-ws-advisories`, rebased onto main at
`ef8dafd41a5ed2879a59f21c4c7ff759de8ace44`. No exceptions were applied.
Every run was local, with Node 24.24.0, pnpm 11.9.0 and the existing
[checker](dependency-advisories.md) or the same `pnpm audit` request. The
heading uses the US Eastern date.

| Run (UTC)          | Lockfile                       | Locked versions | Critical | High | Moderate | Low | Exit |
| ------------------ | ------------------------------ | --------------: | -------: | ---: | -------: | --: | ---: |
| 31 December, 00:25 | main at `45f3108c`, `c9c4ee39` |           1,583 |        0 |    2 |        1 |   0 |    1 |
| 31 December, 03:39 | main at `ef8dafd4`, `5963827c` |           1,597 |        0 |    4 |        1 |   1 |    1 |
| 31 December, 03:39 | fixed, `9bb22dda`              |           1,596 |        0 |    0 |        1 |   1 |    0 |

GitHub published the first two `ws` notices after 21:10 UTC on 30 December
and two more at 00:19 and 00:23 UTC on the 31st. The 00:25 run did not
report that second pair yet.

### Findings and fix

`ws` 8.23.1, labelled production, had four high findings. In each, one peer
can take down or stall the other.

| Notice                                                                   | Effect                                         | Fixed in |
| ------------------------------------------------------------------------ | ---------------------------------------------- | -------- |
| [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234) | Small fragments retain large buffers           | 8.23.2   |
| [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr) | Timed frames throw an uncaught `TypeError`     | 8.23.2   |
| [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w) | Decompression continues past the payload limit | 8.23.4   |
| [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) | Many tiny chunks block the event loop          | 8.23.4   |

Convex and viem pin 8.23.1 exactly, including in their latest releases
(1.52.0 and 2.58.18), so a lockfile update could not fix this. Two
[overrides](../pnpm-workspace.yaml) move them to 8.23.4, which Expo CLI
already used. `isows` follows viem. React Native keeps 7.5.16, which has
all four fixes. The lockfile diff touches only `ws` entries and the override
list. No public package name changed, so the fingerprint stayed the same.

`glob` 14.0.9 has a moderate and a low finding, both still open. The only
path is Sentry's bundler plugins, which run at build time.
[GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq)
needs `includeChildMatches: false` and
[GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3)
mainly affects custom ignore objects. The plugins use neither. They are
fixed in 15.0.5 and 15.0.14. Plugins 11 ask for `^14.0.6`, and plugins 10
ask for `^13.0.6` and get 14 from an existing override, so clearing both
takes a major upgrade.

### Copies the audit cannot see

Some packages compile `ws` into their own files, where neither the audit nor
an override reaches. Convex 1.52.0 includes 8.23.1 in its Node
`ConvexClient`, but only as a fallback when there is no global `WebSocket`.
Node 24 has one, so nothing in this repository uses that copy. Only the
[field-size helper](../scripts/field-size/local.mjs), the rehearsals built on
it and one test open that client, all on loopback addresses. The web server
loads the same Convex entry point but uses only its HTTP client. Convex's CLI
loads the installed `ws`, so the override covers it.

Vitest, Playwright, Nitro's `crossws` and the standalone build of
`react-devtools-core` also include copies without any of the four fixes. A
local build with the Vercel preset and dummy keys put no `ws` code in the
server function, and nothing here loads the standalone devtools. Only new
releases can replace these copies, so check for them when updating those
packages.

### Local checks on the fixed lockfile

- A loopback fixture adapted from the `TypeError` notice reproduced the
  uncaught error on 8.23.1. The 8.23.4 copies installed for Convex, viem and
  `isows` did not throw it, and each echoed a normal message. The other
  three notices were not reproduced.
- The [reconnect relay](../scripts/native-reconnect.mjs), which runs on
  Convex's installed `ws`, passed live data to a Node `ConvexClient`. The
  client reconnected after a forced drop and got a new value. No phone was
  used.
- The steps of `pnpm check` passed, run side by side with
  `VITEST_MAX_WORKERS=2` for tests. They ran 3,587 Vitest tests and 51
  Node tests.
- `pnpm perf:web` built the app within budget and served all eight routes.
- `pnpm perf:native` exported both platforms within budget, with Hermes
  bundles of 9,261,046 bytes on iOS and 9,358,886 on Android.
- The [Milestone 2 runner](../scripts/pilot/run.mjs) passed against the local
  Convex backend `precompiled-2026-12-17-eff3605`, with headless Chromium.

No native binary or deployment was tested. The weekly job has not run on
main with this lockfile.

## TestFlight beta backend, 2026-12-29

Deployed the backend at `242273298f741f18e0bcd9500a0981e80a8ef4f7` to
[dev/testflight](https://dashboard.convex.dev/t/jayxyz/paper-pairings/outgoing-corgi-286)
at `https://outgoing-corgi-286.convex.cloud`. This separate, non-default
development deployment uses the existing development Clerk issuer.
It has no Stripe, email or push provider credentials. The workspace backend
type check passed separately after Convex could not locate the hoisted
TypeScript binary. The subsequent push installed the rate limiter and
exposed 305 function definitions.

Read-only checks found no users, organizations, registrations or tournaments.
A signed-out request for `users:viewerSubject` returned null. The manual
card refresh published `scryfall-1798582007020-b31e25dfe92a3a44` with
all six format counts present.

On `t3/native-app-beta-distribution` with the local [TestFlight configuration](testflight.md),
an iOS export using the EAS preview environment and the testflight profile's
push setting contained the beta URL and development Clerk publishable key.
Neither of the existing Convex deployment URLs appeared in the Hermes bundle.
There was no signed build or device in this check. Apple signing, real
sign-in, account recovery and the [pilot device checks](pilot-device-checks.md)
remain open.

## Signed iOS beta 0.1.0 (1), 2026-12-29 Eastern

[EAS build ad516198-3868-4537-8c5a-4a4fe52b3b44](https://expo.dev/accounts/raegash/projects/paper-pairings-native/builds/ad516198-3868-4537-8c5a-4a4fe52b3b44)
finished with store distribution on the `testflight` profile. It used
`242273298f741f18e0bcd9500a0981e80a8ef4f7` plus local release configuration
on `t3/native-app-beta-distribution`. The IPA SHA-256 was
`6f95e269e45770ca76c68f787b001541011ba75456df39477da66d41aca2bf9a`.
Expo Doctor flagged five available SDK patch updates. The archive completed
with the checked-out versions.

Local signature verification passed. The bundle ID was `com.paperpairings.app`,
minimum iOS was 17.0, and the signed entitlements matched the embedded profile
for Sign in with Apple, production APNs and disabled debugging. The Hermes
bundle contained the isolated beta URL and the development Clerk publishable
key. The personal dev and production Convex URLs were absent.

This check ended at the signed archive. The build leaves the encryption
declaration to App Store Connect. Installation, authentication and recovery
on a physical phone remain open in the [pilot checks](pilot-device-checks.md).

## TestFlight upload of 0.1.0 (1), 2026-12-30 Eastern

Uploaded the signed IPA from the 29 December verification to
[Paper Pairings in App Store Connect](https://appstoreconnect.apple.com/apps/6853895634/testflight/ios)
with Xcode's local `altool`. The file matched the recorded SHA-256 before
upload. Apple accepted the 36,746,788-byte package under delivery ID
`0b82d167-948d-44cb-b1b0-a3380b262482`. No App Store Connect key went to Expo.

App Store Connect finished processing with state `VALID`. Both internal and
external testing showed `MISSING_EXPORT_COMPLIANCE`. The new **Internal Testing**
group had manual distribution, zero testers and zero assigned builds.
No invitations went out during upload.

## TestFlight internal invitation for 0.1.0 (1), 2026-12-30 Eastern

After the account holder saved the export compliance answer, Apple cleared
the hold. The **Internal Testing** group has manual distribution and one
assigned build, 0.1.0 (1). App Store Connect reported `IN_BETA_TESTING`
and showed the account holder as the only tester, with email status
`INVITED`. External testing remained at `READY_FOR_BETA_SUBMISSION`.
Invitation acceptance, installation and the [physical device checks](pilot-device-checks.md)
remain unverified.

## Full-field transitions without full-table patches, 2027-01-02

On `t3/perf-2-2048-player-competitive-snapshots`, based on `ab8b17a4d`,
replacing a round's standings writes a new snapshot and moves one pointer.
The old rows are deleted afterwards in batches. The organizer board reads
up to 32 tally rows in place of every match, plus up to 32 seating rows while
a Swiss round is held. Round lists load in parts.

**Setup.** The [field-size runner](rehearsals.md#milestone-4-local-field-sizes)
played the same 2,048-player events on both revisions with
`precompiled-2026-12-21-26984c6`, Node 26.13.1 and
`--metrics --paced`, once each with `--late`, `--dq`, `--bracket-first` and no
probe. The base needed three attempts at `--dq`. One timed out in the client
and one hit Convex's one-second function limit, both under load. Other work
kept the machine busy, so timings are not comparable and are left out.
Queries and bytes do not depend on load. The limits are 4,096 queries and
16 MiB read. The "after" column was measured at `082a4f8e3`, before review
fixes. Approval was measured after them, with `--late --review-standings` on
both revisions. The same run put the late rewind at 1,150 queries and pairing
a round at 120, against 70 on the base. The extra queries are the tally and
seating rows each round now keeps. The cut to 1,025 came from a separate
script, also after the fixes.

| Transaction at 2,048 players      | Queries before | Queries after | MB read before | MB read after |
| --------------------------------- | -------------: | ------------: | -------------: | ------------: |
| Rewind round 3 after a late entry |          3,147 |         1,133 |            8.7 |           5.7 |
| Recomplete a bracket round        |          2,632 |         1,097 |            4.4 |           2.4 |
| Admit a late player               |          2,129 |            84 |            6.1 |           3.5 |
| Rewind a bracket round            |          2,121 |         1,642 |            2.7 |           2.0 |
| Disqualify a player               |          2,124 |            97 |            2.8 |           2.1 |
| Approve reviewed standings        |          2,114 |            84 |            3.5 |           2.7 |
| Recomplete a Swiss round          |          2,120 |            74 |            6.1 |           3.5 |
| Rewind a held round 3             |          1,096 |         1,130 |            4.1 |           4.9 |
| Cut to Top 8                      |          2,111 |         2,116 |            3.8 |           3.4 |
| Rewind the cut                    |          2,119 |         2,125 |            3.3 |           3.0 |
| Cut to 1,025, with 1,023 byes     |          2,117 |         2,165 |            3.8 |           3.6 |
| Rewind that cut                   |   not measured |         2,171 |   not measured |           2.6 |

The cut and its rewind still patch every registration they eliminate or
restore, in one transaction. A separate script measured two paths the runner
does not reach. Undoing a 1,024-player draft took 1,089 queries before and 65
after. Importing 100 late players into 256 took 436 before and 181 after, and
still 181 into 1,024.

`reads.mjs 2048 --metrics` measured what one change makes a client read again.
One match slice is 60 KB and 197 documents, against 929 KB and 3,077 for the
whole round. One chunk of staff standings is 238 KB, against 1.9 MB for the
whole table.

None of the result waves of 1,024 mutations, eight at a time, lost a write to
a conflict, so the sharded tallies held up. `registerSelf` did exhaust its
retries 100 to 187 times per event on this revision and 6 to 14 times on the
base. This branch does not touch that path, and the two ran under different
load. Two side-by-side runs at 512 players lost 19 and 18 sign-ups on the base
and 15 and 13 on this revision. Side by side at 2,048 the base lost 1 and this
revision 3. The runner recovered them serially and exits
nonzero whenever that happens.

**JavaScript time was not measured.** Convex allows a function one second.
Under load, `advance` and `getPublicMatches` both logged warnings close to it
at 2,048 players, and neither failed. One run of the separate script on this
revision did fail on the limit while it set up or simulated a 512-player
round. The log does not name the function. The base came within 75 ms of the
limit simulating the same round, and later runs at 256 and 1,024 passed. Check
`advance` and `getPublicMatches` on the hosted deployment before a full-size
event.

`--automatic-third --delay-cleanup` at 2,048 held 4,096 standings rows, 32
histories and 2 snapshots from two rewinds. `--late --delay-cleanup` held 4,095
rows, 32 histories and 2 snapshots from one. All of them were gone after the
delay. Of the first run's 1,024 concurrent concessions, 15 exhausted their retries and
were recovered serially.

Headless Chromium passed the public results at 512 players, where a round
loads in four parts.

**Reset older pre-production databases.** Rounds, matches, draft seats and
standings all have new required fields.
