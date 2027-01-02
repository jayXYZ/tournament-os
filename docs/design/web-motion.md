# Web motion and timing

Use the system motion preference in both themes. Reduce movement while
keeping state changes, focus, messages and controls available. This applies
to the web app, including portals. Native and hosted widgets need their own
checks.

## Choosing motion

Use `duration-(--motion-fast)` and the other tokens in
[app.css](../../apps/web/src/styles/app.css). These feed both Tailwind
transitions and `tw-animate-css` entrances and exits. Durations below are
for normal motion. The tokens become zero under
`prefers-reduced-motion: reduce`.

| Token               | Duration | Use                                                                                                                                     |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `--motion-fast`     | 100 ms   | Fields, buttons, selection, tabs, badges, cards, rows, sidebar items, menu and listbox surfaces                                         |
| `--motion-tooltip`  | 140 ms   | Tooltip appearance and dismissal                                                                                                        |
| `--motion-standard` | 150 ms   | Popovers, switches and default transitions, including theme icons, breadcrumbs, scrollbars, public result opacity and player navigation |
| `--motion-panel`    | 200 ms   | Dialogs, alerts, backdrops, sheets, sidebar width, filter icons and round markers                                                       |
| `--motion-slow`     | 300 ms   | Workspace subnav, timeline nodes and connectors                                                                                         |

Use `ease-out-expo` for raised panels, popovers and tooltips. Keep
`ease-linear` for the sidebar and `ease-out` for timeline and filter
feedback. The switch thumb retains its own curve. The standard progress
indicator (120 ms) and results received bar (500 ms) use
`motion-reduce:transition-none`. The sidebar wordmark's 75 ms delay only
applies with `motion-safe`. A zero duration alone still allows a delay.

- Use `data-closed:animate-dismiss` on portaled surfaces. Radix Presence
  waits for an event that matches the current exit name. Chromium can skip
  that event if the preference changes to reduce before the first exit
  frame and the duration becomes zero. The reduced exit uses a separate
  1 ms animation with zero opacity throughout. This lets the portal unmount
  without visible movement. Avoid global animation resets. The motion tokens
  inherit through the document without a new media listener.
- Use `motion-safe` for decorative loops. Skeletons and loading icons stay
  visible when static. Keep loading labels, progress values and live regions.
  Sonner reduces individual toasts and the app removes stack travel. Leave
  dismissal timers and swipe handling to Sonner.
- Ready-step rings and the hover/focus lift stop. Keep the text and focus
  outline. The decklist's 900 ms row flash stops, while the 1 s cleanup,
  input focus and added row remain. There is no app-requested smooth
  scrolling. Match reveal uses centered `scrollIntoView`, and card
  suggestions and added rows use nearest alignment. Keep the shell's
  [scroll padding and safe areas](web-safe-areas.md).
- Keep the hold clock separate from visual timing. The 800 ms hold still
  runs on animation frames. Reduced motion replaces the moving fill with
  a static inversion, shows “Working…” while pending and displays the
  completed check and success text without drawing or pulsing. The success
  status still lasts 1,400 ms. Preserve release, interruption, review,
  cancel and confirmation behavior from [CONTEXT](../../CONTEXT.md).
- The round clock moves once per displayed second. The line under the
  tournament tabs takes that second to travel, so it never stops.
- Keep the round clock's ticks, score-entry focus frame, invitation
  and conduct expiry, search and autocomplete debouncing, print and download
  cleanup independent of motion preferences.

## Repeat locally

With the workspace dependencies installed, run from the repository root

```sh
pnpm --filter @paper-pairings/web exec playwright install chromium webkit
pnpm --filter @paper-pairings/web test:motion
pnpm --filter @paper-pairings/web test:layout
pnpm --filter @paper-pairings/web test:layout --focus
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web test \
  tournament-progress-bar.test.tsx player-controller.test.tsx \
  score-entry-dialog.test.tsx decklist-editor.test.tsx tournament-public-results.test.tsx \
  entrant-import-dialog.test.tsx table-tools.test.tsx
VITEST_MAX_WORKERS=2 pnpm check
```

The [motion checks](../../apps/web/e2e-layout/motion.mjs) reuse the
[layout runner](../../apps/web/e2e-layout/run.mjs) and its in-memory Vite
bundle. Playwright intercepts requests in a fresh browser context per
engine, blocks service workers and aborts requests outside the local fixture
host. The local advance stub waits for the test to release it. No credentials,
shared services, real submissions or deliveries are needed.

## Local verification, 2026-12-18

