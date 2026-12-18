# Web safe areas and responsive verification

On 2026-12-17 the local browser suite exercised application revision
`63abae38c338350cecdfb715842f80b90b0b63e0`, based on
`dev/pilot-readiness` at `ecb3137fe117fdb23430564a88284033f0ac7b06`.
The full route audit ran first with the original viewport. After it passed,
the implementation enabled `viewport-fit=cover` and the suite repeated the
audit with an assertion on the rendered viewport meta tag. This record covers
local layout behavior. Repeat it on the release revision for roadmap §10.

## Repeat locally

From the repository root with dependencies installed, run

```sh
pnpm --filter @paper-pairings/web exec playwright install chromium webkit
pnpm --filter @paper-pairings/web test:layout
```

The [runner](../../apps/web/e2e-layout/run.mjs) builds the generated TanStack
route tree and application CSS with Vite. Playwright serves the bundle in
memory at `http://layout.test` and blocks other hosts. Each engine starts
with fresh browser storage. [Fixtures](../../apps/web/e2e-layout/fixtures.tsx)
replace the provider and server boundaries. No Clerk account, cloud Convex
deployment, external delivery, Stripe request or stored session is needed.
The site uses its normal theme provider. The suite emulates the OS theme and
sets the CSS inset variables to exercise cutout geometry on desktop engines.

## Coverage

Chromium 151.0.7922.34 and WebKit 26.5 each exercised 37 states in light and
dark at every size below. All 1,184 combinations passed before and after enabling cover.
The suite found no page-level horizontal overflow in those cases. The
interaction checks below passed in both engines. Insets are CSS pixels in
top, right, bottom, left order.

| Viewport   | Insets         |
| ---------- | -------------- |
| 390 × 844  | 59, 0, 34, 0   |
| 844 × 390  | 0, 44, 21, 59  |
| 667 × 375  | 0, 44, 21, 44  |
| 320 × 568  | 0, 0, 0, 0     |
| 568 × 320  | 0, 0, 0, 0     |
| 768 × 1024 | 24, 0, 20, 0   |
| 1024 × 768 | 24, 32, 20, 18 |
| 1440 × 900 | 0, 0, 0, 0     |

The 31 pages below include the development gallery. The root wraps them all.
The admin, convention manager and tournament manager layouts run through their
child pages. The runner checks the route files against its cases and waits
for page-specific content.

| Route or family                                                                                                              | States exercised                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/`, `/settings`, `/users/$publicCode`                                                                                       | Signed-in and guest schedule, privacy settings, player profile                                                                     |
| `/join/$code`, `/invitation`, `/sign-in/$`, `/sign-up/$`                                                                     | Invalid join code, missing invitation reference, auth frames with a tall synthetic panel                                           |
| `/conventions/$conventionId` and `/payment` beneath it                                                                       | Convention details, missing badge order                                                                                            |
| `/tournaments/$tournamentId` and `/payment`, `/play`, `/decklist` beneath it                                                 | Guest and registered event, public matches, missing entry order, signed-out controller, active match, editable and closed decklist |
| `/admin`, `/admin/staff`, `/admin/organization`, `/admin/stripe-return`, `/admin/conventions`                                | Signed-out gate, organizer event list, staff, owner profile, unmatched onboarding return, convention list                          |
| `/admin/conventions/$conventionId` and `/events`, `/registrations`, `/log`, `/settings` beneath it                           | Overview, event and badge controls, empty activity, settings                                                                       |
| `/admin/tournaments/$tournamentId` and `/registrations`, `/pairings`, `/standings`, `/timer`, `/log`, `/settings` beneath it | Live overview, populated roster and tables, blocked and ready round action, countdown, empty activity, settings                    |
| `/dev/theme`                                                                                                                 | Both theme panels in the development-only gallery                                                                                  |

Checks cover page and workspace overflow, usable workspace height, breadcrumb
clipping, insets, sticky bars, measured footer clearance and the desktop tab
bar breakpoint. Wide tables, section navigation and the round timeline retain
their own horizontal scroll containers.

Additional interactions ran on 390 × 844 and 667 × 375 in light mode and
844 × 390 and 1024 × 768 in dark mode. They checked the creation dialog,
user menu, phone navigation sheet where applicable, keyboard opening and
cancellation of round confirmation, focus return, forward and reverse tabbing
through standings, pinned status while scrolling, the last standing and
decklist link, a resized submit bar and toast placement.

## Release and physical checks still open

Record the deployed revision, device, OS, browser and result for each run.

- Rotate a cutout iPhone in Safari and standalone mode in both directions.
  Check expanded and collapsed browser bars, the home indicator, real inset
  changes, larger text, zoom and the software keyboard during deck entry.
- Repeat on Android Chrome with a cutout and gesture navigation. Check the
  organizer sheet, subnav, progress controls, dialogs and table scrolling.
- Exercise live Clerk widgets, real authenticated data, payment return paths
  and server rendering on the pilot build. The fixtures exercise app-owned
  frames and representative states only.
- Complete the wider keyboard, screen-reader, contrast, motion and
  touch-target reviews in [roadmap §10](../../TODO.md#10-design-system-and-platform-polish).
