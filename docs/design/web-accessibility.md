# Web accessibility checks

The current Chromium audit runs **120 page scans and 132 popup focus cycles**
across four theme and viewport combinations. It also samples
[alert, timer and field contrast](#alert-timer-and-field-contrast) and
[focus outlines, danger text and interactive states](#focus-outlines-danger-text-and-interactive-states).
The [popup and tab follow-up](web-popup-tab-audit.md) records the earlier
68 scans, 60 popup cycles and 124 incomplete axe observations at `d64adacc`.
Start with [the commands](#repeat-locally) and the
[current matrix and remaining contrast risks](#current-matrix-and-remaining-contrast-risks).
Earlier runs below describe the code at the named revisions.

## Initial audit

On 2026-12-18, the isolated browser audit passed 48 scans on
`fix/pilot-web-accessibility` at `c6fb4226981044c45c578ea9f77cb121c54a9eea`,
based on `dev/pilot-readiness` at `67c47fb3`. Chromium 151.0.7922.34 and
axe-core 4.14.1 reported no violations in the sampled states. Some checks
were inconclusive. [Roadmap §10](../../TODO.md#10-design-system-and-platform-polish)
still needs pilot-build and assistive technology testing.

The first audit at `f6ad0ee9` also passed, but the layout suite caught
12 Chromium overflows on the 15-round timeline. The hidden descriptions
extended beyond the scroll area. Revision `c6fb4226` positions them within
their round markers. The layout rerun at that revision passed all 1,760
combinations (40 states × 11 sizes × two themes × two engines) and the
interaction checks. `VITEST_MAX_WORKERS=2 pnpm check` passed with 2,326
tests.

## Repeat locally

With workspace dependencies installed, run these commands from the root.

```sh
pnpm --filter @paper-pairings/web exec playwright install chromium webkit
pnpm --filter @paper-pairings/web test:accessibility
pnpm --filter @paper-pairings/web test:layout
```

The audit runs in one browser. To split it into parallel runs, use
`--only=pages` or `--only=states`, `--theme=light` or `--theme=dark`:

```sh
pnpm --filter @paper-pairings/web test:accessibility --only=states --theme=dark
```

The [audit](../../apps/web/e2e-layout/accessibility.mjs) shares the
[layout harness](../../apps/web/e2e-layout/harness.mjs) and its
[state fixtures](../../apps/web/e2e-layout/fixtures.tsx). Vite builds the web
routes and CSS in memory. Playwright serves only `layout.test` with fresh
storage, stubbed services and no external delivery. The fixture gives the
completed round its own name and identifies the active round in the next
action so that the timeline renders the correct state.

The audit runs sequentially in Chromium. Each state runs in light and dark
at 390 × 844 with simulated 59px top and 34px bottom insets and at
1440 × 900 without insets. These are CSS viewport sizes. The separate
[layout suite](web-safe-areas.md) covers more sizes in Chromium and WebKit.

## Initial coverage at `c6fb4226`

Nine initial states and three interaction states give 12 scans for each
theme and size. Organizer paths start with `/admin/tournaments/LOCAL` and
player paths with `/tournaments/LOCAL`.

| Route                                                | Checks beyond the initial scan                                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organizer overview                                   | Table 7 result action, timer link, current and future round text                                                                                   |
| Organizer `/registrations`                           | Tab from search to the status filter. Select Confirmed, rescan, clear with Enter and check focus return.                                           |
| Organizer `/pairings?unpaired` and `/pairings?ready` | Pair player and complete round actions, distinct timeline states                                                                                   |
| Organizer `/settings`                                | Phase selector names. Enter 0 as the starting table, rescan, check the assertive alert and field description, then correct the value.              |
| Public event                                         | Player search and the Awaiting result status                                                                                                       |
| Player `/play`                                       | Report result action and polite status region                                                                                                      |
| Player `/decklist`                                   | Card search, Tab from deck name to Paste list and Enter to open it. Enter `0 Island`, rescan, check the linked error and correct it to `4 Island`. |
| Player `/decklist?closed`                            | Closed submission message and policy link                                                                                                          |

The runner checks selected names, roles, invalid states and descriptions in
Chromium's accessibility tree. It runs axe's WCAG A and AA rules through
2.2, explicitly enabling the 24 CSS pixel target size and spacing rule.
It fails on violations and reports incomplete checks under `review`.
Across the 48 scans, axe returned 934 passing target checks and 1,582
passing contrast checks. These counts include repeated elements across
states, viewports and themes.
The two Tab checks start from a focused field, require a visible outline
at least 2px wide and hit-test the center of the destination.

## Initial findings and changes

The [contrast sampler](../../apps/web/e2e-layout/sample.mjs) composites
computed solid background layers and foreground colors in an sRGB canvas.
It supplements axe for placeholders, round numbers, the paste error and
selected focus outlines. The thresholds are 4.5:1 for these small text
samples and 3:1 for outlines against the control surface. Values below are
rounded after comparison. Before values came from local probes during
implementation on the pilot base.

| Sample                                            | Before      | After       |
| ------------------------------------------------- | ----------- | ----------- |
| Search and deck placeholders, light / dark        | 3.79 / 4.43 | 5.92 / 9.23 |
| Filter and Paste list focus outline, light / dark | 2.46 / 2.89 | 6.07 / 8.36 |
| In-progress round number, dark                    | 3.27        | 8.35        |
| Unpublished round number, light                   | 3.32        | 14.42       |
| Invalid paste line, light                         | 3.91        | 5.21        |

- The active filter's clear button measured 20 × 20px with only 20px of
  safe clickable space. Its 28 × 28px target now sits over the same icon.
  Clearing the filter returns focus to the trigger.
- Phase, match structure and rounds had unnamed comboboxes. The shared
  phase editor now associates its labels with the triggers, including the
  conditional cut selector. This one-phase fixture omits the cut selector
  and locks phase editing during play.
- Timer links omitted visible text from their names. The countdown and
  overview instructions now contribute to the names. Check idle and paused
  timers separately as the fixture has a running clock. Planned rounds use
  readable text and pending score slips use named status semantics with
  live updates off to avoid announcing every row.
- Invalid starting tables and pasted lists now expose the error on the
  field. A long paste describes the first error while retaining the
  preview's existing error list and live region.

## Exceptions and manual checks

- The initial audit left 44 closed Radix popup references and 44 contrast
  checks unresolved across the matrix. The latter involved tab backgrounds
  drawn with pseudo-elements and overlapping layers on the complete-round
  action. Check these controls open, focused, hovered and active in both
  themes. The sampler does not measure layered artwork, glyph rendering or
  the full focus perimeter. Check disabled controls and non-text cues too.
- Verify full keyboard order, zoom and reflow, sticky bar clearance, target
  comfort and accidental taps on physical phones and desktops. Check dialog
  focus return, standings keyboard navigation and reduced motion separately.
  The runner requests reduced motion for consistency.
- Repeat with a screen reader and voice control on the pilot build. Listen
  for error recovery, timer updates, result changes and confirmation prompts.
  Verify that spoken labels activate the intended control, cancellation sends
  nothing and a fresh confirmation succeeds once. Tree snapshots cannot
  establish spoken output, timing or hardware behavior.
- The fixtures do not exercise signed-in service traffic, actual saves,
  cross-client updates or deployment behavior. Record the release revision
  and environment in [delivery status](../delivery-status.md) when tested.

## Combined browser verification

On 2026-12-18 the local checks used
`732972f302f5b018b6fed038758708957f67f9ca` on
`fix/pilot-web-accessibility`. The branch already included
`dev/pilot-readiness` at `67c47fb3025d67c3c857b62e0b312193c93a6046`.
The following revisions identify the tested inputs.

| Work                                                       | Revision                                   |
| ---------------------------------------------------------- | ------------------------------------------ |
| Web accessibility                                          | `4932d93f718170649f2ebad2e0fb112bb14e206a` |
| Standings keyboard navigation including field-size changes | `c21008f88ce3f8d2a67245dbc0b74f8c4995a22e` |
| Dialog focus                                               | `fb2c9503285df4ab760b25b276d222c1b7579b54` |
| Reduced motion                                             | `6381fdbc147935ac83d0c363e56de32a7da6059e` |

The [earlier motion run](web-motion.md#limits) recorded focus on the body
after Escape at `0b146fbf`. With the dialog fix included, the combined
[focus suite](../../apps/web/e2e-layout/focus.mjs) passed all 24 cases
in Chromium 151.0.7922.34 and WebKit 26.5. Each engine ran both themes
and motion preferences at 390 × 844, 667 × 375 and 1440 × 900. Escape
restored visible keyboard focus to the mobile sidebar toggle at the two
narrow widths and to Report result at all three widths. Reopening the
report reset the draft. Browser Back with the report open focused the
event page's main landmark. WebKit used Option+Tab for button traversal
on this Mac.

The [standings runner](../../scripts/standings-keyboard/run.mjs) passed
eight Chromium cases at 360 × 740 across public and player views, both
themes and fields of 17 and 2,048 players. It checked one Tab stop,
arrow and boundary navigation, expansion, browser Find, focus and
accessibility tree output during list changes.

The reduced-motion layout run passed all 1,760 combinations across
Chromium and WebKit, including the keyboard checks against measured bars.
The player could navigate between ranks with the arrow keys, expand the
last rank, leave through the fixed phone navigation and return to the same
expanded rank above the footer.

Chromium passed all 48 accessibility scans with reduced motion. The
contrast samples matched the earlier table. Across these scans axe
reported 934 passing target checks and 1,584 passing contrast checks.
It left 44 popup references and 40 contrast checks on tabs and their
counts for manual review. The 100 focused tests below passed, and
`VITEST_MAX_WORKERS=2 pnpm check` passed with 2,332 tests.

The first motion run timed out in Chromium at 1440 × 900 in dark mode.
When switching from normal to reduced motion during the exit of Create
new tournament, the dialog still had `data-state="closed"` in the DOM
after 4.5 seconds. A local probe repeated this sequence 24 times on
the same route, viewport and theme without reproducing the timeout.
The full motion rerun passed all 24 combinations in Chromium and WebKit
at the same revision with unchanged assertions and timeouts. The suite
now requires Escape focus restoration for the mobile sidebar and score
dialog in addition to checking portal and listener cleanup. The cause of
the intermittent create-dialog timeout remains unknown. Repeat the
mid-exit motion change on the release build.

Repeat the combined checks from the root with the browser builds above.
Run each command separately.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web test \
  tournament-progress-bar.test.tsx player-controller.test.tsx \
  score-entry-dialog.test.tsx decklist-editor.test.tsx \
  tournament-public-results.test.tsx standings-rows.test.tsx \
  progression-timeline.test.ts table-tools.test.tsx
pnpm exec node scripts/standings-keyboard/run.mjs
pnpm --filter @paper-pairings/web test:layout --focus
pnpm --filter @paper-pairings/web test:motion
pnpm --filter @paper-pairings/web test:accessibility
pnpm --filter @paper-pairings/web test:layout
VITEST_MAX_WORKERS=2 pnpm check
```

The browser suites used synthetic data. The large standings cases used
component fixtures and the layout cases used the smaller route fixtures.
This run did not repeat the field-size backend rehearsal. No live services,
payments, deliveries or deployments were involved. The [manual checks](#exceptions-and-manual-checks)
remain open, including physical input, voice control and screen readers.

## After pilot integration, 2026-12-18

The branch merged pilot revision `b3dc72b1` including #121, #127 and #129.
At `8f4f0f0cf9e1f71fe5dbe25a3ba27031f907f0df`, both engines passed all
24 focus cases and all 24 motion cases across the same sizes, themes and
motion preferences as above. The [dismissal follow-up](web-motion.md#dismissal-follow-up-2026-12-18)
explains the earlier intermittent timeout. Keep the immediate switch and
three mid-exit switches per normal-motion case when repeating these tests.

The focus suite now also moves focus to Match on phones or Event page on
desktop during report dialog teardown. A capture listener on Radix's
unmount autofocus event simulates another control taking focus before
the dialog tries to restore it. After Escape the new control retained
focus. This supplements the normal return to Report result and the
browser Back check.

The same revision failed axe's label-in-name check on all 24 player
standings buttons at 1440 × 900 in both themes. Explanations inserted
between visible words and scores broke the label sequence. The shared
button now gets its name from the displayed row with a hidden “Rank”
prefix. Its description explains the record, points and any expanded
tiebreakers. The current Tab stop also describes keyboard navigation.

At `473736a552fc7a5ef940072d14232018cfca978c`, including pilot revision
`c0be1a5ffbd080adf635e90ada6c9c1d2d8fcb7e`, Chromium 151.0.7922.34
passed all 60 scans. Repeat the audit above with these additional steps
in each theme and viewport.

- Open Standings on the public event and in the player view where it is
  behind navigation. Expand the first rank with Enter. Check the name
  before and after expansion, the player-only “(you)” marker, expanded
  state and score description. Rescan both views.
- Tab from Deck name to Use a previous decklist. Open the empty picker,
  rescan it, cancel and verify focus returns before tabbing to Paste list.
  This fixture does not test importing a previous submission.

Axe reported 1,202 passing target checks and 2,614 passing contrast
checks with no violations. It left 44 popup references and 64 contrast
checks on tabs and their counts for manual review. The sampled focus
outlines measured 6.07:1 in light mode and 8.36:1 in dark mode.

All eight standings keyboard cases passed at the same revision. The
runner checks names after Page Down and Arrow Up, descriptions on
collapsed and expanded rows, and updated labels and percentages after
a cut. The checks use synthetic standings without staff review. Verify
spoken commands, score descriptions and the timing of focus changes
during the [manual checks](#exceptions-and-manual-checks).

The repository tests also caught a change in the rank span's text at
`473736a5`. The hidden prefix now sits beside the numeric span. The
public standings test checks both prefixes in the full row text.
For the wider focused test run, add `unmount-dialog-root.test.tsx`,
`tournament-public-page.test.tsx`, `payment-route.test.tsx` and
`standings-view.test.tsx` to the web test command above.

## Current matrix and remaining contrast risks

Run `pnpm --filter @paper-pairings/web test:accessibility` from the root.
The [original routes](#initial-coverage-at-c6fb4226) still apply, with
Pairings in place of the removed tournament Overview page. For
each theme and width, the [runner](../../apps/web/e2e-layout/accessibility.mjs)
scans 15 initial states and 15 interaction states. The original nine initial
states are joined by idle and paused settings timers, the registration-only
roster, standings review and public and player schedule conflicts.

| Route                                 | Interaction before each additional page scan                                    | Scans per combination |
| ------------------------------------- | ------------------------------------------------------------------------------- | --------------------: |
| Registrations, competitive and roster | Show favorites, then separately filter by Confirmed.                            |                     4 |
| Unpaired matches                      | Show favorites.                                                                 |                     1 |
| Standings review                      | Show favorites. Open favorite and full rank lists, each collapsed and expanded. |                     5 |
| Settings                              | Enter 0 for Starting table.                                                     |                     1 |
| Public and player views               | Expand the first rank in Standings.                                             |                     2 |
| Decklist                              | Open empty history, then separately paste `0 Island`.                           |                     2 |

Each combination also exercises 33 popup cycles with a subtree scan,
initial focus and return focus. Twenty-six start on initial pages. Two follow
registration filtering, four follow invalid Starting table and one opens
favorite ranks. The two expanded rank dialogs get additional subtree scans
outside those counts. The [December 18 integration record](../convention-schedules.md#integration-through-144-on-december-18-2026)
counts the same way, with 100 popup cycles at the time. The earlier 68/60 totals predate the
expanded roster, favorites, standings and convention coverage.

The runner checks keyboard focus through favorites and registration filters,
including clearing the filter after Escape, and from Deck name through
Use a previous decklist to Paste list. It checks expanded standings,
the player's atomic announcer and pending scores with live updates off.

At `e492682b` on 2026-12-19, axe-core 4.14.1 reported no violations.
The 120 page scans recorded 2,674 passing target checks and 6,994 passing
contrast checks. **344 observations remained incomplete** across repeated
states. These comprised 160 closed popup references, 72 tab contrast checks,
56 focus checks on hidden content and guards, and 56 contrast checks on the
obscured desktop sidebar. The open subtree scans returned no incomplete
checks. In 96 tab captures the lowest measured text ratio was 11.87:1 and
the lowest sampled focus ratio was 6.07:1. These browser checks supplement
axe. They do not resolve its incomplete results or establish spoken output.

### Earlier standings and focus checks

At `18b5915741c2533d5280309366803c7b9f483da6` the corrected rank markup
passed all 60 scans, eight standings keyboard cases, 24 focus cases, 24
motion cases and 1,760 layout combinations. The 12 focused suites passed
250 tests and `VITEST_MAX_WORKERS=2 pnpm check` passed 2,405 tests.
These were isolated checks with the same engines and fixtures as above.

A follow-up at `7fc6c51d` measured additional focus outlines at 1440 × 900.
The grouped search uses the outline of the enclosing input group. The
measurements below compare each outline with the control surface. At
`62727c3482f589d73c92e04fbe5bc3cacc7f5a5f` the affected controls use
iris-11 locally. Both viewport sizes passed the expanded checks.

| Sample                            | Before, light / dark | After, light / dark |
| --------------------------------- | -------------------- | ------------------- |
| Registration search and Deck name | 2.46 / 3.22          | 6.07 / 9.30         |
| Highlighted player standings row  | 2.24 / 2.80          | 5.52 / 8.11         |

The 60 scans at `62727c34` still left 44 closed popup references and
64 tab contrast checks unresolved. At
`3fef5e18677dccb29ffc6d6eb0d6e29abfc1803c` those 60 scans, eight
keyboard cases, 24 focus cases, 24 motion cases and 1,760 layout
combinations passed. The 12 focused suites passed 251 tests and
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,406 tests.

### Timer and invalid-field follow-up

With the application code at `3fef5e18`, isolated settings fixtures
reproduced label-in-name failures in both themes at 1440 × 900. The
timer chip joined the state and value without a space in its visible
text. The running chip and the separate overview link passed. At
`5294cd2fa726cf04f7b52b16335ffee9d9d7f8dd` the chip separates the state
and time. The runner checks “Not started 50:00” and “Paused 12:34” in
the link names. It also measures the focused Tournament visibility
selector and the invalid fields after entering 0 and `0 Island`.

| Outline                               | Before, light / dark | After, light / dark |
| ------------------------------------- | -------------------- | ------------------- |
| Tournament visibility                 | 2.46 / 3.22          | 6.07 / 9.30         |
| Invalid Starting table and Paste list | 2.39 / 3.64          | 5.21 / 9.28         |

At `5294cd2f`, 68 scans passed with 1,490 passing target checks and
2,862 passing contrast checks. The original matrix still has limits
of 44 closed popup references and 64 tab contrast checks. The eight
new timer scans repeat two closed popup triggers each, with a separate
limit of 16. At that revision all 60 popup references and 64 tab contrast
checks remained unresolved. The runner fails on higher counts or other categories.
Inspect logged targets when controls change. The totals alone could not detect
one unresolved tab or popup replacing another. The [follow-up](web-popup-tab-audit.md)
checks controls by name and state and records contrast and focus results.

### Alert, timer and field contrast

On 2026-12-19, Chromium 151.0.7922.34 ran the
[contrast checks](../../apps/web/e2e-layout/text-contrast.mjs) at 390 × 844
and 1440 × 900 in both themes. Before values use the product code at
`8f0bec13` with the new local fixtures. After values use `e492682b`.
Both widths gave the same ratios. The sampler composites each element's
computed foreground over its solid background layers, including translucent
field fills. It compares the unrounded ratios against 4.5:1 for ordinary
text, including read-only placeholders, and 3:1 for the large timer
(checked to be at least 24 CSS px). Disabled controls are logged separately
and have no pass threshold.

| Text and surface                                                                                  | Before, light / dark | After, light / dark |
| ------------------------------------------------------------------------------------------------- | -------------------- | ------------------- |
| Deck submission refusal, playoff points warning and fixed-table notice on the page                | 3.91 / 4.82          | 5.21 / 8.96         |
| Public, player and organizer overtime pills                                                       | 3.91 / 4.82          | 5.21 / 8.96         |
| Import size alert, correction instruction and row error in the dialog                             | 3.91 / 4.49          | 5.21 / 8.34         |
| Change-table, fixed-table and pairing errors in dialogs                                           | 3.91 / 4.49          | 5.21 / 8.34         |
| Large overtime display on the organizer Timer page                                                | 3.91 / 4.82          | 3.91 / 4.82         |
| Invalid Starting table                                                                            | 16.29 / 16.28        | 16.29 / 16.28       |
| Select placeholder and chip placeholders with and without a chip, including read-only with a chip | 3.79 / 4.43          | 5.92 / 9.23         |
| Selected format and typed chip input                                                              | 16.29 / 16.86        | 16.29 / 16.86       |
| Selected opponent in the pairing dialog                                                           | 16.29 / 16.15        | 16.29 / 16.15       |
| Chip label                                                                                        | 14.30 / 14.53        | 14.30 / 14.53       |
| Disabled select placeholder                                                                       | 3.75 / 4.39          | 5.79 / 8.67         |
| Disabled chip placeholder                                                                         | 3.79 / 4.43          | 5.92 / 9.23         |

The sampled ordinary red text now uses red-11 locally. In dark mode, red-9
reached 4.82:1 on pages (`#111111`) and 4.49:1 in dialogs (`#191919`).
The large display on the Timer page already passed.
Select and chip placeholders now use gray-a11. The shared styles also
affect the disabled samples.

The checks paste a draft and submit it to a local refusal, preview an
oversize CSV and a synthetic error row, try invalid or unavailable tables,
and set a points cut before single elimination. They also open running
overtime clocks. The pairing dialog preselects an opponent, so the
[isolated field fixture](../../apps/web/e2e-layout/fields.tsx) renders the
actual primitives on the app background to exercise empty controls.
The dotted gallery background falls outside the solid-color sampler.
Of the 96 measurements, all 88 with thresholds passed. The eight disabled
observations are informational. These measurements are separate from axe scans.

At `e492682b`, Chromium 151 and WebKit 26.5 passed layout for 42 states
at 11 sizes in both themes (1,848 combinations). The web performance
budgets passed with Vite's large-chunk warning. The layout matrix covers
the standard routes. Only the Chromium contrast checks above exercise
the additional error and field states.

After merging `26561e8a`, the rerun at `14cc6316` with Vite 8.4.4
reproduced all 96 logged ratios and background layers, the 120 page scans,
100 popup cycles, 96 tab captures and 344 incomplete observations.
Chromium and WebKit passed all 1,848 layout combinations, 24 focus cases
and 24 motion cases. The web performance budgets passed again.

### Focus outlines, danger text and interactive states

On 2026-12-29, Chromium 151.0.7922.34 ran the
[state checks](../../apps/web/e2e-layout/state-contrast.mjs) on macOS 27.2
with Node 24.24.0, at 390 × 844 and 1440 × 900 in both themes. Before
values use the product code on `main` at `24227329` (#175) with the new
checks and fixtures. After values use the same checks with the fixes in
`e98360b3`, `b4ae20a3`, `6dea2527`,
`f4ce2dda`, `c12ce2bf`, `6a3fb56b` and `f53353f9`. Every sample passed after the fixes.

The [pixel sampler](../../apps/web/e2e-layout/paint.mjs) captures the
surface with the text hidden, then with the text color painted over it. It
reports the lowest contrast at any pixel, so gradients, opacity and hover
filters are included. Text needs 4.5:1, or
3:1 when it is at least 24px. Icons need 3:1. Disabled text is logged
without a threshold.

For focus, it captures the control with and without its outline. The
difference gives the painted area and the pixels on both sides of each
straight edge. The outline must be at least 2px wide, cover at least 95%
of the expected perimeter, including corners, and reach 3:1 against both
neighbors. Menu and select items use a fill instead. It must reach 3:1
against the resting menu, and measures at least 5.21 / 3.28. Exceptions
are noted below.

| Text or icon                                            | Before, light / dark | After, light / dark |
| ------------------------------------------------------- | -------------------- | ------------------- |
| Overview overtime and paused overtime timer, 30px       | 3.91 / 4.49          | unchanged           |
| Timer page paused overtime, large                       | 3.91 / 4.82          | unchanged           |
| Timer page before the timer starts, large               | 2.12 / 3.10          | 5.92 / 9.11         |
| Overtime timer link in the section bar, hovered         | 4.18 / 6.60          | 4.57 / 7.55         |
| Paused overtime pills on public, player and Timer pages | 5.21 / 8.96          | unchanged           |
| Overview overtime results note                          | 3.72 / 8.61          | 5.64 / 8.61         |
| Tournament Danger zone heading                          | 3.91 / 4.82          | 5.21 / 8.96         |
| Convention Danger zone heading                          | 3.91 / 4.49          | 5.21 / 8.34         |
| Tournament and convention payout errors, Stripe return  | 3.91 / 4.82          | 5.21 / 8.96         |
| Cancel and delete confirmation icons                    | 3.43 / 3.72          | unchanged           |
| Destructive button, hovered                             | 4.14 / 6.99          | 9.81 / 10.78        |
| Destructive button, pressed                             | 3.82 / 6.05          | 9.03 / 9.33         |
| Destructive menu item, highlighted                      | 3.91 / 3.91          | 5.08 / 8.96         |
| Hold to reset, while held                               | 3.91 / 3.91          | 5.08 / 8.96         |
| Brand button, hovered                                   | 6.16 / 4.39          | 6.16 / 4.83         |
| Brand button, pressed                                   | 5.69 / 3.85          | 5.69 / 4.57         |
| Menu and select group labels, account email             | 3.79 / 4.39          | 5.92 / 8.67         |
| Combobox group label                                    | 3.79 / 4.45          | 5.92 / 8.77         |
| Calendar days outside the month, lowest state           | 1.90 / 3.00          | 5.54 / 9.11         |
| Unpaired players icon                                   | 3.51 / 8.58          | unchanged           |

The confirmations cover Cancel event, Cancel convention and Delete
convention. Titles, descriptions and both buttons were measured with each
dialog open.

| Lowest sampled outline contrast               | Before, light / dark | After, light / dark |
| --------------------------------------------- | -------------------- | ------------------- |
| Default, brand and link buttons, gallery      | 1.63 / 2.14          | 3.74 / 6.19         |
| Secondary button, gallery                     | 1.52 / 1.55          | 3.74 / 4.49         |
| Destructive button, gallery                   | 1.43 / 2.06          | 3.13 / 5.24         |
| Destructive action in the three confirmations | 2.08 / 2.84          | 4.54 / 7.25         |
| Hold to reset                                 | 1.86 / 2.74          | 5.21 / 8.96         |
| Hold to reset, while a key holds it           | half hidden          | 5.21 / 8.96         |
| Event details editor frame                    | 1.56 / 1.58          | 3.86 / 4.56         |
| Chips field, plain page                       | 2.46 / 3.11          | 6.07 / 8.98         |
| Invalid grouped input and chips               | half drawn / 3.52    | 5.21 / 8.96         |
| Invalid checkbox and radio, plain page        | 2.39 / 3.52          | 5.21 / 8.96         |
| Invalid switch                                | 2.30 / 3.42          | 4.85 / 8.42         |
| Checkbox and radio, gallery                   | 1.86 / 2.14          | 4.60 / 6.19         |
| Sidebar links, current page                   | 1.66 / 1.71          | 4.10 / 4.93         |
| Breadcrumb link, native outline, outside edge | 1.50 / 1.63          | 5.97 / 8.98         |
| Section tabs                                  | clipped              | 4.30 / 5.41         |
| Sort button in the first table column         | clipped              | 4.26 / 5.75         |
| Standings rows in the review dialog           | 1px at the sides     | 5.52 / 7.38         |
| Empty status in the Browse ranks dialog       | 1px on every side    | 6.07 / 8.36         |
| Rows and link in the Decklists dialog         | clipped              | 6.07 / 8.36         |
| Review buttons in the missing decklist list   | 1px on some edges    | 6.07 / 8.36         |
| Dates in and beside a two-day range           | 2.18 / 1.13          | 6.07 / 8.36         |
| Tab panel, public page                        | no outline           | 6.07 / 8.98         |

The gallery ratios are lower than on a plain page because some outlines
touch a dot. Each run measures 690 outlines, 16 item highlights and 536
text or icon samples across the matrix, including 22 disabled samples. The gallery runs only at
1440 × 900. The existing 120 page scans, 100 popup cycles, 96 tab captures,
96 field samples and 344 incomplete axe observations were unchanged.
The Chromium and WebKit layout, motion and focus suites also passed.

The fixes and what they affect:

- `--ring` and the native outline color now use iris-11 instead of iris-8,
  so controls no longer need local overrides. Invalid and destructive
  outlines use red-11. The light invalid outline had matched the red
  hairline, leaving a visible change of 1px.
- The scrolling section tabs clipped their outline at the top and bottom.
  It now sits inside the link. The first sortable column header crossed the
  table frame, which clipped its left edge. The workspace also scrolled a
  focused control flush against its header. It now leaves 8px.
- At 390px, Tab left partly visible section tabs and sort headers cut off,
  with as little as 16% of the outline showing. The section tabs, tables and
  round timeline now scroll the focused control fully into view. The check
  moves through each with Tab and Shift+Tab and measures every stop where
  it lands.
- Rows that fill a scrolling dialog now draw the outline inside their edge
  with `focus-ring-inset`. The standings preview, the Browse ranks and
  Decklists dialogs and the staff decklist lists also leave 4px at their
  edges for the outlines of links, headings and buttons, including after Tab
  scrolls to one. The check tabs through all 24 Review buttons and measures
  each where it lands.
- Hold to reset turns the same red as its outline while held, so the outline
  now sits 2px outside the button.
- While a timer runs, its 2px line touches the bottom of a focused section
  tab (1.37 / 1.04). The check hides that line. The other three edges and
  the inner side still separate the outline.
- The page background is plain everywhere except the development gallery.
  Button labels are measured on the plain background at all four sizes. A
  gray gallery dot behind a soft destructive label lowers single pixels to
  about 3.7 in light. No app page has that pattern.
- The breadcrumb link keeps the browser's own two-tone outline. Its computed
  width is 1px although more is painted, so the 2px rule does not apply and
  the coverage check can miss slight clipping. The check fails any
  other control that falls back to a native outline.
- Tab panels take keyboard focus but had no outline.
- Round links draw their outline outside the filled circle and above the
  connecting line. The line still meets the outline on each side. Escape
  hides the tooltip, whose arrow touches the top of the outline.
- Focused calendar days draw the outline outside the day, above their
  neighbors and over a plain backdrop. A filled neighbor covered or blended
  into the old outline. Enabled days outside the month use gray-11 text
  instead of the disabled gray-8.
- Ordinary red text and solid red fills use red-11. The large timers and
  confirmation icons keep red-9. Soft destructive buttons use red-12 text
  when hovered, pressed or expanded.
- Small amber text used a darker amber than bars and dots. That text and its
  token went with the tournament Overview page.

Read-only and disabled inputs look the same: muted text (5.71 / 8.91 on the
wash) and a lighter hairline. Both differ from an active input. Only the
cursor and the exposed state separate them. The chips field shows no wash
in either state, and the app does not use it outside the gallery. Changing
either is a design decision and is not part of this audit.

### Remaining contrast and announcement checks

- Review the outlines by eye on real displays, including wide-gamut
  screens, browser zoom and forced colors. The sampler uses Chromium at one
  device pixel per CSS pixel. It does not judge glyph antialiasing.
- Check pointer states not listed above, such as table rows, cards and
  badges that act as links. The checks press buttons with a mouse, not
  touch.
- Decide whether read-only and disabled fields need a visible difference.
  The select has no read-only state.
- The colored progress bars and the timer line are not measured against
  their tracks. The same information appears as text beside them.
- With a screen reader, listen for repeated announcements on changing
  timer links, the deck refusal inside a polite region and pending scores.
  Confirm that silent score rows stay silent and that errors are announced
  at the right time. The [manual checks](#exceptions-and-manual-checks)
  still require voice control, physical hardware and the pilot build.
