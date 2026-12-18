# Schedule convention events

## Create a child tournament

In the organizer workspace, open the convention, choose **Events**, then
**Create event**. Check the venue, time zone and start before saving.
A new tournament starts with the convention's venue and start. A convention
without a venue still supplies its time zone. Check that the proposed start
is still suitable if the convention has already begun.

- Change the date or time to schedule a different slot. Selecting another
  venue keeps the displayed wall time and uses the new venue's zone. Clear
  the venue to choose a zone independently. Avoid times the clock skips or
  repeats. Keeping the original time and zone preserves the exact instant,
  including seconds and the original occurrence of a repeated hour.
- The child creation API takes an optional start in epoch milliseconds.
  Omitting it copies the convention's instant. The web form submits the
  reviewed instant. Updates to the parent refresh the start and venue
  defaults while you edit. An override stays in the form. Saved children
  keep their own schedules.
- Check badge admission windows against the child's actual start. A child
  may fall outside the convention dates. The convention end does not give
  the tournament an end time.
- Attaching or detaching a tournament keeps its venue, schedule and roster.
  Standalone creation still requires a start. Copying a tournament uses
  the source tournament's local clock on the chosen new date, even for a
  child. See [Tournament Copy](../CONTEXT.md#participation).
- Registration-only events always use a standalone roster. They require
  their own start, cannot be attached and never generate a convention
  warning.

## Check your own schedule

Open an event while signed in. Look above the registration or payment
action on the web or in the app. After registration, check the Match view
in the web player controller or the app. The warning also appears on
authorized web invitation previews. It has no effect on eligibility,
approval, fees, refunds, payment, seating or match reporting. Claim still
uses the existing seat and sends no new registration answers. A paid
handoff still opens Checkout on the web.

- **Same start** means another entry at this convention has the same
  scheduled instant, even if the venues show different local times. Open
  applications, waitlists and pending payments count while registration
  is open. They do not guarantee seats.
- **Both underway** means you have active confirmed seats in two live
  tournaments. Their scheduled starts can differ.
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
changes. See [Native player connectivity](native-reconnect.md) for draft
retention and the limits on offline actions.

The check excludes the event itself, other conventions, standalone events,
setup, cleanup, completed and cancelled tournaments, rejected or cancelled
entries, closed queue tickets awaiting removal, and players who have left
active play. A cancelled player can see
a prospective warning when considering re-entry. Cancelling the convention
leaves active children running under [ADR 0003](adr/0003-conventions-shared-paid-event-container.md).

The query reads up to 65 unarchived registration rows for the participant,
including one overflow row. It starts at the target's scheduled time, then
uses the remaining budget for earlier rows, newest first. Up to 64 candidate
tournaments supply the current parent, lifecycle and start. The indexed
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
