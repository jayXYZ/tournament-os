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

## Web safe areas

The document applies all four safe-area insets. Keep the usual page gutters
inside that space. Use `--safe-height` for full-height workspace surfaces.
Fixed controls and portaled overlays need their own safe bounds because body
padding does not position them. Use the shared dialog, sheet and menu primitives.

Put phone tabs and persistent submit actions in `SiteShell`'s `bottomBar`.
The shell measures the border box on resize. The measured height includes the
home indicator padding and feeds document scroll padding, content clearance
and toast offsets. Render any additional sticky status bar with the shell at
mount and mark it with `data-site-sticky` so keyboard and programmatic
scrolling clear it. The shell discovers these elements when it mounts.

Run `pnpm --filter @paper-pairings/web test:layout` for an isolated browser
check. Add a populated case or an explicit fallback state for every new page
in `apps/web/e2e-layout/run.mjs`. See the [web layout verification record](web-safe-areas.md)
for the route inventory, viewport matrix and physical device follow-up.

## Accessibility and responsive review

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
