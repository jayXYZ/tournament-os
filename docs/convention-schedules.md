# Schedule convention events

## Create a child tournament

In the organizer workspace, open the convention, choose **Events**, then
**Create event**. Check the venue and start before saving. A new tournament
starts with the convention's venue and start. Check that the proposed start
is still suitable if the convention has already begun.

A convention and its events always share the convention's time zone. An
event can use a different venue if that venue is in the same zone, and a new
venue takes it. To attach a tournament from another zone, change its zone
first. To move a convention to another zone, detach its events. Events that
have started can't be detached, so the zone is then permanent.

- Change the date or time to schedule a different slot. Avoid times the
  clock skips or repeats. Leaving the inherited start untouched preserves
  the exact instant, including seconds and the original occurrence of a
  repeated hour. Typing a start sets a new time to the minute, even if the
  parent later moves to the same displayed time.
- The child creation API takes an optional start in epoch milliseconds.
  Omitting it copies the convention's instant. The web form submits the
  reviewed instant. Updates to the parent refresh the start and venue
  defaults while you edit. Once you override the start or venue, the form
  keeps yours even if the convention's changes. An API `timeZone` for a child
  must match the convention's. Send it with a start so the request is refused
  if the convention has moved. Saved children keep their schedules.
- Choose **On demand** when you create an event that runs sessions as players
  arrive. A saved event can't switch. Pick its day, when it opens and its last
  start. The day and opening time default to a start you've typed, or else the
  convention's. Its player capacity is the size of one session. Players join the
  line within those hours only, and get a seat once enough are waiting. After the
  last start the line closes, and anyone still waiting is let go without being
  charged. Set the last start early
  enough for a session to finish before the hall closes. A last start at or before
  the opening time falls on the next day, which allows play through the night.
  A badge admits when its admission window overlaps the hours, and the event
  never causes a same-start warning. Through the API, send
  `onDemand: { opensAt, closesAt }` in epoch milliseconds and no `startDate`.
  `closesAt` is the last start. See
  [On-demand Event](../CONTEXT.md#containers).
- To run the same on-demand event on each convention day, copy it once per day.
  The copy proposes the next day with the same hours. Each day is a series of its
  own, with its own join QR.
- **Keep running** creates another session each time enough players are waiting
  for one. Each is attached to the convention. Print the join QR once: it opens
  the line, which lists every session that day. Turn it off under **Sessions** in
  the event's settings, or in any session's. Through the API, send `repeats: true`. See
  [Series](../CONTEXT.md#containers).
- To repeat an event at set times, open its **Settings** and choose **Add start
  times** under **Sessions**. Each time is a session of its own, attached to
  the convention, with the settings the event has at that moment, so finish
  those first. Publishing one publishes them all. Lists show the event once
  with its times beneath, and one join QR serves every session. See
  [Series](../CONTEXT.md#containers).
- Check badge admission windows against the child's actual start. A child
  may fall outside the convention dates. The convention end does not give
  the tournament an end time.
- Attaching or detaching a tournament keeps its venue, schedule and roster.
  Standalone creation still requires a start. Copying a tournament uses
  the source tournament's local clock on the chosen new date, even for a
  child. See [Tournament Copy](../CONTEXT.md#participation) and the
  [weekly venue guide and browser check](weekly-venues.md).
- Registration-only events always use a standalone roster. They require
  their own start, cannot be attached and never generate a convention
  warning.

## Number tables across events

Convention events share one set of table numbers. An event takes the
first free run of tables that fits its field, around the tables other
running events are using. The number is chosen when the Player Meeting
is seated, or when play starts if there is no meeting. Round one and
later rounds keep it. The review before each of those steps shows it. If
another event starts first, review the new number and confirm again.

To choose the number yourself, open the event's **Settings**, then
**Rounds**, and enter a **Starting table**. Clear it to return to automatic.
If the review says no free run of tables fits, mark finished events
complete or enter a number.

Each event leaves room for one late entry at most. After several late
entries or reinstatements, check its next pairings against the event that
follows it. Turn off automatic publication to move matches before release.

Meeting seats stay where they are once given out. If you change the
starting table during a meeting, only round one moves. Round one also
moves if players join during the meeting and the field no longer fits
before the next event. One extra player can be enough. The start review
shows the new number.

A meeting before a later phase may be refused because late entries grew
this event or the one next to it. Check the hall, then enter a starting
table. You can enter the event's current number if its tables are free.

Set numbers by hand when events use separate rooms with their own
numbering. Do not attach or detach an event while its meeting is open,
since that changes which tables it holds. See [table
numbering](../CONTEXT.md#structure) for the exact rules.

A draft doesn't hold any of these numbers while its players are drafting and
building, because seats are numbered within a pod. Its tables are chosen when
round one is paired. Keep room for the pods when you start other events.

## Check your own schedule

Open an event while signed in. Look above the registration or payment
action on the web or in the app. After registration, check the Match view
in the web player controller or the app. The warning also appears on
authorized web invitation previews. It has no effect on eligibility,
approval, fees, refunds, payment, seating or match reporting. Claim still
uses the existing seat and sends no new registration answers. A paid
handoff still opens Checkout on the web.

- **Same start** means another entry at this convention has the same
  scheduled instant. The check compares milliseconds. Two starts in the
  same displayed minute can differ if one was set through the API with
  extra seconds. Open
  applications, waitlists and pending payments count while registration
  is open. They do not guarantee seats.
- **Both underway** means you have active confirmed seats in two live
  tournaments. Their scheduled starts can differ. Organizers should mark
  finished tournaments complete so they stop appearing as live conflicts.
  An event whose first draft is seated counts as live.
- **Incomplete check** means the lookup reached its limit without finding a
  conflict. Review your entries manually.

Ask the organizers about expected finishes and travel between venues.
Different starts alone cannot establish overlap. Round lengths, extensions,
deadlines and the number of rounds cannot guarantee a finish. A missing
warning does not guarantee that you can play both events.

## Scope and privacy

The event page checks the signed-in participant's own entries after event
and convention access checks. The warning contains no sibling name, code,
identifier, time, count or link. A hidden parent has no warning. The player
can still see a badge requirement without learning the parent's identity.
Staff receive no additional access to other people's schedules. Automatic
waitlist promotion checks badge eligibility without reading a schedule.

During a connection gap, the parent link and personal warning disappear.
They require a live event view and a matching account on the current
connection. Revocation during a gap becomes observable on reconnect.
Personal invitation previews recheck access when the invitation or warning
changes. The convention name, seat counts, capacity and warnings can refresh
without clearing answers while the same recipient can still use the same form.
Changing accounts, links, parent access or admission rules resets the form.
Editing the event description also resets it because organizers publish
[eligibility rules](registration-fields.md) there. Review the updated
details before confirming eligibility again. If a refresh fails, use
**Try again** to recheck without losing answers. A refresh
cannot extend the original preview expiry. See
[Native player connectivity](native-reconnect.md) for draft
retention and the limits on offline actions.

The check excludes the event itself, other conventions, standalone events,
setup, cleanup, completed and cancelled tournaments, rejected or cancelled
entries, retired automatic waitlist tickets and offers after rewind, and
players who have left active play. Time-based offer expiry and cleanup of
ordinary unpaid entries after rewind depend on the worker updating the
registration. Until then, a warning may persist. A cancelled player can see
a prospective warning when considering re-entry. Cancelling the convention
leaves active children running under [ADR 0003](adr/0003-conventions-shared-paid-event-container.md).

The check first looks up the player's registration for the target event
by event and participant. A separate scan reads up to 65 unarchived rows
for that participant, including one overflow row. The scan starts at the
target's scheduled time and uses the remaining budget for earlier rows,
newest first. Up to 64 candidate tournaments supply the current parent,
lifecycle and start. Starting play closes unpaid orders before the
event can return to Upcoming, so a pending payment counts without reading its
order. The indexed
registration date may lag a reschedule and only affects lookup order.
Unrelated or inactive entries can consume this budget. Large accounts can
miss a conflict beyond the limit. No public list or roster scan is needed.

## Local verification on December 18, 2026

Tested implementation `1baf356570e9e4dab59fd2318252273ae8f96fdd` on
`dev/pilot-readiness` base `67c47fb3025d67c3c857b62e0b312193c93a6046`
with Node 26.13.1 and pnpm 11.9.0.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type and
lint checks and all 2,350 tests in 154 files. The focused runs below also
passed with two workers.

| Surface | Test filters                                                                                               | Tests | Coverage                                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend | `conventionSchedule paymentsCheckout discovery cloneTournament conventions.convex`                         |    80 | Venue reuse, independent starts, entry states, visibility, invitation refresh, attachment, lifecycle, stale dates, overflow and mocked payment fulfillment |
| Web     | `create-tournament-dialog tournament-public-page venue-time copy-tournament-dialog player-controller.test` |   148 | DST, rescheduling, override and copy behavior, registration and checkout actions, score draft preservation                                                 |
| Native  | `convention-join player`                                                                                   |    44 | Free entry, approval, mocked web handoff, live warning and dismissal on schedule change                                                                    |

With `TZ=Asia/Kathmandu` and one worker, all 11 web tests matching
`create-tournament-dialog venue-time` also passed. This checks venue time
handling with the host clock in a different zone.

The Convex functions loaded on a disposable loopback backend with an empty
database and test issuer. Backend scenarios used isolated Convex tests,
captured invitations and a mock payment gateway. Web and native checks
used DOM rendering. No shared deployment, device run, live checkout or
external delivery was involved.

## Combined verification on December 18, 2026

This integration started at `b7ccf9adcf648538c70c8dd3e6e0b37115e15af2`.
It already contained `dev/pilot-readiness` at
`67c47fb3025d67c3c857b62e0b312193c93a6046`. Both dependency histories are
preserved in this order.

| Dependency                                          | Pinned revision                            | Merge                                      |
| --------------------------------------------------- | ------------------------------------------ | ------------------------------------------ |
| Native reconnect, Claim, registration and waitlists | `6c6546e2cf19125942be93ac56d02de3cb432668` | `bfcad44c408577b83807798f08ad30cec889ab99` |
| Organizer favorites and web accessibility           | `6a9476ba4d5ebe33febd3fcdb0e921d99c7b44f1` | `f5b488638897ace26fa35fa7346ef8243cc1253f` |

Revision `571eae2350936972f5129a501aab335faec838f7` added separate
organizer form tests to the combined code. On that revision,
`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and
lint checks and all 2,538 tests in 170 files. The 859 focused tests below
used the same worker limit.

| Surface            | Tests | Focus                                                                                                                                                                              |
| ------------------ | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend            |   200 | Schedule visibility, registration-only exclusion, stale indexes, closed queue tickets, invitation revocation, favorites, return contracts, mock checkout with and without approval |
| Web                |   214 | Venue and start overrides, standalone rosters, copy, reconnect and account changes, registration actions, favorites, score entry, standings and deck editor                        |
| Native             |    71 | Live Join and Match, disconnection, Claim, answer drafts, private access and web payment handoff                                                                                   |
| Shared player code |   374 | HTTP writes and join actions                                                                                                                                                       |

With `TZ=Asia/Kathmandu` and one worker, all 13 web cases matching
`create-tournament-dialog venue-time` passed. Both checkout cases retained
the same total, opened exactly one simulated session and kept both entries
after payment with no refund.

On the favorites merge, `pnpm --filter @paper-pairings/web test:accessibility`
passed 84 Chromium 151 scans. Eight exercised a simultaneous live conflict on
the event and Match pages at 390 and 1,440 CSS pixels in both themes.
Each exposed one warning status. Axe reported no violations. Some ARIA
references and tab contrast still require manual review.

On `571eae2350936972f5129a501aab335faec838f7`,
`pnpm --filter @paper-pairings/web test:layout --focus` passed in Chromium
151 and WebKit 26.5 at 390, 667 and 1,440 CSS pixels in both themes with
standard and reduced motion.

These combined checks used synthetic data, captured invitations, mocked
payments, DOM tests and in-memory web routes. They did not exercise live
authentication, a physical phone, assistive technology, real payments,
external delivery or any deployment.

## Local integration through #132 on December 18, 2026

This rehearsal used the scheduling preparation at
`8d3293aeff55522570ffcb6080f5e9de9f00a126`. The following merges preserved
the dependency histories.

| Source              | Pinned commit                              | Local merge                                |
| ------------------- | ------------------------------------------ | ------------------------------------------ |
| Pilot through #132  | `5a0687e0684a44406b2381f575bdcd3da7e91c06` | `245cd496f95026464a7849f429be907d1fe58c46` |
| Native reconnect    | `aa0dd5a986fa1bad877ee4250e41a94ceb7ea2e2` | `8fe8667ccde8df17e738bf3f6cc75d036191686a` |
| Organizer favorites | `f05c7dc900b505d924295a683d181b9a50c93435` | `030b79251efe21727fe0b37d11f451405ad600e4` |

The test adaptations are isolated in `7f226b2f4944c91e4ace21f867f66c5c1891987f`.
The last merge took only the pilot status update at
`e835dbf7658cd7007c7a404a19b2c860235c4fd0`.
The resulting tested revision is `211b47b837ac798634e43e7ac5b1fa94f7214952`.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and lint
checks and all 2,584 tests across 173 files on this revision. The backend
suite included both automatic and reviewed consecutive rewinds. The
separate field-size backend rehearsal was not run.

The focused runs during integration used two workers and passed 259 web, 286 backend, 130 native and
394 shared player tests. They covered child start overrides and DST, venue
and badge admission windows, registration-only exclusion, private qualifier
answers, approval and waitlist paths, Claim, viewer changes and reconnect.
Simulated checkout and fee checks included #128. Rank focus survived live
filter changes, a rename and approval. The eight Chromium standings keyboard
checks passed at 17 and 2,048 players with live cuts, movement, expansion
and removal on public and player pages in both themes.

### Standings labels and popup observations

`pnpm --filter @paper-pairings/web test:accessibility` passed 120 Chromium
151 scans at 390 and 1,440 CSS pixels in light and dark mode. Axe reported
no violations. The six earlier label mismatches on the favorites and player
screens did not recur. The browser checked that the accessible name includes the visible
rank, player, record and points, then the expanded tiebreakers. Browse ranks
showed 12 favorites and the full review showed all 24 placements.
Tab and Shift+Tab stayed inside each dialog.

The following counts are repeated closed popup references flagged by axe
for review. One trigger can occur in several scans. These are distinct
from an observed open and close cycle.

| Source of audit case                   | States and controls                                                                                                              | References |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------: |
| Pilot #132                             | Original scans and the two timer states                                                                                          |    44 + 16 |
| Favorites `a96d356e` on the F29 roster | Normal, favorites and status-filtered views each show Filter by status, Import CSV, Invite by email, Enroll player and Add guest |         60 |
| Favorites `a96d356e`                   | Filter by status in competitive registrations, Print and Change table in pairings, Print in both standings views                 |         20 |
| Favorites `13b7fead`                   | Browse ranks appears only with favorites selected                                                                                |          4 |
| Convention warnings                    | Event and Match with a conflict                                                                                                  |          0 |

F29 supplies standalone registration. The audit first opens that roster in
the favorites preparation. The convention cases add eight tab contrast
observations. The original 64 tab checks and 60 popup checks keep their
separate limits. Across the whole matrix, manual review remains for 144
closed popup references, 72 tab contrast observations, 56 focus checks on
hidden content and guards, and 56 contrast checks on the obscured desktop
sidebar. The dialog checks constrain incomplete results to the background
and focus guards. Test spoken commands and screen readers on pilot hardware.

The layout and motion matrices were not rerun for this integration.
Only synthetic fixtures and local tests were used. No shared service,
deployment, physical device, external delivery or real payment was involved.

### Browser follow-up at `8333cddca87ce14326d7bcd7760e8665cf49412e`

The in-memory layout suite passed 42 states at 11 sizes in two themes on
Chromium 151 and WebKit 26.5. Both engines also passed the focus and motion
suites at three sizes in both themes with standard and reduced motion.
These checks preceded the organizer and invitation draft fixes.

### Draft checks at `9b11a7c3e3e0cf4bc6ed04efb8efc6b9293268ed`

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and lint
checks and all 2,587 tests in 173 files. Focused runs passed 157 web, 81
backend and 59 native tests. Another 14 web cases passed with one worker
and `TZ=Asia/Kathmandu`.

These checks covered a venue change through the convention Events view,
private invitation answers across a warning update, expiry during a slow
response, account changes, revocation, simulated checkout and conflicts
at the last candidate within the read limit. Three follow-up assertions
then reproduced a lost override after coincident wall times, unexpected
seconds on a typed start and a missing retry after a failed refresh.

### Organizer and invitation fixes at `8edd610518de35794101099eb0f9e9e612583fd5`

Web type checking, lint on the changed files and all 176 focused web tests
passed. With one worker and `TZ=Asia/Kathmandu`, 15 venue and creation
tests passed. The Events view kept the right name, address and saved venue
when neither venue was in the loaded page. A typed start stayed independent
of later parent changes. A failed invitation refresh could be retried
without dropping private answers or extending the deadline.

### Waitlist rewind checks at `3addddf01a7a770e736cccc603e2bde3165e90a1`

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting, type
and lint checks and all 2,590 tests in 173 files. The focused backend run
passed 97 tests across `conventionSchedule waitlist.convex paymentsCheckout
invitations.convex`. The new cases started and rewound a paid event before
the cleanup ran. Direct and post-approval offers stopped generating
warnings in both directions even while their registration still said
pending. Fresh applications and offers still counted. These were isolated
tests with synthetic players and local orders. No live checkout, deployment,
external delivery or hardware test was involved.

## Local integration through #133 on December 18, 2026

Starting from `ce4be1caac4ea809198aa93deed167a01606fe3d`, the scheduling
branch merged pilot `bbf78aaf0a377d9fe27057bbd54a838b675c4984` at
`4c15c51a23006e3fe2deaed085e782aa40d581fa`, then organizer favorites
`16f0c71c113d4c89d91b454a3ed062b34ea88a8d`. The tested merge was
`179f3633cecdafac1303bf87ce6c70f5c90d95b2`. Native reconnect stayed at
`aa0dd5a986fa1bad877ee4250e41a94ceb7ea2e2`. All earlier delivery records
were retained.

`VITEST_MAX_WORKERS=2 pnpm check` passed dependency, format, type and lint
checks and 2,593 tests in 173 files. The overlapping focused runs passed
221 web, 290 backend, 59 native and 394 shared player tests. They covered
venue-local starts, invitation answers, offer retirement, simulated checkout,
roster eligibility, private favorite controls, standings focus and reconnect.

- Chromium 151 passed 120 page scans at 390 and 1,440 CSS pixels across
  both themes. Each of the eight conflict cases showed one warning status.
  The 12 filtered and 24 unfiltered ranks retained their visible labels
  and expanded tiebreakers. Tab and Shift+Tab stayed inside both dialogs.
- The [popup and tab checks](design/web-popup-tab-audit.md) retained their
  original limits. The browser verified 92 popup opens and focus returns,
  including the original 60. Across 96 tab captures the lowest text contrast
  was 11.87:1 and the lowest sampled focus contrast was 6.07:1.
- Axe reported no violations. Its incomplete checks included 144 closed
  popup references, 72 tab contrast observations, 56 hidden focus checks
  and 56 obscured sidebar contrast observations. References can repeat
  across states. They do not count additional popup opens.
- The eight Chromium keyboard cases passed for 17 and 2,048 players.
  Chromium 151 and WebKit 26.5 each passed layout checks for 42 states
  at 11 sizes in both themes. Focus and motion passed at three sizes
  with standard and reduced motion.

These checks used synthetic data and in-memory browser routes. They did
not exercise assistive technology, physical devices or printing, provider
sessions, external delivery, real payments or a shared deployment.

## Local integration through #141 on December 18, 2026

The starting revision was `1131ddc9163cab72419a9b0fd788efc985899b89`.
Both dependencies include the standalone roster at
`42df61ad7b7c65d3e2858442e344ec4cd1109a38` and pilot through
`2b6c1c5c84dda9062a0f5b79d78836f15be812f1`.

| Source              | Pinned revision                            | Local merge                                |
| ------------------- | ------------------------------------------ | ------------------------------------------ |
| Organizer favorites | `4f113b28c8e43fc29d3453632b2fd8af61f91e9c` | `7c2c13c49b5b87d3733e1e6a613fc049786ee31c` |
| Native reconnect    | `15e35741074c15015e192f042f746b76072aace3` | `b568fb04ef9b2e31cf522302d402312f924b1da5` |

The second merge was the tested revision. Compared with the two pinned
trees combined, it changed 34 files, including the README links and the
filtered rank assertion. The field-size scripts, field-size tests and
rehearsal instructions matched both pins byte for byte. All earlier
delivery records were retained.

`VITEST_MAX_WORKERS=2 pnpm check` started at 17:20:20 Eastern and passed
dependency, format, type and lint checks and 2,691 tests in 175 files.
The focused runs passed 316 backend, 275 web, 156 native and 399 shared
player tests. Another 15 web cases passed with `TZ=Asia/Kathmandu` and
one worker.

- The invitation regression first reproduced a form reset when a guest
  took a seat. After the fix, seat counts, capacity and schedule warnings
  refreshed independently of the form. Authentication, admission changes,
  revocation, expiry and retry retained their separate checks.
- The tests covered retired offers before cleanup after rewind, with and
  without approval, and closed queue tickets. Native cases covered larger
  text, disabled score controls offline, loss of private subscriptions,
  roster details, draft retention and warning removal during a gap.
- Chromium 151 passed 120 accessibility scans, including eight convention
  warning cases, and 100 popup focus cycles. Axe found no violations.
  Incomplete observations included 160 closed popup references, 72 tab
  contrast checks, 56 hidden focus checks and 56 obscured sidebar checks.
  The browser measured 96 tab captures and exercised the mixed standings
  review and all eight public and player keyboard cases.
- Chromium 151 and WebKit 26.5 passed layout checks for 42 states at 11
  sizes in both themes, plus focus and motion at three sizes. Both engines
  passed round, phase, final and filtered standings CSV checks. With a
  single favorite visible, the round file still matched all 31 ranked
  players and the independently reconstructed bytes.

These were synthetic fixtures and in-memory browser runs. The standalone
recovery rehearsal was not run. Live providers, physical devices, assistive
technology, real payments, external delivery and deployment were outside
these checks.

## Integration through #144 on December 18, 2026

Tested `f32b2bfcb939e169a40f1db4ceb72f82258bd70e` after merging pilot
`3c1adb8da8051683e1bea6acbabafadd249438c3` into
`243b58a3eba463c6f206450330566ad3b575f626`. The merge kept the earlier
reconnect integration `b568fb04` in history and retained all guide links.
The diff against pilot covered 34 files.

- `VITEST_MAX_WORKERS=2 pnpm check` passed dependency, formatting,
  type and lint checks and all 2,704 tests in 175 files.
- Focused runs passed 318 backend, 294 web, 158 native and 400 shared
  player tests. Another 15 web tests passed in `Asia/Kathmandu`. These
  runs covered invitation drafts, expiry and revocation, venue-local
  overrides, retired offers after rewind, simulated checkout, roster-only
  eligibility and hiding warnings during reconnect and account changes.
- Chromium 151 passed 120 accessibility scans including eight warning
  cases, 100 popup focus cycles and 96 tab captures. Filtered and
  unfiltered standings retained their rank labels and expanded details.
  Axe reported no violations. Incomplete observations included 160 closed
  popup references, 72 tab contrast checks, 56 hidden focus checks and
  56 obscured sidebar contrast checks.
- Mixed standings review and the eight keyboard cases with 17 and 2,048
  players passed in Chromium. Chromium 151 and WebKit 26.5 passed round,
  phase, final and filtered standings CSV checks, layout for 42 states at
  11 sizes in both themes, and focus and motion checks at three sizes.

All checks used synthetic data. Browser routes ran in memory. The standalone
recovery rehearsal, physical devices, assistive technology, real providers,
external delivery, real payments and deployment were outside this run.

## Invitation rename regression on December 18, 2026

At `3eb36348`, a synthetic organizer renaming a visible convention changed
the form revision and discarded the recipient's draft. The regression
failed before the fix. At `9c34c99f490f526ac6bebe041ee27423c51c96ba`, the
preview refreshed its name while the form revision stayed the same.
Changing admission rules still reset the form and revocation closed access.

The 53 backend and 155 web invitation and event-page checks passed.
The broader focused runs again passed 1,170 tests plus 15 in
`Asia/Kathmandu`. `VITEST_MAX_WORKERS=2 pnpm check` passed all stages
and 2,704 tests in 175 files. The browser evidence above remains tied
to `f32b2bfc`. The application UI and browser fixtures were unchanged.

## First registration regression on December 18, 2026

At `6847a86d`, a verified invitee could open a preview before the app
created their account record. Registering for a sibling event then reset
the form. A regression test reproduced that change. At
`01a0d8578272b8e9a4bd8b51efcf829cb4552459`, the first registration
refreshed the warning without resetting the draft. A second account with
the same verified email still received a different form revision.

The focused invitation and event-page runs passed 53 backend and 155 web
tests. `VITEST_MAX_WORKERS=2 pnpm check` passed all stages and 2,704 tests
in 175 files. This change used synthetic identities and left the browser
fixtures and UI unchanged. Automatic announcements of newly appearing
warnings still need a screen reader check on the web and with VoiceOver
on iOS.
