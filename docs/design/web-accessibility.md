# Web accessibility checks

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

## Coverage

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

## Findings and changes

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

- Axe left 44 checks of closed Radix popup references and 44 contrast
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
