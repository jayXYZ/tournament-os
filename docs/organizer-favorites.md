# Private organizer favorites

In the web workspace, open **Registrations** and select the star beside a
player. A filled star marks a favorite. Select it again to remove the star
across this organization's tournaments. Each star button's accessible
name includes a short registration reference to distinguish players who
share a name. The web client omits interactions with favorite controls
and each roster row's **Manage** button from monitoring breadcrumbs.
It masks their labels in browser performance traces, even when the
favorites filter is off.

Use **My favorites** in Registrations, Pairings or Standings. Select it
again to clear just that filter. The buttons work with Space or Enter.
You can keep searching while the filter is on.

- **Registrations** combines favorites with the status, payment and search
  controls. Use **Load more favorites** for additional results. Check-in
  totals and the review count still cover the event. The shortcut to all
  players awaiting check-in clears the filter, as does finding a newly
  admitted late entrant. With **Waitlisted** selected, an automatic
  waitlist keeps its ticket order. Hidden players keep their place.
  In a registration-only event, **Download confirmed roster (CSV)**
  includes all confirmed players and omits stars.
- **Pairings** keeps both players, the table and the result when either
  player is a favorite. Byes remain visible for starred players. The held
  table change dialog can still swap with a hidden table. Unpaired players
  remain available for manual pairing.
- **Standings** keeps each player's rank, record, tiebreakers and status
  in the full field. With **My favorites** on, choose **Browse ranks**
  to navigate all matching players in rank order across pages. Up and
  Down move one visible row, Page Up and Page Down move ten, and Home
  and End reach the first and last row. Enter or Space toggles
  tiebreakers. Escape returns to **Browse ranks**. If a live update
  removes the focused rank, focus moves to the next visible rank or
  the last remaining row. If all matches disappear, focus moves to
  the empty message and returns to the first match when one appears.

  **Review standings** and **Print** always show the
  full staff results without stars. In **After staff review** mode, those
  results can include unpublished scores. Check the release before
  distributing prints. **Export CSV** includes all ranked players in
  the selected released snapshot. Search, favorites and pagination affect
  neither the file nor what players can see.

## Who can see a star

A favorite belongs to one signed-in organizer in one organization. Regulars
can be easy to find at the next event without sharing a personal list with
coworkers or carrying it into another organization's workspace. Owners,
admins and staff each have their own list. Visiting assignments grant no
access. Stars never appear in public results, player views, round sheets
or the shared audit log.

Reads and writes require active membership in the event's active
organization. Losing access hides the list and blocks edits. The same
account can use its stars again if access is restored. Switching accounts
changes lists. A stale edit from another membership or a seat whose
participant changed is refused.

