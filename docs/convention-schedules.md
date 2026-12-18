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
