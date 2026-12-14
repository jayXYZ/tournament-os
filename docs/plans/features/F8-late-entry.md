# F8 · Late entry and missed rounds

**Draft for review · Milestone 2 · Audit workflow 7**

Round two has been paired but the sheets are still at the printer. A player
arrives. Staff can show them the cost of entering now, seat them for round
three and leave every table on the sheets intact.

## Admit a late player

1. In **Registrations**, Owner, Admin or Staff chooses **Admit late player**.
   Show remaining capacity. Reuse [Enrollment](../../../CONTEXT.md#participation)
   by name or email, including duplicate checks and later Claim. Require
   a usable event name before confirming an email entry. Never reveal
   whether the address has an account.
2. Preview every generated round, including a held or published open round.
   Show each loss, the resulting record, first eligible pairing and any
   decklist follow-up. In best-of-three, two missed rounds mean two match
   losses, zero match points and four game losses. Allow cancellation
   without creating a guest or taking a seat.
3. Confirm the override with a reason. Recheck membership, capacity, identity,
   phase and the exact rounds previewed. If pairings changed, show a fresh
   preview and ask again. Save one confirmed active seat, its missed rounds
   and an audit entry with actor, time, reason and affected rounds together.
   Return to the roster with the first eligible round visible.

**Proposed admission window.** Allow this only while the first phase is
Swiss, after its first pairing and while another Swiss round remains in
that phase. Include the interval between rounds. A bracket has fixed seats.
Do not extend the planned round count or admit someone directly into a cut.
Before play use normal enrollment. After play starts self-registration
stays closed. Direct attempts to bypass the window must fail.

## Integrate with the field

- Apply the existing organizer fee exemption, seat accounting and identity
  rules. Never promote a waitlisted entry, reverse a rejection, reinstate
  a drop or collect money implicitly. A dropped player uses reinstatement.
  Respect payment guards on any reused entry.
- Keep [F3](F3-check-in.md) frozen during play. Record the late admission
  separately from attendance. A missing list goes to staff review under the
  [decklist policy](../../decklist-legality.md). Keep the player deadline.
- Record one **Missed Round** per absent round, with no opponent, table,
  drawn game or match points, zero wins and the phase's required game wins
  against. Count it in the player's own record and game-win percentage.
  Exclude it from both percentages fed to opponents. It consumes no bye
  and creates no rematch, open table, result slip or editable score.
- Include completed misses in standings used for the next pairing and cut.
  Count the open miss on completion. Preserve historical pairings and the
  release boundary for held rounds. Show **Missed round** in history.
  Exclude the entrant from manual pairing and unpaired-player checks for
  every missed round, even if a previous round reopens.
- On an otherwise legal rewind, keep admission and remove only the deleted
  round's loss. Pair the entrant normally when generating its replacement.
  Reopening round one leaves its loss intact until that round is deleted.
  Returning to registration restores the usual attendance review.

## Acceptance tests

- [ ] Exercise held, published and between-round entry, check-in on and off,
      a full event, the last round, a bracket first, later phases and closed
      events. Race the last seat, advancement and duplicate confirmation.
- [ ] In best-of-three, miss one round then win 2–0. Expect three points,
      50% own GWP and 100% MWP and GWP fed to the opponent. Repeat with
      best-of-one and five, a bye, a cut and a guest Claim.
- [ ] Compare standings from scratch with stored standings after admission,
      completion, rewind and re-pairing. Verify the original table count,
      slips, publication and ability to complete a held round.