Stars use the exact [Participant](../CONTEXT.md#participation) on the
registration. A rename preserves the star. Two people with the same name
remain distinct. A Guest can be starred and will match wherever the same
Guest appears. Adding a guest by name creates a separate Participant each
time. A Claim can move a seat to an account's Participant. Check the
current star and star that Participant separately if needed. The old star
does not transfer. Favorites never infer identity from a name, address,
profile or registration tag.

## How filtering scales

The database stores one row per organization, organizer account and
Participant. Only the authenticated organizer and the selected tournament
determine the scope. An ordinary roster page or search checks each
returned Participant against that index. With **My favorites** on, the
server normally pages through the organizer's index in windows of 100 and
looks up each entry in the event. These windows follow Participant ID
order. For an automatic waitlist filtered to
**Waitlisted**, it walks tickets in order and checks each Participant
against the private index. Name search narrows the search index by both
event and Participant, so a popular name cannot hide a favorite beyond
the ordinary search cap. The client follows empty windows until it has
results or reaches the end. Empty windows skip queue and live round checks.
Sparse matches can require several requests. A name search can issue one
search lookup per entry in a window.

The round lookup returns only starred confirmed registration IDs for that
event. Below 256 favorites it looks up the corresponding seats directly.
For longer lists it checks the confirmed field in batches, bounded by
the 2,048-player limit. This keeps private lookups out of the competitive
queries. A deleted Participant can leave an inert index row that matches
no seats.

## Local verification on December 18, 2026

Tested implementation `99279e0d79df78d0e877b7bbc11b669810c34b04` on
`dev/pilot-readiness` base `67c47fb3`. All identities and data were synthetic.

- `VITEST_MAX_WORKERS=2 pnpm check` passed, including 2,336 tests across
  five packages.
- Six [backend tests](../packages/backend/convex/favorites.convex.spec.ts)
  passed with transaction limits enabled. Cases included duplicate names,
  renames, cross-event reuse, organization boundaries, guest claims, stale
  membership, revocation, archival, public results and all three visiting
  roles. The pagination test found 111 same-name favorites across pages,
  then found the sole matching seat after an empty first window. The
  large-field test exercised 2,048 confirmed registrations.
- A disposable local Convex instance accepted the schema and functions.
  In a 2,048-player test tournament with a paired round, the round lookup
  and paginated full-text roster search returned the same 260 starred
  seats. The first attempt hit the local write-rate limit immediately
  after bulk seeding. A fresh run with a four-second pause after seeding
  passed. Sustained write throughput remains untested.
- Four [web interaction tests](../apps/web/src/components/organizer-workspace/tournament-manager/favorites.test.tsx)
  passed with mocked subscriptions. They covered original rank and status,
  byes, opponent search, hidden swap targets, roster controls, focus on
  removal, empty windows and stale search results.
- `pnpm --filter @paper-pairings/web test:layout` passed in Chromium and
  WebKit with in-memory service fixtures. Both themes covered 40 route
  states at 11 sizes. Space and Enter toggled and cleared each filter.
  These runs did not exercise live authentication or a shared deployment.

## Combined verification on December 18, 2026

Tested `a96d356efa1fd712f1edae1a1328f69463a31b70`. The starting favorites
commit `9df4014811ce93455b21a1c803002119b930757e` already contained
`dev/pilot-readiness` at `67c47fb3025d67c3c857b62e0b312193c93a6046`.
Two merges preserved both dependency histories in this order.

| Dependency                                                   | Pinned revision                            | Merge      |
| ------------------------------------------------------------ | ------------------------------------------ | ---------- |
| Registration-only, waitlist, Claim and standings review      | `f3cad74abe3f7f4d26e4fa4200cd0c0d47289a07` | `f8814fac` |
| Accessibility, focus, motion and standings keyboard controls | `e1612e9d79cfca3147dec04e44b5eeccf6c42d06` | `c73ac55c` |

- `VITEST_MAX_WORKERS=2 pnpm check` passed, including 2,487 tests across
  five packages.
- The 131 focused backend tests included nine favorites cases. The first
  automatic waitlist page could be empty and still lead to the next
  starred ticket. The first unstarred entrant was promoted ahead of both
  favorites. The confirmed roster CSV stayed identical after starring.
  A Claim on a closed roster left the Guest star behind, rejected the
  stale edit and kept private CSV answers out of the shared view.
- In **After staff review** mode, starring a player left the full staff
  print data and release token unchanged. The public and player queries
  withheld standings until release. Rewind withdrew the approval.
- The 60 focused web tests covered the favorites filters, registration
  actions, import, drops, table controls, standings, review and print.
  A pending search hid cached stars when the live membership changed
  or could no longer be verified.
- `test:layout` passed 42 states at 11 sizes in both themes in Chromium
  and WebKit. With one favorite visible, review and print still displayed
  all 24 players without stars. End moved to the last reviewed player
  and Space expanded their details. The registration-only fixture exposed
  an overflowing toolbar at narrow widths. Its actions now wrap.
- `test:layout --focus` and `test:motion` passed in Chromium 151 and
  WebKit 26.5 with reduced and standard motion at three sizes in both themes.
- `pnpm exec node scripts/standings-keyboard/run.mjs` passed all eight
  Chromium cases covering public and player standings with 17 and 2,048
  players in light and dark themes.
- `test:accessibility` passed in Chromium at 390 and 1,440 CSS pixels in
  both themes. Checks included keyboard focus on the wrapped roster
  actions and 16 scans with favorites active across four organizer views.
  Axe reported no violations. Some ARIA references and tab contrast
  still require manual review.

These combined checks used synthetic Convex tests and in-memory browser
fixtures. They did not exercise live authentication, physical printers,
assistive technology, real payments, external delivery or a deployment.

## Local integration through #130 on December 18, 2026

The tested source is `13b7fead83ebcc2ed8375597fd331a5cf8e5f916`.
From `6a9476ba`, merge `e7caa031` brought in the local
`origin/dev/pilot-readiness` at `a91630252095aa15a821d63a2573a8747204749d`,
including #129. Merge `a5ab0ce5` then brought in registration-only at
`1f05a3726ec4272eb861aaa60a44b8e034371ed0` with the revised F26 review.
The delivery history retains both sets of earlier checks.

- `VITEST_MAX_WORKERS=2 pnpm check` passed all 2,529 tests across five
  packages, along with dependency, formatting, type and lint checks.
- The focused backend run passed 167 tests. It covered closed-roster
  Claim, private fields, ordered admission, visiting staff, revocation,
  exports, printing and release of held standings.
- The focused web run passed 84 tests. A live change originally moved
  focus from rank 20 to 30 when earlier favorites disappeared. Tracking
  the original rank fixed that jump. The test kept one tab stop through
  insertion, removal, a rename and approval, then removed every match.
  A separate test moved a match from table 27 to 40 while a swap dialog
  was open. Both players stayed together and the stale edit was blocked.
- `pnpm exec node scripts/standings-keyboard/run.mjs` passed all eight
  public and player cases at 17 and 2,048 players in both themes.
- Chromium and WebKit passed `test:layout --focus` and `test:layout`
  (42 states, 11 sizes, both themes). Page Down moved from rank 2 to
  rank 22 with every second player starred. Escape restored focus to
  **Browse ranks**. With the table narrowed to rank 24, review and print
  still showed all 24 placements without stars. Only the release review
  included the unranked profile record.

**Open accessibility finding.** `test:accessibility` failed six Chromium
cases with axe's `label-content-name-mismatch`. The visible row text
differs from its accessible name in **Browse ranks** at 390 and 1,440
CSS pixels and on the player screen at 1,440 pixels, in both themes.
Recheck with the pending voice-control changes. These local checks used
synthetic data and did not exercise live accounts, assistive technology,
payment processing, delivery or shared deployments.

## Accessibility integration through #133 on December 18, 2026

Source `6d79a62ff78e988953fdb4bd487077b48ae827df` includes
`dev/pilot-readiness` at `bbf78aaf0a377d9fe27057bbd54a838b675c4984`
and the registration-only revision above. The six label mismatches from
the previous check cleared with #132. Visible text supplies the accessible
name. The row description explains the scores and keyboard controls.

- `pnpm --filter @paper-pairings/web test:accessibility` passed in Chromium
  151 at 390 and 1,440 CSS pixels in both themes. The run checked 92
  popup opens and focus returns. It covered the four roster actions,
  standings print preview, **Browse ranks** and expanded tiebreakers.
  The dialog kept Tab and Shift+Tab inside and returned focus on Escape.
- The popup checks from #133 exposed a 2.46:1 focus outline in the light
  theme on the sheet preview and active favorites filter. After the fix,
  the preview outline measured 6.07:1 in light and 8.36:1 in dark. The
  run also checked active filters and the star beside a player.
- `pnpm --filter @paper-pairings/web test:layout` passed in Chromium
  and WebKit for 42 states, 11 sizes and both themes. All eight public
  and player keyboard cases passed at 17 and 2,048 players.
- The checks used synthetic fixtures, including an unavailable email
  service. Actual voice input, screen readers, physical prints and live
  authentication remain unverified.

## Privacy and empty-page checks on December 18, 2026

Tested `a99ad2ba0c30449e68d1ad92dae0f17851b293e5` with synthetic data.

- Ten backend favorites tests passed. An empty favorites search during
  a live round skipped both the queue lookup and the concession scan.
  A matching search exercised each lookup once.
- Twelve web favorites and invitation tests passed. Clicks on the star,
  its nested icon and the filter produced no monitoring breadcrumb.
  The test used an organizer-only email label and checked that ordinary
  buttons and the existing invitation redaction still work. No events
  went to a monitoring service.
- Two same-name rows exposed distinct short registration references on
  their star buttons. Chromium passed the accessibility run again with
  92 popup checks in both themes across the two viewport sizes. This
  verifies accessible names in the browser, without testing a voice
  recognition service.

A full workspace check at the earlier `8419eaf2` timed out on the
2,048-player consecutive rewind case with standings review enabled.
The 120-second limit and the test remain unchanged.

## Browser trace checks on December 18, 2026

The next `VITEST_MAX_WORKERS=2 pnpm check` run started at `a99ad2ba`
and passed all 2,535 tests, including the previously timed-out rewind.
The documentation and trace regression work began while it ran. That
check does not establish coverage of the final trace changes.

Tested `666154ac7ca04d44f2537073928a566af6a5ac07` with synthetic data.
The router enables browser performance tracing. Its interaction serializer
runs independently of the breadcrumb filter. The installed serializer
reproduced the leak of the private label and action before the fix. The
controls now supply a generic element name to the serializer. The status
icon uses an HTML wrapper because the serializer ignores that setting on
an SVG.

- All 34 focused web tests passed, including direct and nested interaction
  targets, same-name players, star markers, enrollment and invitations.
  The serializer ran locally without sending traces.
- Chromium repeated 92 popup checks. Chromium and WebKit each passed
  the layout checks for 42 route states at 11 sizes in both themes.

## Local integration through #141 on December 18, 2026

The full check on `16f0c71c113d4c89d91b454a3ed062b34ea88a8d` passed
2,535 tests, including the added **Manage** masking assertions. Merge
`c78d0ef2f58a61559945304cf7066803128dcca2` combined that branch with
registration-only at `42df61ad7b7c65d3e2858442e344ec4cd1109a38`. The
26 original favorites patches retained the same added and removed lines.
The recovery script, field-size tests and rehearsal instructions match
the pinned revision byte for byte.

The following checks used synthetic data on the implementation at
`3a86eb0b29b78270efdc8e717889d8a76f31bf66`.

- The first backend run found a missing confirmed count in the Claim
  fixture. With F29's count of one confirmed seat, 178 focused backend
  tests passed. Held results had no downloadable standings. Removing
  a star left the released file unchanged. Rewind invalidated its token.
- All 100 focused web tests passed, including focus recovery as every
  match disappeared and a favorite returned. The Chromium keyboard
  run passed mixed review and eight public and player cases at 17 and
  2,048 players in light and dark themes.
- The standings CSV rehearsal passed in Chromium and WebKit. With one
  starred player visible, the downloaded round still contained all 31
  ranked players. Its bytes matched an independent reconstruction from
  the print query. The paginated round, phase and final cases also passed.
- Both browsers passed 42 layout states at 11 sizes in both themes.
  Filtering to rank 24 left 24 ranked rows in both print and review.
  Only review showed the unranked profile record.
- The accessibility run now opens **Review standings** and **Export CSV**
  as well as print and rank browsing. The original light-theme focus
  contrast was 2.46:1 on the review region and 1.53:1 on the snapshot
  selector. Both measured 6.07:1 after the fix. Chromium passed 100 popup
  checks across two sizes and both themes.

The tests used local fixtures. They did not exercise a shared deployment,
live sign-in, payments, external delivery, assistive technology, physical
printing or a fresh standalone recovery rehearsal.

## Local integration through #142 on December 18, 2026

The full workspace check passed 2,605 tests at
`4f113b28c8e43fc29d3453632b2fd8af61f91e9c`. Merge
`9d4239882d4190d1187e022931f3d31f2b05d132` preserved that revision and
pilot readiness at `3bd4c98f654fde0cafa7edeb63ad627522486508`.
Comparing the feature against each base showed identical additions
and removals across all 29 files.

- At `49ed9539f8fd5948f4113486b2f479f5e02aaa68`, 192 focused backend
  tests passed. A stale count of zero blocked closure of the one-seat
  roster. Closing with one seat and claiming the starred Guest preserved
  that count. The filtered list exposed no enrollment keys and the
  account did not inherit the star. The roster tests also covered
  re-enrollment after address changes and download rate limits.
- On the merged app code, 258 web, 367 join-action and 47 native player
  tests passed. Chromium ran 100 popup checks, mixed standings review
  and eight public and player keyboard cases. The two-engine CSV run
  reproduced all 31 printed ranks with the table narrowed to one player.
  Chromium and WebKit each passed 42 layout states at 11 sizes in
  both themes.

These checks used synthetic data and local browser fixtures. They
did not exercise live accounts, payment or delivery services, a shared
deployment, physical printing or assistive technology.

The workspace check at `bb2d01202347d18dbc10b50221d4bc7cdf7153f2`
passed 2,617 tests with `VITEST_MAX_WORKERS=2 pnpm check`. A follow-up
at `c742d0ee5b484029c717099ccadadcf59943d5ab` covered a live update
that removed every placement while **Browse ranks** was open. The dialog
now stays open. Focus moves to the status message and back to the first
matching rank when placements return. Chromium measured the empty
message's outline at 6.07:1 in light and 8.36:1 in dark, up from 2.46:1
and 2.89:1. The 258 web tests, keyboard scenarios, popup checks and CSV
comparisons passed again.
