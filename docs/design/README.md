# Web design conventions

The web design foundation is on `main` through PRs #32, #33, and #34. This
page records the existing composition patterns and the checks expected when
extending them. It does not certify an accessibility or deployment audit.

`figma-overhaul-ledger.json` maps design artifacts to Figma nodes and records
design completion on 2026-09-16. `name-explorations.html` is exploration work.
Neither file is a release checklist. Open work lives in [roadmap section
10](../../TODO.md#10-design-system-and-platform-polish).

## Tokens and theme

`apps/web/src/styles/app.css` owns the semantic tokens. It uses Radix gray
for neutrals, iris for the accent, red for destructive states, Geist for text,
and Geist Mono for monospace content. Radius and elevation scales also live
there. Prefer these tokens and the shared UI components over adding page-local
colors, shadows, or control styles.

Focus outlines use step 11 through `--ring`, or red-11 for invalid and
destructive controls. Use red-11 for ordinary red text and solid red fills.
Red-9 is for icons, bars and text of at least 24px. `--round-pairings` amber
is too light for small text. Use `focus-ring-inset` for controls that fill
a container that scrolls or clips. The [state checks](web-accessibility.md#focus-outlines-danger-text-and-interactive-states)
measure these.

`ThemeProvider` supports light, dark, and system preferences and applies the
theme before hydration. Check both themes when changing a component, including
menus/dialogs rendered through portals.

## Motion

Use the [web motion and timing guide](web-motion.md) for shared durations,
easing, reduced-motion behavior and the browser verification record. Keep
gesture timing, confirmations and status announcements independent of
visual effects. Run `pnpm --filter @paper-pairings/web test:motion` when
changing an interaction or transition.

## Page composition

| Need                 | Existing implementation                                           | Convention                                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Page alignment       | `shared/page-column.ts`                                           | Use `pageColumnClasses` for the header, content, subnav, and fixed bars. Put narrower reading content inside that frame with `readingColumnClasses`.               |
| Player-facing chrome | `shared/site-shell.tsx`                                           | Use `SiteShell` for the public header, optional phone app bar, bottom bar, and content clearance. The shell measures the visible bars, including the bottom inset. |
| Workspace structure  | `shared/workspace-page-header.tsx`, `shared/workspace-subnav.tsx` | Reuse the header/action and navigation patterns across tournament, convention, and organization views.                                                             |
| Sections             | `shared/section-stack.tsx`, `shared/section-header.tsx`           | Stack sections with shared spacing and dividers; use the heading/description/action component for their titles.                                                    |
| Tables and filtering | `ui/data-table.tsx`, `ui/data-table-toolbar.tsx`                  | Reuse search/filter controls and pagination. Filters must describe the full server result set, including rows not loaded yet.                                      |
| Results and status   | `shared/status-dot.tsx`, tournament display and result components | Pair visual state with readable labels. Player-reported results already count; never imply an opponent must confirm them.                                          |

Paths in this table are relative to `apps/web/src/components/`.

## Event workflows

On the web, **Create new tournament** opens a page for a standalone
tournament. **Create event** in a convention opens the same form for a child
tournament. Leaving either page with unsaved edits asks for confirmation.
The page opens in **Simple**, where the **Structure** menu (**Draft**,
**Swiss only**, **Swiss + Top 8** or **2-Day event**) sets the rounds, cuts
and playoffs. **Advanced** edits the same settings, starting from that
structure. Draft locks the format and capacity in Simple. Returning to
Simple keeps custom changes and shows the structure as **Custom**. In
Advanced, use **Rounds and playoffs** for fixed rounds, match structure,
power pairing (except in drafts), player meetings or additional phases. **Add playoff** inserts
a final single-elimination bracket and shows the cut on the preceding Swiss
phase. Review the draft in **Settings** before publishing. **Rounds** jumps
to the phase editor and pairing controls.

Pairings and Standings have a round picker beside their page actions. Group
rounds by phase. Pairings includes player meetings and earlier rounds, while
Standings only allows completed rounds. The selected round travels in the URL.

Opening a tournament goes to the page for its current stage: Settings during
setup, Registrations while it's upcoming, Pairings once play starts (seating
the first draft included), and Standings when it's over. Registration-only events open
on Registrations once published. Settings holds **Copy event** and **View
public page**.

While a round is live, **Waiting on N tables** in Pairings lists the tables
without a result. The blocked advance button carries the same count. If a
player's report settles a table while staff have its menu or a dialog open,
the row stays until they close it.

On every tournament page, the clock and advance action share the section
bar. They always refer to the live event, even when viewing a past round.
If the tabs and controls no longer fit, the controls move together below the
tabs. Only the tabs scroll horizontally. Reserve 15rem for the action and
10rem for the clock, shrinking both on phones. The action names the effect,
including automatic publication. Click to review or hold to confirm directly.

The bottom border of the tournament section bar shows the live round's
remaining time. The green line shrinks toward the right, turns amber for
the last five minutes, then grows from the right in red during overtime.
Pausing freezes it in gray, or red if already in overtime. Keep the numeric
timer and its controls available independently of this visual cue.

On narrow screens, **Filters** opens the city, status, format and date
controls available for that list. **Sort** works on the loaded events.
The compact view uses the same table rows as desktop so that changing the
window size preserves sorting and expanded conventions.

## Web safe areas

The document applies all four safe-area insets. Keep the usual page gutters
inside that space. Use `--safe-height` for full-height workspace surfaces.
Fixed controls and portaled overlays need their own safe bounds because body
padding does not position them. Use the shared dialog, sheet and menu primitives.

Put phone tabs and persistent submit actions in `SiteShell`'s `bottomBar`.
The shell measures the border box on resize. The measured height includes the
home indicator padding and feeds document scroll padding, content clearance
and toast offsets. The only `Toaster` is in `__root.tsx`. Render any
additional sticky status bar with the shell at mount and mark it with
`data-site-sticky` so keyboard and programmatic scrolling clear it. The shell
discovers these elements when it mounts.

Run `pnpm --filter @paper-pairings/web test:layout` for an isolated browser
check. Add a populated case or an explicit fallback state for every new page
in `apps/web/e2e-layout/run.mjs`. See the [web layout verification record](web-safe-areas.md)
for the route inventory, viewport matrix and physical device follow-up.

## Accessibility and responsive review

Run `pnpm --filter @paper-pairings/web test:accessibility` for the isolated
[web accessibility checks](web-accessibility.md), including the
[popup and tab checks](web-popup-tab-audit.md).

Run `pnpm --filter @paper-pairings/web test:layout --focus` to exercise
the organizer sidebar and player result dialog with the isolated layout
fixtures. Use Tab and Shift+Tab for traversal. The macOS WebKit harness
uses Option+Tab and Option+Shift+Tab because plain Tab skips buttons.
Open with Enter, dismiss with Escape and reopen with Space. Check that
the opener regains a visible focus outline. If reporting becomes unavailable,
focus should land on Current match. If the entire page changes, preserve
focus on the destination or start at its main landmark.

Repeat with physical keyboards, touchscreens and screen readers on the
pilot hardware. Browser emulation cannot verify system keyboard settings,
soft keyboard behavior or spoken announcements.

Before closing a workflow's audit, record the revision and tested routes,
themes, and viewports in [delivery status](../delivery-status.md). Check:

- Keyboard access, visible focus, sensible focus order, dialog focus return,
  and controls that remain reachable in narrow layouts.
- Accessible names for icon buttons and inputs, heading structure, and
  screen-reader announcements for errors and changing results.
- Contrast in both themes, status information that does not rely on color,
  readable zoomed text, and usable touch targets.
- Reduced-motion behavior, long names, empty/loading/error states, and content
  clearance around fixed bars in portrait and landscape.

Existing focus-ring utilities and shared controls help implement these checks;
they do not replace testing the composed workflows. Native design and device
verification remain separately tracked in roadmap section 8.

### Public and player standings

The shared [standings
list](../../apps/web/src/components/shared/standings-rows.tsx) keeps all ranks
on the page for browser Find. Above 100 ranks the browser skips layout and
paint for collapsed rows outside the view. Each row carries its own label
because Chromium drops skipped text from the accessibility tree. Tab enters at the first player
or the last focused rank. Use Up and Down to move one rank, Page Up and Page
Down to move ten, and Home and End to jump to the first and last. Enter or
Space toggles tiebreakers. Tab and Shift+Tab leave the list. Screen readers
can also browse the ordered list and activate individual disclosure buttons.
Find can locate names, but focus after Find depends on the browser.

If results change, focus and expansion stay with the rank. A different
player may now occupy that rank. A cut can add status lines above it, so
check that the focused button stays between the bars after an update.
If the last ranked player disappears while the list has focus, focus moves
to “No players hold a placement.” Updates leave focus outside the list
when the reader has already moved on.
Keep the keyboard hint visible on phones for external keyboard users.

From the repository root, run `pnpm exec node scripts/standings-keyboard/run.mjs`
with the workspace Playwright Chromium build installed. This checks the public
results and player standings components with synthetic data at 17 and 2,048
players. It simulates round changes, a rewind and changes to the field size.
Run `pnpm --filter @paper-pairings/web test:layout` for the route with
measured bars and simulated safe insets. Check that Tab reaches Match,
More opens the options, and returning through Standings restores the
expanded rank on reverse Tab. The [field-size rehearsal](../rehearsals.md#milestone-4-local-field-sizes)
uses a disposable local backend for public results. Check the full routes
with real assistive technology separately.

### Other long lists

Public matches, public decklists, and missing and flagged decklists use the
[long list](../../apps/web/src/components/shared/long-list.tsx). Every row
stays on the page for browser Find and Tab. Above 100 rows the browser skips
layout and paint for groups of 50 outside the view, and each row gives its
position and the total for screen readers. Focus follows a row that a live
update moves. The player meeting roster has pages of 100 and a search, and
turning a page moves focus back to the top of the table. Draft seating skips
whole pods the same way. Chromium's accessibility tree omits the rows or seats
of a skipped group until it is near the view. Pod headings are always there.
The check below reads public matches to the end through that tree. Check with a
real screen reader too.

Run `node scripts/large-lists/run.mjs` for these lists at 2,048 players in
Chromium and WebKit. To compare rendering cost between two revisions, run
`node scripts/large-lists/bench.mjs` on each.