Web revision `0b146fbff840d014f69b7aead2bfc84c22545520` includes safe-area
merge `356075a8` via pilot base `c0fde5d5`. Chromium 151.0.7922.34 and
WebKit 26.5 passed all 24 combinations of engine, light or dark theme,
normal or reduced motion and viewport. Insets are simulated CSS pixels in
top, right, bottom, left order.

| Viewport   | Insets        |
| ---------- | ------------- |
| 390 × 844  | 59, 0, 34, 0  |
| 667 × 375  | 0, 44, 21, 44 |
| 1440 × 900 | 0, 0, 0, 0    |

| Route                                        | Checks                                                                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/admin`                                     | Create dialog, switching to reduce during normal exit, user menu, phone sheet or desktop collapse and wordmark reveal                                                             |
| `/admin/tournaments/LOCAL/pairings?unpaired` | Open the opponent list, Escape to the selector, Escape to close the dialog                                                                                                        |
| `/admin/tournaments/LOCAL/pairings?ready`    | Ready ring, Enter review and Escape without writing, Space hold, pending feedback, one local advance, visible success text and status region, return to idle and countdown change |
| `/tournaments/LOCAL/play`                    | Report dialog, change in score preview status, Escape and reachable report button                                                                                                 |
| `/tournaments/LOCAL/decklist`                | Keyboard add, retained input focus, row flash and cleanup, quantity control and synthetic toast                                                                                   |
| `/dev/theme` at desktop width                | Skeleton, labeled spinner, switch, popover, sheet, combobox and tooltip                                                                                                           |

The suite samples computed durations, checks reduced states for timed
animation, transition, delay or smooth scroll, and checks the ready
pseudo-element separately. Dialog and menu checks include portal removal,
body pointer and scroll locks and return to the baseline number of document
capture listeners for keydown. Focus returns to the creation, user menu,
round review, gallery popover and gallery sheet triggers.

The separate [safe-area suite](web-safe-areas.md) passed all 1,760
layout cases with the shipping viewport and reduced motion (40 states,
11 sizes, two themes and two engines), including its interaction checks.
The repository check passed 2,293 tests. The first five focused suites
also passed separately (49 tests), including stale targets, review focus
and confirmation. These test counts refer to the named revision.

### Dismissal follow-up, 2026-12-18

At `a17aecb21efd6d284bb4c0c44d915447dea2e8f4`, Chromium left the creation
dialog mounted during a switch to reduced motion at 1440 × 900. An isolated
repeat captured cancellation of the entrance with no exit event for the
dialog or backdrop. The earlier passes above missed this intermittent case.
The runner now checks a regular dismissal, a switch immediately after
Escape and three switches after detecting an exit animation in every
normal-motion case. To reproduce manually, open Create new convention on
`/admin/conventions`, press Escape immediately and enable
reduced motion during the exit. Check that the dialog and backdrop detach,
focus returns and the menu opens.

At `bd0c2052beb9b9bfa962f26c0d6ed92cef59193e`, both engines passed the
expanded dismissal checks across all 24 combinations. All 1,760 layout
cases, 2,326 repository tests and 61 focused tests passed. The timing
scan missed an instantaneous 1 px hover lift. A new hover assertion
reproduced the shift at 390 × 844 in Chromium with reduced motion. The runner
now checks the button's vertical transform in both motion preferences.

At `d1deefca22cfa6d1dcac8f12ae18fbe563cc85ee`, the hover fix passed
all 24 motion combinations, 1,760 layout cases, 2,326 repository tests
and 61 focused tests. The ready action stayed stationary with reduced
motion and moved up 1 px on hover with normal motion.

Escape previously left focus on the body for the phone navigation sheet
and player score dialog. A separate 390 × 844 check reproduced both on
`c0fde5d5e3fede422147dc60d90d3c87567544fb` in both engines with both
preferences. Pilot merge #121 added focus restoration. After integrating
it, the motion suite also requires focus to return to both openers.

## Limits

- The pending “Working…” label is visual. The status region announces
  success or an interrupted review. The timing scan covers elements and
  the ready ring is checked separately. Other pseudo-elements need manual
  inspection.
- These checks sample rendered states. They do not measure every frame,
  listener type or library internals. They inspect status text in the DOM.
  Verify spoken announcements with assistive technology. Test touch hold,
  cancellation and toast swiping on physical devices. Repeat on the deployed
  revision with real OS settings, hosted authentication and live data before
  claiming release coverage.

## Later Escape focus checks

The Escape issue above describes the isolated motion revision. On
`732972f3`, the [combined browser checks](web-accessibility.md#combined-browser-verification)
included the dialog fix. Escape returned focus to the mobile sidebar
toggle and Report result. The motion suite now requires both returns
alongside portal and listener cleanup.
