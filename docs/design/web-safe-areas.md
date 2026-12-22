# Web safe areas and responsive verification

This branch implements the web changes in roadmap §8. The integration owner
tracks merge status in the roadmap. These checks cover local layout behavior.
Repeat them on the release revision for [roadmap §10](../../TODO.md#10-design-system-and-platform-polish).

The historical counts below describe their listed revisions. For the
additional producer and phone states, see the [accessibility checks](web-accessibility.md),
[delivery record](../delivery-status.md) and [crew rehearsal](../broadcast.md#rehearse-the-show).

## Results by revision

- On 2026-12-17 the initial audit passed with the original viewport. The
  application then enabled `viewport-fit=cover` at
  `63abae38c338350cecdfb715842f80b90b0b63e0` on pilot base
  `ecb3137fe117fdb23430564a88284033f0ac7b06`. Both runs passed all
  1,184 cases each (37 states, the first eight sizes below, both themes
  and both engines).
- On 2026-12-18 the same two runs passed at
  `b135ebbd6bdcfeeb12172a1f64f09a6128e88ad0`. The original viewport
  run removed only the cover directive from the in-memory bundle and
  checked the resulting meta tag. The other run checked the shipping tag.
  Review then identified a long opponent name that extended beyond the
  manual pairing menu. The initial matrix did not open that menu.
- On 2026-12-18 revision `d58dc606a30a2da2469a477b1d10fa9e36c75799`
  included pilot base `7aeaac0b173a35164f32fed8a7ed82c9a11298ff`,
  the pairing menu fix, narrow card adjustments and the first nine sizes
  below. All 1,368 cases passed with each viewport setting, including
  unpaired players and a ninth size with large side insets. The interaction
  checks, `pnpm check` and `pnpm build:web` also passed.
  Both runs and the repository checks also passed on the documentation
  commit `9be34a8ce9d918a178ce400a9e895841285266a7`.
- On 2026-12-18 revision `42037d33af4c0b1d0aff1e44b01d036322a927c5`
  restored desktop status rows, the sheet width cap and the three-column
  convention summary where space permits. Two new desktop cases exercise
  1024px and 1280px widths without insets. The first exposed 2px of
  gallery pagination overflow, fixed by wrapping the controls. Both
  viewport runs passed all 1,672 combinations each (38 states, 11 sizes,
  two themes and two engines). `VITEST_MAX_WORKERS=2 pnpm check` passed
  2,180 tests and `pnpm build:web` passed.
  The same checks passed again at `a95ea69fdfc8ee676788740484843b9280ac9740`.
  These earlier revisions covered the 31 pages available then.
- On 2026-12-18 revision `95b16303f65fc17a3762c3b5b56425066a72e5ce`
  included pilot base `55fb219a0b79721684bb2d0f01784ccdab6dbba6`.
  It added two states for the new visiting staff route and exercised the
  ready action with a 15-round timeline. Before the fix, a 1024px viewport
  produced a 72–112px tall button depending on the insets. The timeline
  now scrolls independently and the button stays on one line. Each
  viewport run passed 1,760 cases (40 states, 11 sizes, two themes and
  two engines). `VITEST_MAX_WORKERS=2 pnpm check` passed 2,254 tests
  and `pnpm build:web` passed.

## Repeat locally

From the repository root with dependencies installed, run

```sh
pnpm --filter @paper-pairings/web exec playwright install chromium webkit
pnpm --filter @paper-pairings/web test:layout --original-viewport
pnpm --filter @paper-pairings/web test:layout
```

The [runner](../../apps/web/e2e-layout/run.mjs) builds the generated TanStack
route tree and application CSS with Vite. The first layout command omits
the cover directive in memory. The second uses the unchanged application.
Both assert the rendered viewport meta tag. Playwright serves the bundle in
memory at `http://layout.test` and blocks other hosts. Each engine starts
with fresh browser storage. [Fixtures](../../apps/web/e2e-layout/fixtures.tsx)
replace the provider and server boundaries. No Clerk account, cloud Convex
deployment, external delivery, Stripe request or stored session is needed.
The site uses its normal theme provider. The suite emulates the OS theme and
sets the CSS inset variables to exercise cutout geometry on desktop engines.

## Coverage

Chromium 151.0.7922.34 and WebKit 26.5 each exercised 40 states in light and
dark at every size below.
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
| 1024 × 680 | 0, 59, 21, 59  |
| 1024 × 768 | 0, 0, 0, 0     |
| 1280 × 800 | 0, 0, 0, 0     |

The 32 pages below include the development gallery. The root wraps them all.
The admin, convention manager and tournament manager layouts run through their
child pages. The runner checks the route files against its cases and waits
for page-specific content.

| Route or family                                                                                                              | States exercised                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/`, `/settings`, `/users/$publicCode`                                                                                       | Signed-in and guest schedule, privacy settings, player profile                                                                     |
| `/staff/$link`                                                                                                               | Signed-out assignment gate and scorekeeper board with a pending table                                                              |
| `/join/$code`, `/invitation`, `/sign-in/$`, `/sign-up/$`                                                                     | Invalid join code, missing invitation reference, auth frames with a tall synthetic panel                                           |
| `/conventions/$conventionId` and `/payment` beneath it                                                                       | Convention details, missing badge order                                                                                            |
| `/tournaments/$tournamentId` and `/payment`, `/play`, `/decklist` beneath it                                                 | Guest and registered event, public matches, missing entry order, signed-out controller, active match, editable and closed decklist |
| `/admin`, `/admin/staff`, `/admin/organization`, `/admin/stripe-return`, `/admin/conventions`                                | Signed-out gate, organizer event list, staff, owner profile, unmatched onboarding return, convention list                          |
| `/admin/conventions/$conventionId` and `/events`, `/registrations`, `/log`, `/settings` beneath it                           | Overview, event and badge controls, empty activity, settings                                                                       |
| `/admin/tournaments/$tournamentId` and `/registrations`, `/pairings`, `/standings`, `/timer`, `/log`, `/settings` beneath it | Live overview, populated roster and tables, unpaired players, blocked and ready round action, countdown, empty activity, settings  |
| `/dev/theme`                                                                                                                 | Both theme panels in the development-only gallery                                                                                  |

Checks cover page and workspace overflow, usable workspace height, breadcrumb
clipping, insets, sticky bars, measured footer clearance and the desktop tab
bar breakpoint. Wide tables, section navigation and the round timeline retain
their own horizontal scroll containers. On desktops without insets the
suite also checks that the organizer status stays in one row and its
cells fit. The gallery sheet opens at 1280 × 800 in light mode to check
the 384px width cap, Escape and focus return.

Additional interactions ran on 390 × 844 and 667 × 375 in light mode and
844 × 390 and 1024 × 768 in dark mode. They checked the creation dialog,
user menu, phone navigation sheet where applicable, the manual pairing dialog
and its long opponent option, keyboard opening and
cancellation of round confirmation, focus return, forward and reverse tabbing
through standings, pinned status while scrolling, the last standing and
decklist link, a resized submit bar and toast placement.

The phase editor keeps its stacked layout when the inner row is too narrow.
At 1024px, forcing the four-column layout gave the rounds controls 218px
for 262px of content. The desktop player strip reserves its inset even
before it sticks. These checks measure the hydrated application. They do
not cover initial footer clearance before JavaScript measures the bars.

## Follow-up observations

- In an additional 1024px check on `a95ea69f`, a long round timer reading
  `1:20:00` crossed the status cell divider by 4px in both engines. The
  regular fixture uses a shorter timer. Check hour-length values on the
  release build.
- The mobile navigation sheet reserves both side insets even on the left
  edge. Check usable width with large text in landscape. Narrow card actions
  also retain an extra grid gap. If the advance action ever renders nothing,
  check the timer placement because the compact layout positions the last
  child on its own row.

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
