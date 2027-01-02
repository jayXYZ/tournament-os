# Event rehearsals

Use the [roadmap](../TODO.md#next-priorities) to choose an exercise.
Record each run in [delivery status](delivery-status.md#recording-the-next-verification).
The [pilot checklist](pilot-device-checks.md) covers phones and physical printing.

## Swiss pairing review

Until verification on the pilot build, turn off **Publish pairings
automatically** before starting play. This affects new rounds. Assign a
scorekeeper to review each Swiss round while held, including the first
round after a phase change and any replacement after rewind.

1. Check that everyone eligible when the round was generated appears once.
   Exclude late entrants from the draw and field count for each round
   they missed. A replacement round after rewind includes them if active.
   For an odd field, check the bye against every earlier Swiss bye.
   Use the tournament's seeded tiebreak order in round one and the previous
   standings thereafter. The lowest-ranked player without a bye gets it,
   or the lowest-ranked player once everyone has received one.
2. Compare unordered pairs with all prior Swiss rounds, including earlier
   phases. Flag repeats and any uncertainty in the review record. A
   wider score gap can be necessary to avoid a repeat. Manual pairing edits
   override automatic matching, so repeat the review after edits.
3. Keep the round held if the history, build or minimum is uncertain.
   Resolve avoidable repeats with held pairing edits. If the current
   automatic draw appears wrong, save the build and anonymized histories
   for investigation. Do not infer that a repeat is forced from the absence
   of a simple swap. Escalate unresolved cases to the head judge before
   release. Completing a held round also publishes it.
4. Record the event, round, build, reviewer, bye, repeated pairs, edits
   and release decision in the rehearsal notes. Explain why the repeat
   count is minimal. Other optimal draws may repeat different pairs.
   Replace superseded printouts. Publish only the reviewed draw.

The [automatic matcher](../packages/backend/convex/model/pairing.ts)
fixes the bye, then finds a maximum matching of fresh opponents across
all score groups. With `n` remaining players and a maximum of `m` fresh
matches, at least `n/2 - m` tables must repeat. Pairing the unmatched
players attains that bound. Proximity swaps preserve it. There is no
search cutoff or partial result to flag. A failed generation rolls back
the round and publication together. This guarantee applies to the
generated draw with its original field and history. See the [local checks and limits](delivery-status.md#swiss-rematch-avoidance-2026-12-17).

## Repeated competitive drops

In **Registrations**, choose **Reinstate player** only after checking the
player's latest decision. If the dialog closes or the entry changes,
check again with the player before reopening it. A competitive drop keeps
the seat. Reinstating preserves results, missed rounds and any elimination.
A withdrawal releases the seat and follows the admission rules instead.

Rehearse between Swiss rounds with two organization members and a player.
Have the player drop. Leave the first organizer's confirmation open while
the second reinstates the player. Have the player drop again. The original
confirmation should close even if the first organizer reconnects after
both changes. A queued confirmation from the first drop must fail. Check
that the player stays dropped, the journal shows only one reinstatement
and the next draw excludes them. With the player's agreement, open a fresh
confirmation and check eligibility for the following round.

Deploy the web and backend changes together. Older clients must reload
before they can confirm a competitive reinstatement.

### Local evidence for repeated drops, 2026-12-19

On `dev/pilot-readiness` at `d351bf02d2ec3be4011dd69440e9d21446ac5aa0`,
the stale request succeeded with both a running and a fixed clock. The
web dialog stayed open across consecutive dropped snapshots of one admission.

On `8a0061321c6a5acb0b43ef8943cc94b2702d8540` with Node 24.22.3,
490 tests in 20 backend suites and all 22 organizer drop dialog tests
passed. The backend rejected stale and missing reviews, preserved the
confirmed seat and dropped count, and recorded only successful decisions.
It excluded the player from the next draw and included them after a fresh
reinstatement. With an unchanged clock and pairing, old staff and player
drop requests also failed after reinstatement. The web test dismissed the
old dialog without a write and submitted the latest version after reopening.

The first workspace check exposed an overview test still submitting only
the registration ID. After updating that fixture on `52cebf3f`, 42 tests in
the overview, drop and waitlist suites passed.

These checks used synthetic data in convex-test and the real roster
component in jsdom with mocked Convex hooks. They did not exercise a live
browser connection, deployment, device or payment provider.

## Standings review

1. Before play, open **Settings → Publication → Release standings**, choose
   **After staff review** and save. Check the standings audience separately.
   Leave **After each round** selected for automatic publication.
2. Complete a round. In **Standings**, select the latest completed round.
   The table and print preview are staff copies. Use **Review standings**
   to check ranks and tiebreakers. Check **Unranked profile records** for
   disqualified players. Their records can appear on eligible profiles
   after the event closes. Keep unreleased printouts at the staff desk.
   Tab from the preview into the ranked list. Press End to reach the last
   rank. If the preview includes unranked records, Tab to their heading
   and press End again to see the last record before moving to the footer.
   Press Escape and verify focus returns to **Review standings**. Reopen
   the dialog. If another organizer releases this table first, the old
   confirmation should be disabled. Closing it should focus the release
   status when the review button is gone.
3. Choose **Release standings**. Check the event page and a registered
   player's Standings tab. Continue play independently of approval.
   A drop or a cut after the round changes neither table, so it leaves
   nothing to release. Only the staff table shows who dropped or was cut.
   Move an unscored table in a held draw. Releasing standings must keep
   that assignment hidden and leave published tables locked.
4. Recheck after a correction, late entry or rewind. Close stale previews
   and review again. Replace old paper copies. Cancellation closes release.
5. After completing the tournament, use **Review standings → Release final
   standings**. Check the champion where applicable and compare a player's
   profile record with the final table.

## Standings CSV

Organization owners, admins and staff can export from the web workspace.
The private CSV lists real names first. Keep it with authorized organizers.
Use **Print** for copies to post or share.

1. [Import synthetic entrants](entrant-import.md), complete Swiss and
   release standings if review is enabled. Approve any round you need
   to export before the next round completes. In **Standings → Export CSV**,
   check **Through round N** or choose the completed Swiss phase.
   Confirm the event, phase, tournament-wide round and player count.
2. Choose **Download CSV**. Keep this copy for Swiss prizes. Compare
   ranks and player numbers with **Print** before further changes.
   Search, sorting and pagination do not limit either output. When
   changes are held, print reflects staff results and the CSV keeps
   the last release for that round. Only the latest completed round can
   be approved again. An older approved file can still list someone
   disqualified later. Check current rulings before awarding prizes.
   Automatic exports and printouts reflect later disqualifications.
3. Complete the event and release final standings. Download **Final
   standings** separately. Check the winner and all ranked entrants,
   including drops and those who missed the cut. Use the supplied rank
   for prizes. Rounded percentages cannot reproduce every tiebreak.
4. After a rewind or a changed release, discard obsolete files and
   review the new selection. Use **Retry preview** after a failed check.
   Reopen **Export CSV** to refresh the available choices. Cancellation
   preserves prior releases and disables final export.

Import as UTF-8 in your spreadsheet application to preserve names.
Treat the downloaded names as participant data. Keep the prize sheet
with authorized staff. The [column reference](plans/features/F2-standings-csv.md#snapshot-and-columns)
describes name redaction, number formats and formula protection.

For a local rehearsal with Python 3 and Playwright Chromium and WebKit
installed, run the following from the repository root.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web exec node e2e-layout/standings-csv.mjs
```

The script replays synthetic Convex test results in the web route,
parses the browser downloads and compares their bytes with files built
independently from the print query. It removes its temporary files.

## Milestone 2 rehearsal

Use one merged build, a free best-of-three Swiss event with a cut, Owner,
Admin, two Staff accounts and separate players. Use test identities and
a second organization for access checks.

1. Leave room under capacity. Admit a late guest during a held round.
   Compare the printed pairings before and after. Verify the guest's
   losses and check that players cannot see the held round.
2. Publish. Answer a rules question at the table without touching the app.
   Have Staff grant time from Pairings. Compare the adjusted deadline in
   Pairings and Player View. Confirm no score or conduct record was created.
3. Issue a formal warning from Pairings and review it in Registrations.
   Flag an empty table with a missing score. Verify completion waits, then
   enter the recovered score. At another table record a no-show, correct
   the result and check participation separately. Verify the late guest
   plays the next round.
4. Simulate loss of active membership with a penalty form and private history
   open. Use an isolated test fixture while the staff UI only revokes pending
   invitations. Check direct links, stale submissions and continued player
   access. Verify a staff member from another organization cannot read the case.
5. Rewind an untouched round, pair again and check for stale table flags.
   Exercise a double loss in Swiss and a DQ after the cut. Compare the final
   standings, printout, bracket and staff history with the saved round records.

Record the revision, environment, browsers, expected and observed outcomes
and gaps in [delivery status](delivery-status.md). Omit private notes,
player data and credentials.

### Combined local rehearsal

Use the [runner](../scripts/pilot/run.mjs) from the repository root with
installed workspace dependencies, Playwright Chromium, Python 3, Poppler
`pdftotext` and an existing local Convex binary. Use two unused consecutive
loopback ports. The web origin `127.0.0.1:49723` is fulfilled in memory
by Playwright. No web server or environment file is needed. Keep separate
from field-size probes and run one copy at a time. [CI](ci.md) runs this, the
[weekly event](weekly-venues.md) and the
[player decklists](pilot-player-decks.md) on every pull request.

```sh
git rev-parse HEAD
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49721 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/run.mjs
```

Use the exit status and both cleanup messages. The runner uses the
[field-size isolation helper](../scripts/field-size/local.mjs) twice.
It copies backend sources without crons, creates fresh instance keys and
installs only the local test issuer and [fixture](../scripts/pilot/fixture.ts)
in each temporary project. Leave provider credentials and delivery
configuration unset. The web entry bundles the route tree and CSS with
local Clerk and Start adapters. It does not run hosted login or SSR.
The synthetic tokens expire after 30 minutes. Restart the run with
fresh identities if a pause takes it past that limit.
The app can revoke pending invitations only. To simulate losing active
access, the temporary fixture deletes Staff B's membership in the event
organization and leaves the sibling organization alone.

1. Run the free 17-entry Standard exercise. The scorekeeper checks the
   field, prior pairs and lowest eligible bye before every Swiss release,
   including edits and replacements. A repeat fails this specific
   zero-repeat fixture. Use the manual procedure above on other fields.
   Assign one person to discard superseded sheets at the venue. The runner
   compares extracted PDF rows in memory and retains no print files.
   During the odd replacement draw it takes the spectator context
   offline and closes its existing sync socket. Check the disconnected
   state before and after publication, then require a new connection
   and the correct bye on the same page.
2. Run the two four-player A1/A6 events using the same
   [browser steps](../apps/web/e2e/two-staff.ts) as the hosted spec.
   Authenticated setup and the independent audit read use local clients.
   Then play both [adjudication cases](../apps/web/e2e/adjudication.ts)
   from published pairings in separate one-round four-guest events.
   Compare the awards, correction, participation and DQ against the
   visible journal, roster and placements.
3. After teardown, regenerate the 17-entry field from scratch. Replay
   the saved results and participation decisions, checking each draw
   before publication. The [calculator](../scripts/pilot/ranks.py)
   consumes only entry order, round records and DQ exclusion. It derives
   the late loss for entry 17 and keeps nonqualifiers in Swiss order.
   This checks competitive reconstruction. It cannot restore a database.

Record the application SHA separately from the verification changes,
the binary, browser and event codes, and the reviewed draws, corrections
and limits. Each `scores` row gives table (0 for bye), lower and higher
entry numbers, their game wins and drawn games. The first round-one ledger
is superseded. See the [worked example](delivery-status.md#combined-local-rehearsal-2026-12-18).
Keep credentials, raw logs and private history out of the record.

To compare two successful runs, filter their local logs to the numbered
draw reviews, score ledgers and final standings. This includes discarded
draws and the replay. Event codes and browser timings vary between runs.
For example, in Bash or zsh with `before` and `after` set to the log paths,
check that both filters produce rows and inspect any differences.

```sh
rows='^(scores |review [0-9]|[0-9]+ [a-zA-Z]+.*#)'
diff -u <(grep -E "$rows" "$before") <(grep -E "$rows" "$after")
```

### Repeating the first pairing release

Use a fresh free Standard event with eight confirmed synthetic players,
three fixed Swiss rounds, a cut to four and automatic publication off.
Use independent Owner and Admin clients and a player without staff access.
Function names below are relative to `api.tournaments`.
See the [local measurements and setup](delivery-status.md#first-pairing-release-on-loopback-2026-12-18).

1. Have Owner start round 1. In `rounds.listRoundPairings`, find tables 2
   and 1 by number. Save both match IDs and both pairs of registration IDs.
   Choose a player seated at 2 and record the opponent's displayed name.
   Keep the staff answers separate from the player app.
2. Open `/tournaments/{publicCode}/play` as that player. Wait for both
   “Round 1 pairings pending” in **Current match** and `pairings_pending`
   from the page's live `player.getMyCurrentMatch`. Keep the
   same page and subscription open through publication.
3. Have Admin call `rounds.changeTable` from 2 to 1 using the source match,
   the expected occupant at 1 and the managed round's `pairingRevision`
   (default 0) as `expectedRevision`. Check both matches
   moved intact. For a control, skip the edit in a fresh event and verify
   the original seats. Before and after this step, check the player query
   and page reveal neither table nor opponent. As the player, check empty
   `player.getMyMatchHistory` and refusal from `rounds.getPairingsBoard`.
   Require `publicResults.getPublicMatches` with the public code and held
   round ID to return an object with `round: null` and `matches: []`.
4. Start timing just before requesting Owner's `rounds.publishPairings`.
   Record the acknowledgment, first live match and first visible assignment
   separately against the same 4.5-second deadline. Require the original
   match and opponent IDs and table 1 (control 2). In **Current match**,
   compare the visible card title's two lines with the exact table and
   `vs {opponent}`. On timeout, save the last query state and card text
   before navigating. A fresh load cannot verify the live transition.

### Repeating the live access check

Use the [local run and score ledger](delivery-status.md#milestone-2-on-the-merged-pilot-branch-2026-12-18)
for a worked example. Start with empty disposable storage on loopback.
Keep the normal Convex authorization checks and use separate synthetic
identities. Keep delivery, monitoring, traces and request logging off.

1. Give one staff member a player seat in the event and active Staff
   membership in both organizations. Give a different account Staff
   membership only in the second organization. Confirm the grants with
   `organizations.listMine`. Use a separate player as the warning subject.
2. Leave the warning visible in Registrations. In a second window for the
   same staff member, open a DQ review from Pairings without submitting.
   Check that `tournaments.conduct.session` is live. Retain the original
   `tournaments.adjudication.preview` review token, subject, match and decision
   for the stale write check. Compare `tournaments.player.getMyCurrentMatch`
   before and after.
3. In the disposable backend copy only, run a temporary `internalMutation`
   from the local fixture client. Resolve the synthetic user by token
   identifier. Check the event organization, find its membership by
   organization and user ID, verify active Staff status and delete just
   that row with `ctx.db.delete`. The [in-memory fixture](../packages/backend/convex/conduct.convex.spec.ts)
   demonstrates the same removal in convex-test. Leave both windows
   connected. A reload, sign-out or revoked invitation cannot establish
   that the open views clear on their own.
4. Check the original windows before opening direct links. Expect
   `tournaments.lifecycle.getManagedTournament` and `tournaments.conduct.session`
   to return null and `tournaments.conduct.history` to deny both accounts.
   As the removed staff member, submit the saved decision through
   `tournaments.conduct.record` and separately through
   `tournaments.adjudication.record`. Require an authorization refusal
   for each. A validation error or stale score alone cannot establish
   that access was denied.
5. Compare the saved result, registration status, conduct entries and read
   counts before an authorized reviewer opens history again. Confirm the
   second organization and the original player seat still work. Dispose of
   the fixture and its keys.

## Milestone 3 rehearsal

Hold, release, retry and rewind a round. Check who sees each assignment
and when. Compare server responses, screens and provider receipts to catch
early or duplicate delivery. See [outbox capture](outbox.md#rehearse-without-sending)
and [invitation email](invitation-email.md#rehearsal) for setup.

Run the [backend scenario](../packages/backend/convex/deliveryRehearsal.convex.spec.ts)
with `pnpm --filter @paper-pairings/backend test deliveryRehearsal`.
It uses synthetic accounts, an offline catalog and a fake clock. It
steps through the outbox by hand. Check screens, actual scheduler
timing and provider delivery separately.

Then run the [local rehearsal](../scripts/outbox/rehearse.mjs). It plays
the same event on a disposable loopback backend with the ordinary
scheduler, signed test accounts and live Chromium pages, and captures all
mail and push. A second event covers a lost response, an operator retry
and cancelling a later held round. It takes under a minute. It needs Node 24,
Playwright Chromium, Poppler `pdftotext`, two free consecutive ports and
a local Convex binary.

```sh
git rev-parse HEAD
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49871 pnpm exec node scripts/outbox/rehearse.mjs
```

Require a zero exit status and the cleanup message. See the
[latest record](delivery-status.md#milestone-3-local-capture-through-175-2026-12-29)
for the expected outcomes and what it leaves unverified.

### Set up one identified build

- Record the revision, deployment, web build, iOS and Android builds, time
  zone and test clock. Use an isolated environment, synthetic accounts and
  a capture adapter that can pause work, fail a request before acceptance,
  lose a response after acceptance and replay a receipt. Use only controlled
  inboxes and devices for the separate provider check.
- Open registration for a free, public, two-round Swiss event. Enable
  Standard decklist collection. Use four players A–D, a signed-out spectator
  and a signed-in non-entrant E. Have Staff operate the round and Admin
  observe. Invite D by email. Let E try the forwarded link before D signs
  in. E gets no invitation grant or seat. Register A–D. Verify one
  invitation to D and no automatic registration emails.
- Limit pairings to registered players. Leave all other publication defaults
  in place. Submit three legal lists and record one paper exception.
  Have A resubmit before play and verify only the replacement remains.
  With round one held, verify A cannot edit but Staff can make a correction.
- Enable in-app notices for A–D. Enable push and reminders for A and B only.
  A has two devices with one selected. Set the reminder offset
  to two minutes.

### Exercise the live event

| Step         | Action                                                                                                                                                                                              | Expected evidence                                                                                                                                                                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Hold      | Start the event. Print backup pairings and result slips. Open the event page, Player View, history and a direct round link.                                                                         | Staff can read and print. A–D see pending pairings. A and B each get one tournament start push. No payload, link or response outside management identifies a table, opponent or held match.                                                        |
| 2. Release   | Leave C on Standings and D on Match. Publish twice. Fail B's first pairing push before acceptance. Reconnect A and allow the retry.                                                                 | C sees one toast. Let it fade and find the table on Match. D's match updates in place. Only A's preferred device and B receive a push, B after two attempts. No replay on reconnect. Spectators see no matches. No pairing emails.                 |
| 3. Remind    | Five minutes after publication, start the clock. Extend A's match five minutes. Have staff enter the other score from a slip. Move to two minutes after the base deadline, then five minutes later. | No second pairing alert or early reminder. At the adjusted due time only push-enabled players seated at A's table receive one reminder each. Have A report and verify the action clears for both players. Replay the job and check no second send. |
| 4. Advance   | Complete round one. Generate round two and leave it held.                                                                                                                                           | Players and spectators can still see round-one standings. Decklists remain private. No second-round pairing notice leaves the outbox. Player history contains only the released round.                                                             |
| 5. Interrupt | Release round two. Let A's push succeed and retain its link. Force a definite transient failure for B and pause retries. Start the clock and flag an empty table. Enter no results.                 | A can open the correct match. B's attempt is retryable. The ghost table remains outstanding without a reminder. Save the round and match references for comparison.                                                                                |
| 6. Rewind    | Rewind round two, then resume workers, replay its fan-out and advance beyond the old reminder deadline. Open A's old link.                                                                          | Round one reopens. B's retry and old reminders are suppressed. A's link cannot open a report form for the deleted match. No second acceptance for A. Old flags disappear. There is no completed round left to show in standings.                   |
| 7. Replace   | Correct a round-one result, complete it again and generate a replacement round two. Check standings while the new round is held, then publish.                                                      | Everyone sees corrected round-one standings. The replacement has fresh IDs even where table numbers repeat. Only after release do A and B each receive one new assignment. No one inherits an old alert, score draft or ghost flag.                |
| 8. Finish    | Report all remaining matches and close the round. Check that lists are still private, then complete the tournament. Compare the public page and participant history.                                | Public final ranks agree with staff. Pairings remain participant-only. Three lists appear automatically, including the corrected list. The paper exception stays private. No pending reminder can dispatch.                                        |

### Prove failure handling

- On a separate run lose the response after provider acceptance. Replay
  the receipt twice. Verify one acceptance and reconciliation, or parked
  work pending evidence. Repeat with a permanent invalid token. Retire
  that version only. Cancel with pairings held. Verify the event shows
  cancellation, pending alerts stop and no lists or matches are released.
  Check the mail capture for the whole run. Only D's invitation should appear.
- Repeat a release with physical iOS and Android devices and a controlled
  inbox. Confirm foreground and cold-start behavior, sign-out and the
  actual destination. Record simulated checks separately. Provider acceptance
  alone cannot establish device receipt.

### Pass criteria

Record expected and observed recipients per channel, attempt and acceptance
counts, suppression reasons, timings and discrepancies in
[delivery status](delivery-status.md). Use aliases and redacted
evidence. Omit addresses, tokens, invitation URLs and private content.
Any premature disclosure, wrong recipient, duplicate acceptance, stale
action or missing required notice fails the exercise. Identify untested
paths explicitly and repeat failed steps on the fixed build.

## Milestone 4 local field sizes

Run from the repository root on macOS or Linux with the workspace dependencies
installed. Use a local Convex binary with the `keygen admin-key` command and
the workspace Playwright Chromium build. Leave loopback ports 43781 and
43782 free. For example, with the binary used for the December run:

```sh
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
pnpm exec node scripts/field-size/run.mjs 17 128 --browser --metrics
pnpm exec node scripts/field-size/run.mjs 512 2048 --browser --metrics --paced
pnpm exec node scripts/field-size/run.mjs 2048 17 --bracket-first --paced --metrics
pnpm exec node scripts/field-size/run.mjs 2048 --review-standings --paced --metrics
pnpm exec node scripts/field-size/run.mjs 2048 17 --review-standings --bracket-first --paced --metrics
```

The [runner](../scripts/field-size/run.mjs) accepts only those four sizes
(default all). Set `FIELD_PORT` to choose another free pair of consecutive
loopback ports, starting at that number. Each size gets a new SQLite instance, random credentials,
an isolated home and no crons, service keys, payment setup or delivery
routes. It verifies the instance name before installing the local copy,
samples disposable disk usage once a second, stops above 1 GiB and removes
its own instance and executor files on normal exit. A hard kill bypasses
cleanup. Check for an orphaned instance and its temporary directories
before restarting. Never point a load test at a shared backend.

Existing pre-production deployments need a **database reset**
before installation. Match seats now require a round ID and registrations
with earlier [facts](outbox.md) lack the new version counter.

- Each free public event starts empty. Distinct synthetic accounts register
  in waves of eight. Eight HTTP clients sharing one organizer enter separate
  2–0 results, one mutation per table. One anonymous WebSocket observes
  held and released matches. The tournament assigns its own seed. Local
  admin impersonation exercises application permissions without testing
  token issuance or JWT verification.
- The runner checks field and table coverage, one fixed table, prior
  opponents, bye order (including a local read of initial tiebreaks), scores,
  standings, access refusals, held Swiss rewind, top eight, cut rewind and
  regeneration. It plays out the bracket, verifies the champion and compares
  public and staff placements. A write conflict gets one serial retry. A read-limit
  refusal on held rewind or cut triggers rollback checks. Both conditions
  leave a nonzero exit even when later steps succeed.
- `--bracket-first` runs a separate single-elimination probe. After scoring
  the opener, it advances, rewinds the untouched second round, verifies
  that all entrants are active and public standings are empty, then checks
  that recompletion and regeneration reproduce the same placements and draw.
  It stops there and skips the Swiss, browser and final-placement checks.
- `--review-standings` enables manual approval. Compare public and player
  standings against the last approved preview across rewind and recompletion.
  Reject the earlier token on replacement. In Swiss, approve the round
  behind a held Top 8 cut. Publishing the regenerated pairings must leave
  that table unchanged with nothing to approve. Approve the final table
  later. In a bracket opener, require a fresh release after
  recompletion even when the order is unchanged. At 17 players, check that
  the 15 byes and one match winner all advance in both releases.
- Add `--serial-registration` to isolate the standings workflow from
  concurrent registration conflicts. This control registers one entrant at
  a time and keeps the same scoring waves. Report it separately from the
  default eight-client run.
- Times are client milliseconds. Bursts report first-pass wall time, nearest
  rank p95 of individual calls and failure count. Recovery is separate.
  Publication ends when the mutation returns and the observer has the new
  round. Live tail measures the remaining wait after scoring until all
  results appear, sampled every 5 ms. Neither measures browser paint.
- `--metrics` adds a final `ctx.meta.getTransactionMetrics()` log to the
  disposable advance, completion, standings release and rewind adapters. `--paced` separates
  heavy operations by four seconds outside the measurements. Omit it to
  exercise the local write throttle. Registration and scoring waves run
  at the same concurrency either way.
- `--browser` mounts the web public results component and app styles in
  fresh headless Chromium against that instance at 360 × 740 in light and
  dark themes. It checks keyboard round navigation, name search, horizontal
  fit and the accessibility tree. Tab into the first standing, expand with
  Space, jump to the last rank with End and expand with Enter. Move up one
  rank, Tab out, return with Shift+Tab and press Home. The first standing
  should still be expanded. See the [standings checks](design/README.md#public-and-player-standings)
  for controlled updates and player navigation. Repeat with assistive
  technology and real devices before relying on this workflow at an event.

### Registration bursts

Use the same loopback setup to measure registration without a tournament.
Run one command at a time.

```sh
pnpm exec node scripts/field-size/registration.mjs 17 128 512 2048
pnpm exec node scripts/field-size/registration.mjs 2048 --width 1
pnpm exec node scripts/field-size/registration.mjs 2048 --accounts --stagger 50
pnpm exec node scripts/field-size/registration.mjs 2048 --accounts --socket
```

- `--width` sets how many players submit together (1 to 16, default 8).
  `--stagger` spaces them by up to 1,000 ms within each group.
  `--accounts` creates every account first, as signing in does.
  `--socket` gives each player a WebSocket client like the web app's. The
  default sends one HTTP request each, as native registration does.
- The [probe](../scripts/field-size/registration.mjs) reads the instance's
  function log, so it also counts conflicts that Convex retried without
  telling the client. A repeated line, a gap in a request's attempts or a
  mismatch with the errors and disconnects clients saw fails the run.
  Absorbed conflicts missing directly before a success would go unnoticed.
- It checks the seat count, roster and confirmation events before retrying
  anything. It then retries failures one at a time, matches each account to
  its seat and races eight requests for one freed seat.
- An exhausted conflict or any other socket reconnect always exits 1, even
  when the client or the serial retry recovers. A failed roster check also
  exits 1 and prints an error.
- Compare with the [December 29 results](registration-bursts.md).

### Subscribers, late rounds, Draft and decklists

Four more probes use the same isolated instance. They default to 2,048
players. Run one at a time on a quiet machine, and start with the small size
after changing one.

```sh
pnpm exec node scripts/field-size/fanout.mjs --size 128 --players 8 --spectators 8 --results 16
pnpm exec node scripts/field-size/fanout.mjs
pnpm exec node scripts/field-size/late-rounds.mjs --size 17 --rounds 5
pnpm exec node scripts/field-size/late-rounds.mjs --rounds 16
pnpm exec node scripts/field-size/draft.mjs --size 16
pnpm exec node scripts/field-size/draft.mjs
pnpm exec node scripts/field-size/decklists.mjs --size 16
pnpm exec node scripts/field-size/decklists.mjs
```

- [Fan-out](../scripts/field-size/fanout.mjs) opens one WebSocket per watcher
  (64 players on wide screens, 64 visitors and two staff by default), each with the
  [queries its page holds](../scripts/field-size/watchers.mjs). Record that
  list again when a page gains or loses a live query. The probe publishes a
  round, enters results, starts, pauses and resumes the timer, completes the
  round and releases its standings. For each write it reports how many queries
  reran, what they read and how long the watchers it affects waited. A watcher
  that never shows the new state fails the run. `--results` takes a multiple
  of eight, because results are entered eight at a time.
- [Late rounds](../scripts/field-size/late-rounds.mjs) plays up to 16 Swiss
  rounds with simulated results. Every round must seat the whole field, and
  each stored history must list all its player's opponents. Fields over four times the round
  count must have no repeat opponent. Before the last round it rewinds,
  completes and pairs again.
- [Draft](../scripts/field-size/draft.mjs) seats 256 pods, undoes the draft,
  seats it again in the same order, starts deck building and plays the three
  pod rounds. Every pairing must stay inside its pod.
- [Decklists](../scripts/field-size/decklists.mjs) registers the field, then
  submits a different 75-card list for each player, `--width` at a time, while
  an organizer watches who is missing. It then opens the review and loads
  every page. The catalog is made up but has 32,000 cards, and is staged and
  published in batches like a real import.
- Costs come from the instance's function log and, except for fan-out, from
  `ctx.meta.getTransactionMetrics()` in the disposable copy. Bytes, documents
  and calls repeat from run to run, except in bursts, where Convex merges
  reruns differently each time. Times depend on what else the machine is
  doing, so each probe prints the load average.
- A call stopped with **maximum duration: 1s** ran out of processor time, which
  a busy machine can cause on its own. Repeat on a quiet one before treating it
  as a regression.
- **Closest limit** is the transaction limit a call used the largest share of.
- Compare with the [January 2 results](performance.md#large-fields-on-2027-01-02).

`testing.generateTestRoundResults` scores 256 matches per transaction and
schedules the rest. Wait for the last result before completing the round.
`advanceTestRound` still scores and completes in one transaction, so it cannot
advance a round of 1,024 open matches.

### Swiss recovery under roster changes

Use one recovery flag per run. Only the bracket probe continues into
elimination. Run sizes and probes sequentially on the same loopback
setup as above. Keep the eight-client waves and the four-second pauses
for the large field.

```sh
for probe in --dq --late --automatic --automatic-third; do
  pnpm exec node scripts/field-size/run.mjs 17 "$probe" --metrics
  pnpm exec node scripts/field-size/run.mjs 2048 "$probe" --metrics --paced --delay-cleanup
done
```

- `--dq` disqualifies the round-two leader during held round three.
  `--late` starts one seat short with four Swiss rounds planned. Staff
  preview and admit a guest while round three is held. Check that the
  guest misses three rounds before rewind, keeps two losses afterward
  and plays in the replacement. Both probes reopen and complete round
  two again, then regenerate round three. Each changes one continuing
  player's account name during the hold. Check the new name on promoted
  standings and replacement pairings, the old name on the earlier draws
  and refusal of the discarded round's release confirmation.
- `--automatic` has one entrant per table drop with a reviewed self-drop
  token. Concessions and any bye complete round one. Rewind held round
  two and then round one without recompleting. The event must return
  to Upcoming, registration still closed, with the drops intact and empty histories.
- `--automatic-third` plays two rounds before the concessions. Rewind
  round four and then round three. Check the first round's promoted
  standings, including an account rename while the old snapshot is waiting
  for removal. Only the staff table should show the drops. Both checked
  histories should end with round two.
- The oracle uses the disposable registration tiebreaks, opponents,
  byes and known 2–0 results through at most three rounds. It checks every
  staff and public rank. Metrics also cover adjudication and admission.
- Add `--review-standings` to any recovery probe to check both reader
  feeds before each approval, after rewind and after cleanup. During a
  roster change the live table follows the oracle and readers keep the
  approved ranks and records with current names. With
  `--automatic-third`, release the first three rounds. Each rewind must
  revoke the reopened round's approval. Readers return to round two and
  then round one, unchanged by the later drops. Renaming a player must update
  that first release even while two invalid snapshots remain. Cleanup
  must leave the earlier approval intact. When a probe recompletes a round,
  the old approval token must fail before a fresh release.
- Above 512 confirmed players, both formats remove the round and
  two-player matches immediately. A draw with more than 1,024 matches
  also retires all its byes by removing their round. Each scheduled
  mutation deletes up to 512 seats, 512 automatic revisions and 512 bye
  matches by immutable ID.
- At every size, completing, rewinding or restacking a round points it at
  new standings or at none. The replaced rows drain separately in batches
  of 512. Undoing a draft lets go of its seats the same way.
  `--delay-cleanup` changes only the disposable schedules of
  `cleanupRewoundRows` and `drainStandings` from zero to 30 seconds. Draft
  seats keep their normal schedule. It checks that the removed rounds' rows
  and every standings version a rewind replaced or retired still exist after
  regeneration or the second rewind, verifies their removal and rechecks
  replacement seats.
  Omit the flag to exercise normal scheduling.
- Check scheduled job failures separately. A permanently failed batch
  leaves its rows hidden but still stored. Tournament deletion finds retired
  standings by tournament. It follows surviving rounds and matches for the
  rest and cannot reclaim the seats, revisions or byes of a removed round.

Record failures separately from recovered runs. Include the revision, local
binary, timings and untested paths in [delivery status](delivery-status.md).

### Bracket concessions and manual Swiss byes

Use the same loopback setup. The full fields register serially to reduce
contention, then score and drop in waves of eight. At 17 the bracket
has only one contested table. Use the [128-player control and full-field
results](concurrent-drops.md) to check concurrent drops. Omit
`--review-standings` to check automatic standings publication.

```sh
for probe in --bracket-drops --manual-byes; do
  pnpm exec node scripts/field-size/run.mjs 17 "$probe" --metrics --review-standings
  pnpm exec node scripts/field-size/run.mjs 2048 "$probe" --metrics --review-standings --serial-registration --paced --delay-cleanup
done
```

- `--bracket-drops` sends the full field into elimination after two Swiss
  rounds without a cut. One self-drop per contested table finishes the
  opener. All results are automatic, so both the held second bracket
  round and the reopened opener can be rewound. In review mode, approve
  rounds one and three and hold round two. Both rewinds must show the
  first approval. Check that drops survive, a rename reaches that approval,
  the old round-two preview fails after recompletion and the new bracket
  seats only continuing players. Add `--serial-drops` to the full-field
  command for a separate control with one self-drop at a time. Record
  any concurrent failures separately.
- `--manual-byes` follows `--late` with one change. Before admitting the
  guest, break each two-player table in held round three and assign
  both players byes. Run those edits serially because they update the same
  pairing revision. The automatic bye selection rule does not constrain
  manual awards to unpaired, eligible players. The guest misses the round
  and cannot receive a bye. Verify that the old match ID is unusable,
  the guest enters the redraw and only fresh approval changes the
  previously approved standings.
- For both probes, check the new draw before cleanup, then confirm the
  retired rows drain to zero without changing the replacement.

### Standings names and match-player reads

Use the same local binary and isolation precautions as the field-size run.
Choose two free consecutive loopback ports with `FIELD_PORT` (the first
port, default 43781). Monitor CPU and free disk space,
run one size at a time and leave other local instances alone.

```sh
FIELD_PORT=45161 pnpm exec node scripts/field-size/reads.mjs 16 --metrics
FIELD_PORT=45161 pnpm exec node scripts/field-size/reads.mjs 2048 --metrics
```

The [read probe](../scripts/field-size/reads.mjs) uses serial synthetic
registrations and played scores. It completes two Swiss rounds, holds the
third, changes an account name and rewinds. At capacity it pauses four
seconds between heavy operations. Check that both standings views promote
round one with the new name and the reopened round's event-page matches
retain the paired name. It also reads one slice of each round and one chunk
of staff standings. Their counts should stay flat
once a field fills them.

Add `--review-standings` to approve round one, then hold round two’s
standings across the rename. Compare the public and player views with the
first approval, release round two and rewind. Both views should return to
round one with its approved rankings and the current names. Compare the
standings read counts when publication lags and when it is current.

The probe always logs whole queries as `read` in the disposable copy.
Adding `--metrics` also logs round mutations as `transaction`.
The `match players` delta measures only
the indexed seat read inside `roundMatchesWithPlayers`. It is included in
the corresponding total. Record queries, document counts and bytes for
unscored and scored tables separately. These are single executions with
short names and no subscriber load.

For the audience checks, use invented names and reserved test addresses.
Never put a contact address in the display name field at a real event.
Confirmed entrants can read that text in Player View. On the event page,
check redaction even as a confirmed entrant or owner.
