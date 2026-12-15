# F16 · Native push, result reminders and preferences

**Draft for review · Milestone 3 · iOS, Android, Player View and organizer web**

A player has five extra minutes. Their opponent reports the result before
the adjusted deadline. Neither player should get a reminder, even if a
worker already queued one. A notification from a rewound round must never
open a score form for a different match.

## Choose what arrives

Offer **Notifications** from account settings and inside a registered
event. Show the effective choice, where it came from and **Use account
defaults**. Store preferences per user with overrides keyed to one event.
A convention choice never silently changes a child tournament.

| Notice              | Proposed behavior                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tournament start    | Notify confirmed active entrants once. If pairings are held, say “Tournament started. Waiting for pairings.”                                                                            |
| Pairings published  | Notify assigned players when pairings become visible. If round-one pairings publish at tournament start, send one combined alert. Show a bye without inventing a table.                 |
| Outstanding result  | Offer a reminder to each player still able to report the unresolved match. Respect individual settings and the adjusted clock.                                                          |
| Required operations | Keep live status, cancellation, admission and payment outcomes available in-app. Keep [F15 email](F15-email.md) separate from push preferences. No setting can force device permission. |

A round start alert, if enabled, fires once when the clock first starts.
It never repeats the pairing alert. Resuming or restarting the clock
sends no new alert. Untimed rounds still receive pairing alerts.

**Proposed defaults.** Push starts off. After opt-in, enable tournament
start and pairing alerts. Reminders require player opt-in and an organizer schedule.
Provide separate in-app and push controls for optional categories. Turning
off an alert leaves the underlying match and reporting controls intact.
An event override can narrow a channel. A global channel opt-out always
wins. Show the chosen IANA time zone, initially the device zone, and
optional local quiet hours. Apply them to optional alerts, including
overnight ranges and daylight-saving changes. Suppress pushes during
quiet hours without a catch-up burst. Recheck on dispatch.

## Register an installation

Explain the benefit before requesting OS permission. Handle undecided,
allowed, denied and later revoked states. Offer system settings when
needed. Register the installation, platform, environment, permission
and current provider token against the authenticated account. Refresh
on app resume and token change. Re-registering is idempotent. Detach on
sign-out or account switch, transfer token ownership atomically and retire
only the failed token version on a permanent invalid-token receipt.

**Proposed device rule.** Send to one preferred, enabled installation per
account. Default to the last explicitly enabled device and let the player
switch. Choose another eligible device only before handoff or after definite
non-acceptance. Never resend an accepted or uncertain alert to a second
phone. [F13](F13-outbox.md) owns the logical notice, attempts, receipts,
retry limits and expiry. Keep raw tokens out of logs and client reads.
Document platform build configuration and server-side provider settings
in the [environment contract](../../environment.md).

## Schedule from the table clock

1. In tournament Settings, Owner, Admin or Staff can leave reminders off
   or select a nonnegative whole-minute offset after the adjusted deadline.
   Preview the effective time on the live table. With a 3:00 PM deadline,
   five extra minutes and a two-minute offset, that table is due at 3:07 PM.
   A table without extra time is due at 3:02 PM. Expiry never awards a result.
2. Use [extendRoundTimer](../../../packages/shared/src/timer-utils.ts)
   including overtime credit. No clock or a paused clock means no dispatch.
   On resume, adjustment, restart, extension change, schedule change or
   reopening a [ghost match](F11-table-tools.md), retire the old schedule
   and recompute against current anchors. Schedule from server time. If a
   new deadline is already due, check eligibility immediately.
3. Key the job by round, match and schedule version. At due time and on
   retry, verify the live published pairing, current seats, reportability,
   outstanding result, clock, preferences and absence of an empty-table
   flag. Require [F12](F12-publication.md) access. Skip held pairings,
   byes, missed rounds, departed players and completed matches.
4. Allow one reminder per recipient and channel for the match, even after
   rescheduling. A player report, staff score, concession, adjudication,
   correction, ghost flag, round closure, cancellation or rewind retires
   pending work. A correction cannot resurrect a reminder. Re-pairing at
   the same table creates a new match with its own schedule.

## Open the intended destination

Use a typed destination and an account-bound opaque reference. Include
table and redacted opponent name only for a currently released assignment
when the user permits detailed previews. Default to generic lock-screen
text. Omit staff reasons, credentials, private codes and hidden metadata.
Already delivered previews cannot be recalled.

On cold start, foreground tap or return from sign-in, resolve the target
again under current access. Open the [tournament screen](../../../apps/native/src/app/tournaments/%5Bcode%5D.tsx),
the specific visible round in History, the current match or its result
form. Use the [web handoff](../../../apps/native/src/lib/web-links.ts)
for an accessible convention. When the
target changed, show current allowed state or an unavailable message.
Never submit on tap or reuse an old score draft. Preserve the
[fresh report check](../../../packages/tournament-core/src/player-writes.ts).
Use [F13's toast](F13-outbox.md) for a foreground pairing alert. Suppress
the duplicate system banner. If push fails or is disabled, players can
still find their assignment on Match. Never send a pairing email.

## Acceptance tests

- [ ] Exercise permission denial and recovery, reinstall, token rotation,
      stale receipts, two devices, shared phone and sign-out while queued.
      Verify one accepted push per notice and no cross-account content.
- [ ] Compare manual and automatic publication, byes, missed rounds
      and a cut. Verify printing slips leaves push delivery unchanged.
      Inspect payloads and tap every destination signed out, with the
      wrong account and after access changes.
- [ ] Use a controlled clock for the example, pause, overtime grant,
      restart, removal, opt-out, quiet hours and a daylight-saving boundary.
      Race both players' reports, awards, ghost/reopen and rewind against
      a due job and a retry.
- [ ] Verify actual permission prompts, foreground behavior, background
      delivery and cold-start routing on physical iOS and Android builds.
      Record simulated and provider-confirmed outcomes separately.
