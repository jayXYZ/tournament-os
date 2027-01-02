# Repeat a weekly tournament

Save the address and venue time zone when you create the first tournament.
For a convention, select that saved venue and check the start. The child
creation form uses the convention's zone and defaults to its venue and start.
A saved event keeps its own schedule.

1. In the tournament's **Settings**, choose **Copy event**. Check the address,
   new date and local start. The suggested date is a week later. A child
   stays under the same convention.
2. Check the registration closing time and the decklist and refund deadlines
   in the displayed venue zone.
   Changing the date resets suggestions. Avoid skipped and repeated times.
   Confirm the deadlines again after edits, then choose **Create draft**.
3. Check the draft settings before publishing. Verify the starting table,
   standings review, registration fields, invitation rule and fee. Share
   the new event link. Issue fresh invitations for an invite-only event.
4. Check the public schedule using the viewer's day. A Sunday night event
   in Los Angeles can appear under Monday in New York. Use the full city
   name and check both time labels.

See [Venue and Tournament Copy](../CONTEXT.md#participation) for the rules.
Each copy is a separate event.

## Repeat the browser check

From the repository root, use Node 24, installed workspace dependencies,
Playwright Chromium, a local Convex binary and two unused consecutive
loopback ports. Adjust the binary path for your machine.

```sh
git rev-parse HEAD
export FIELD_BACKEND="$HOME/.cache/convex/binaries/precompiled-2026-12-17-eff3605/convex-local-backend"
FIELD_PORT=49851 RAYON_NUM_THREADS=2 GOMAXPROCS=2 pnpm exec node scripts/pilot/weekly.mjs
```

Look for both passing starts, one cleanup message and exit status zero.
The [runner](../scripts/pilot/weekly.mjs) uses the
[local pilot harness](rehearsals.md#combined-local-rehearsal) and a
[weekly fixture](../scripts/pilot/weekly-fixture.ts). Keep provider settings
unset. The browser uses the in-memory page origin and synthetic sign-in.
Convex runs locally without crons. The fixture supplies payout readiness,
a personal invitation without mail and schedule controls. The pending
order stops at the internal mutation before any gateway action.
Run the fixed scenario before the spring source closes decklist submissions
at 9:30 pm Pacific on March 3, 2030.

## Local evidence on December 19, 2026

At `cd5b2f96282e2863bd4c09b5fc0ba0571bb66c3c`, the command passed with
Node 24.24.0, pnpm 11.9.0, Chromium 151.0.7922.34 and the binary above.
The New York browser saved a Los Angeles venue on a standalone tournament,
reused it on a convention and accepted the inherited child defaults.
Both real copy dialogs kept 10:30 pm local and suggested 9:30 pm for lists.
Changing the date reset a custom deadline. Both required fresh review
after edits and saved 9:45 pm. The paid child
kept its 8:30 pm refund cutoff.

| Venue Sundays in 2030    | Rejected decklist time | Copied start in UTC |
| ------------------------ | ---------------------- | ------------------- |
| March 3 to March 10      | 2:30 am skipped        | March 11 at 05:30   |
| October 27 to November 3 | 1:30 am repeated       | November 4 at 06:30 |

Local API calls prepared a four-player spring round with a visiting judge,
a shared qualifier answer, fixed seating, a decklist, results and released
standings. The fall source had a pending order and a personal invitation.
Checks before and after browser publication kept those records on the
sources. Each unpublished draft had a fresh public code, no invite link,
an empty field and an unresolved dynamic phase. Both kept the required
qualifier fields, table 31 and standings review. Old and new shared links
resolved separately. Neither the new shared link nor the original personal
invitation admitted the buyer to the invite-only copy through registration or the
paid order mutation. The same buyer could still open the original invitation.

The disposable custom JWT provider preserved the literal `email_verified`
claim. The weekly fixture also supplies `emailVerified` so the synthetic
buyer meets the verified-email requirement. Check the
[hosted identity path](invitation-email.md#rehearsal) separately.

Signed-out pages showed the address, local start, deadlines and empty
standings. The unpublished parent stayed hidden. With a November 4 date
in the schedule URL, selecting Standard and entering mixed-case Los Angeles
with extra spaces left one first-page match. **Load more events** found
the child with Sunday 10:30 pm PST and Monday 1:30 am EST.

The schedule has since stopped listing invite-only events. The runner now
checks that the child is missing, then turns Invite Only off and waits for it to
appear before searching.

This covers local client routes and synthetic data. Hosted authentication,
server rendering, real payments, delivery and deployment remain unverified.
Leave [phones and printed posters](pilot-device-checks.md#organizer-confirmation-and-venue-time)
to the venue.
