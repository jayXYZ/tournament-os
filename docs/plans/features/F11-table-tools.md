# F11 · Table deadlines and missing results

**Draft for review · Milestone 2 · Web**

At the end of the round, two tables still owe a result. Table seven has
five extra minutes. Table nine is empty. Staff need to know which match
is still being played and which score they need to find.

## Find a table and check its time

- Extend the existing [Pairings search](../../../apps/web/src/components/organizer-workspace/tournament-manager/pairings/pairings-table.tsx)
  to accept a table number as well as player names across the round.
  Show both players and the current score or **Unreported**. Preserve
  search, page and keyboard focus when a dialog closes.
- Keep the [match menu](../../../apps/web/src/components/organizer-workspace/tournament-manager/pairings/manage-match-menu.tsx)
  and [extension dialog](../../../apps/web/src/components/organizer-workspace/tournament-manager/pairings/time-extension-dialog.tsx).
  Staff can grant time directly. The existing extension reason and audit
  entry are sufficient. No additional form is required.
- Show the extension and adjusted local deadline together, for example
  **+5 min · ends 3:47 PM**, in Pairings and
  [Overview's outstanding tables](../../../apps/web/src/components/organizer-workspace/tournament-manager/overview-ledger.tsx).
  Use the [same timer calculation](../../../packages/shared/src/timer-utils.ts)
  as Player View. Show remaining time when paused and a waiting state
  before the clock starts. A grant in overtime counts from the grant.
  Expiry never decides a match.

## Flag an empty table

1. If both players have left without reporting, staff can choose **Mark
   table empty** on an unresolved two-player pairing in the published
   live round. This is a ghost match. A note is optional. When staff
   already know the score, they can enter it directly and skip the flag.
2. Show **Empty · result missing** on the same row in Pairings and
   Overview. Exclude the table from active play and future routine
   [reminders](../../../TODO.md#7-domain-events-and-communications).
   Keep both tables in the example outstanding. The empty table still
   blocks round completion.
3. Choose **Reopen table** if play resumes. Otherwise use normal reporting
   or an explicit [F9 adjudication](F9-adjudication.md). An empty table
   alone is never evidence of a no-show.

## State and recovery

- Apply [F7](F7-permissions.md). Recheck the exact round, match, result
  and flag on save. Record who marked or reopened the table, when and any
  note. Keep this staff-only state separate from results and conduct.
  It changes no score, clock, participation, standings or reporting rights.
- A player report, staff result, award or drop concession clears the live
  flag in the same operation. A later correction never revives it.
  Rewind remains available under the usual rules. Retire flags on rewind
  or cancellation and retain their history. A new match at the same table
  cannot inherit a flag or reminder.

## Acceptance tests

- [ ] Find a table beyond page one. Grant, edit and remove time. Compare
      Pairings, Overview and Player View before the clock starts, while
      paused, after restart and in overtime. Test both themes, keyboard
      focus, narrow layouts and accessible labels.
- [ ] Flag, reopen and flag again. With seven of ten results in and one
      ghost, verify two active tables and three outstanding results.
      Block advancement even when only the ghost remains.
- [ ] Settle by player report, staff entry, no-show, forfeit, DQ and drop
      in separate cases. Verify one result and no stale flag. Complete
      another round without ever marking a table empty.
- [ ] Race flagging against a report, rewind and a second staff edit.
      Reject byes, missed rounds, held or finished matches, foreign IDs
      and revoked access. Verify player, public and print data omit flags
      and notes.
