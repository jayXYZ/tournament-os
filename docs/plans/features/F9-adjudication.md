# F9 · Forfeits, no-shows, double losses and disqualifications

**Draft for review · Milestone 2 · Audit workflows 12 and 24**

A judge finds only one player at table seven. Staff need to award the match
and decide whether the absent player stays in the event. A player leaving
after a played match is a different case. Record the score, then the drop.

## Web actions

Add **Forfeit** and **No-show** to the Pairings match menu and
**Disqualify player** to Registrations. Each action works directly, without
opening a conduct record. Reuse these confirmations when a formal
[penalty](F10-conduct.md) affects a result. Keep the [played score editor](F6-results.md)
for games actually played. All three [organization roles](F7-permissions.md)
can act. Players cannot award results.

| Action                | Match consequence                                                                                   | Participation consequence                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Forfeit               | Select the losing player. Award the opponent the win.                                               | Neither player drops.                                                         |
| No-show               | Select the absent player. Award the opponent the win.                                               | Default to drop. Staff can explicitly keep the player in.                     |
| Both absent           | Record a double match loss. Neither player earns points or wins a game.                             | Show the drop decision for each absent player. Neither advances in a bracket. |
| Disqualification (DQ) | Award a loss only for an unresolved current match with an opponent. Preserve every existing result. | Remove the player from competition and all placements.                        |

Show the round, table, names, current result and reporter where applicable.
Require an explicit selection. Preview the award, drops and bracket effect
before saving. For DQ require a private reason and a separate destructive
confirmation naming the player, even between rounds. Cancel writes nothing.
Show the new result and participation states together after success.

## Result and participation rules

- Forfeit and no-show require two distinct seats in the same active round
  of a live tournament. Verify the expected revision, including no result,
  and the participation states shown. On change, display the latest facts
  and require another review. Reject byes, missed rounds and stale targets.
- Use the [result writer](../../../packages/backend/convex/model/matchResults.ts)
  and roster transitions in one transaction. A single award gives the
  winner three points and the required game wins to zero. For a double
  loss store two explicit losses with no games played. Display **Double
  loss** everywhere. Never infer a draw or accept 0–0–0 as a played score.
  Write the award before dropping anyone to avoid a second concession.
- Append the revision and typed staff audit events with actor, time, affected
  players, previous result and disposition. Keep private reasons out of
  player, public and print data. Preserve the original reporter in history.
  A retry cannot award or drop twice.
- Staff can replace a report with an award or correct an award while the
  round is open. Corrections do not reinstate players. A forfeit or no-show
  blocks pairing breaks and rewind like a played result. Keep the existing
  [correction boundary](../../../CONTEXT.md#structure).
- In a bracket a double loss leaves an empty seat. Apply the
  [scheduled walkover](../../adr/0001-bracket-walkover-to-scheduled-opponent.md)
  next round. No reseeding or loser revival. Offer completion when nobody
  remains. A double loss in the final produces no winner.

## Disqualification

Allow DQ only during play, including between rounds. Remove the player
from ranked output and close rank gaps. Keep completed matches and their
contribution to opponents' tiebreakers. The profile retains the tournament
without a placement. Re-evaluate eligibility before a cut. After a cut,
leave the bracket intact and apply walkovers to vacated seats.

**Proposed for review.** As in the earlier branch, include confirmed
entrants who dropped or were eliminated. DQ survives rewind and cannot be
undone by reinstatement or score correction. Its automatic loss alone
does not block rewind. If that round is deleted the DQ remains, even on
return to registration. Keep the seat occupied and prevent re-entry.

## Reuse and acceptance tests

Review `origin/feat/judge-adjudication` at `6f54f818`. Commits `7627c801`
and `24955a07` contain candidate dialogs, award and DQ logic, backend tests
and browser cases. Port selectively after [F8](F8-late-entry.md). Reconcile
F6 revision checks, F7 access, exact ranking, held cuts and current print
and profile projections. The branch is unmerged.

- [ ] Cover each action in Swiss and elimination, best-of-one, three and
      five. Check keep-in, both absent, chained walkovers and the final.
- [ ] Race a player report against an award or DQ. Test correction, stale
      retries, revoked access, cross-event seats, rewind and a cancelled
      event with a round still marked active.
- [ ] Disqualify before and after the cut, with an unresolved match, a
      reported win and no match. Compare ranks, opponents' percentages,
      bracket, profile, print and audit after completion and rewind.
- [ ] Run browser cases for forfeit, no-show and correction in Pairings
      and DQ in Registrations. Verify each works without a separate report.
