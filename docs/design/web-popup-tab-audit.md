# Popup references and tab contrast

On 2026-12-18 the [web accessibility audit](web-accessibility.md#current-matrix-and-remaining-contrast-risks)
at `d64adacc4bf6d2ee1a35010bf0b9a404eee7420c` on `test/pilot-popup-tab-audit`
passed 68 page scans and 60 additional open-popup scans. Axe still lists
**60 closed references and 64 text samples as incomplete**. In these fixtures
every reference resolved on open, keyboard focus entered and returned, and
the lowest sampled text contrast was **11.87:1**. Opening the controls also
exposed list, naming, table and focus issues corrected in this revision.

## Repeat locally

Use the [browser setup](web-accessibility.md#repeat-locally), then run
`pnpm --filter @paper-pairings/web test:accessibility` from the repository
root. Chromium 151.0.7922.34 ran sequentially with reduced motion in light
and dark at 390 × 844 (59px top and 34px bottom insets) and 1440 × 900
(no insets). Each state below therefore contributes four instances.
Playwright intercepted `https://layout.test` in memory and blocked other
hosts. HTTPS enables the print preview's local request ID.

The baseline at `5b56d683` includes the pinned accessibility work at
`fe0f7b3a96d03881ef7d3219b918d71fabf6c3ae`. The initial probe reproduced
the 60 and 64 counts. Before values came from 390px probes of the same
product code with the extra copy and print fixtures in both themes.
The [runner](../../apps/web/e2e-layout/accessibility.mjs)
keeps axe-core 4.14.1's WCAG A/AA tags through 2.2, the target-size rule and
the original limits of 44 popup references plus 16 timer repeats and 64
contrast checks. It logs targets and rejects unexpected controls or duplicates
per scan. The 68 page scans reported 1,490 passing target checks and 2,862
passing contrast checks. Each open scan covers the popup subtree with the same
rules and fails on any violation or incomplete result.

## The 60 references

| Route and state                        | Trigger           | Instances | Open name                         | Initial focus      |
| -------------------------------------- | ----------------- | --------: | --------------------------------- | ------------------ |
| Overview                               | Copy event        |         4 | Copy event                        | New date           |
| Overview, registration closed          | QR code           |         4 | Join QR code                      | Close              |
| Registrations, unfiltered              | Filter by status  |         4 | Status filter                     | Pending review     |
| Registrations, Confirmed applied       | Status: Confirmed |         4 | Status filter                     | Pending review     |
| Pairings, unpaired (unavailable round) | Print             |         4 | Print preview                     | Close              |
| Pairings, ready (one table)            | Print             |         4 | Print preview                     | By last name radio |
| Pairings, unpaired                     | Change table      |         4 | Change table                      | Current table      |
| Settings, four states                  | Link              |        16 | Edit link                         | Link URL           |
| Settings, four states                  | Cancel event      |        16 | Cancel Friday Night Championship? | Keep event         |

Settings repeats the running timer with valid and invalid Starting table,
then the idle and paused timers. The ready fixture has Casey and Avery at table 7.
Copy uses a synthetic preview with a local start of 2030-01-11 at 18:00.

The [popup checks](../../apps/web/e2e-layout/popups.mjs) retain the trigger
node and its single `aria-controls` ID. Closed buttons have
`aria-haspopup="dialog"`, `aria-expanded="false"` and zero targets. Enter
changes expansion to true and mounts exactly one visible, named dialog with
that ID. Cancel event opens an `alertdialog`. Escape removes the target,
restores false and returns focus to the same button. For example, at 390px
in light mode the Link button referenced `radix-_r_1n_` before, during and
after Edit link. Generated IDs vary between renders. Axe cannot establish
this relationship from a closed snapshot alone.

Both focus destinations must match `:focus-visible`, pass a center hit test
and have an outline at least 2px wide. The [solid-color sampler](../../apps/web/e2e-layout/sample.mjs)
compares inset outlines to the control surface and outset outlines to the
parent surface. It composites alpha in an sRGB canvas. Ratios below and in
the tab table are rounded after comparison.

| Focus sample                               | Before, light / dark | After, light / dark |
| ------------------------------------------ | -------------------- | ------------------- |
| Link trigger                               | 2.46 / 3.22          | 6.07 / 9.30         |
| QR and unavailable print Close             | 2.46 / 2.89          | 6.07 / 8.36         |
| Pending review checkbox, surrounding panel | 2.46 / 2.89          | 6.07 / 8.36         |
| By last name radio, surrounding panel      | 1.53 / 1.61          | 6.07 / 8.36         |
| Selected segmented tab                     | 2.46 / 2.27          | 6.07 / 6.55         |

The radio previously had a 1px native outline. Its before value uses
the computed outline color. For the checkbox, the previous iris-8 color
was compared with the surrounding panel (#fff or #191919) because the
outline sits outside the box. These controls now use
iris-11, with a 3:1 minimum. All other popup return samples measured
6.07 / 8.36. New date, Current table and Link URL measured 6.07 / 8.91.
Keep event measured 6.07 / 8.02.

### Findings inside the popups

- Status and Link opened unnamed dialogs. Each now has an explicit name.
  The status list used `role="group"` on its `ul`, leaving all nine
  `li` elements without a list parent. Restoring the native list removed
  the nine axe `listitem` violations seen in the unfiltered popup.
- The first dark print probe returned 1.16:1 for #eee on white. The
  [harness](../../apps/web/e2e-layout/harness.mjs) had omitted Vite's entry
  stylesheet. With the real sheet CSS linked at `1a7d5615`, the preview
  rendered black on white in both themes. This was a fixture defect.
- With that CSS loaded, axe still flagged `th-has-data-cells` for the
  surname-sorted sheet. The Table column contained only row headers.
  The player now heads the row and the table number is a data cell.
  The sheet retains the bold number and two 42% name columns. The
  [print tests](../../apps/web/src/components/organizer-workspace/tournament-manager/printing/round-print-dialog.test.tsx)
  check row semantics as well as ordering.

## The 64 text samples

| Page states                                                        | Active and inactive tabs                                                 | Instances |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ | --------: |
| Public event, initial and expanded standings                       | Matches and Standings each active once and inactive once per combination |        16 |
| Deck editor, initial, empty previous submissions and invalid paste | Maindeck active and Sideboard inactive, each with a separate zero count  |        48 |

Axe reported a pseudo-element or gradient behind these nodes. The
[tab sampler](../../apps/web/e2e-layout/tab-contrast.mjs) waits for CSS
transitions, captures the real segmented list at CSS scale and decodes
the PNG in Chromium. The pixels include the underlying page, translucent
surface, two identical gray-a3 gradient stops, selected inset `::before`
and hover fill. The selected pill is white in light mode and white at
7% alpha in dark mode. The inactive pill is transparent. Its button
adds gray-a2 on hover.

For each label and count the sampler takes the horizontal midpoint of
its DOM range and checks that pixels at y=5 and y=height−6 agree.
It paints that run's computed text fill over the sampled background in
sRGB and uses axe's contrast calculation. The minimum is 4.5:1. The same
check runs after Home and ArrowRight select each tab in turn, with the pointer
away, over the first tab and over the second. These 48 extra captures
add 144 text samples and 48 selected focus checks. Both tab pairs and
both count spans gave the following results.

| Theme and state                     | Foreground | Painted background | Ratio          |
| ----------------------------------- | ---------- | ------------------ | -------------- |
| Light, active with or without hover | #202020    | #ffffff            | 16.29          |
| Light, inactive                     | #202020    | #f0f0f0 or #f1f1f1 | 14.30 or 14.43 |
| Light, inactive hover               | #202020    | #eaeaea or #ebebeb | 13.54 or 13.67 |
| Dark, active with or without hover  | #eeeeee    | #2d2d2d            | 11.87          |
| Dark, inactive                      | #eeeeee    | #1e1e1e            | 14.37          |
| Dark, inactive hover                | #eeeeee    | #252525            | 13.21          |

Light samples varied by one channel step across positions. The focus
comparison uses the selected surface and computed outline (#5753c6 light,
#b1a9ff dark). The text colors did not need changing.

## Related checks

The eight focused web suites passed 81 tests. The separate dialog focus
suite passed 24 cases in Chromium 151.0.7922.34 and WebKit 26.5. That suite
covers the sidebar and result dialog. The popup and tab measurements above
used Chromium only. The layout suite passed 1,760 combinations across both
engines (40 states × 11 sizes × two themes per engine) and the interaction
checks. The repository check passed 2,406 tests.

```sh
VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/web test \
  tournament-public-results.test.tsx decklist-editor.test.tsx \
  table-tools.test.tsx round-print-dialog.test.tsx data-table.test.tsx \
  tournament-table.test.tsx copy-tournament-dialog.test.tsx join-link-card.test.tsx
pnpm --filter @paper-pairings/web test:layout --focus
pnpm --filter @paper-pairings/web test:layout
VITEST_MAX_WORKERS=2 pnpm check
```

## What stays open

The 124 axe entries remain visible for review. The supplemental checks
cover these rendered states only. They sample flat areas. Glyph
antialiasing, pill edges, shadows and the full focus perimeter need visual
review. Recheck changed artwork, nonzero counts, other variants, zoom, disabled
controls and full keyboard order. The popup test starts on each trigger.
It does not submit, cancel an event, print or exercise service traffic.

This is local browser evidence. Repeat the [manual checks](web-accessibility.md#exceptions-and-manual-checks)
on the identified pilot build with physical devices, voice input and real
screen readers. Spoken names, timing, touch behavior and deployment remain
unverified.
