# F14 · Publish collected decklists

**Draft for review · Milestone 3 · Web and native**

When staff complete a tournament that collects decklists, players can
open **Decklists** on the event page and look up a player's maindeck and
sideboard. Staff have no extra approval or publishing step.

## Editing and locking

- Before play, players can edit and resubmit their list. Each successful
  submission overwrites the previous list. Keep one current list per entry
  and no history of player edits. A failed save leaves the saved list intact.
- Starting the tournament makes the list read-only for players, even while
  round-one pairings are held. An optional earlier submission deadline
  still applies. Publication timing never changes who can edit.
- During play, staff can correct an active player's list with a reason.
  Readers always see the current list once published. Keep the original
  supplied to staff and the reason private.

## When lists appear

Show the [F12 setting](F12-publication.md) on web and native so players
know when others can see their list.

| Setting                            | What happens                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| At tournament completion (default) | Lists appear when the organizer completes the tournament. Cancellation leaves them private. |
| At tournament start                | Lists appear when play starts. Rewinding round one closes access until play starts again.   |
| Keep private                       | Only the submitting player and event staff retain their existing access.                    |

Use the tournament's actual state, independent of the scheduled start,
submission deadline and pairing releases. If collection is off, omit
the setting and the shared lists. A cancelled event keeps only lists
that were already visible.

## Which list appears

Read the [current submission](../../../packages/backend/convex/model/decklists.ts)
directly. Keep [F4's existing checks](../../decklist-legality.md). A
catalog refresh alone never changes what was submitted.

**Proposed eligibility.** Include dropped and eliminated players. Skip
disqualified players, missing lists, paper or guest exceptions, illegal
lists and unresolved card names. An unverified verdict alone does not
exclude a list. For example, Draft and Sealed require manual pool checks.

## Reading a list

Show a searchable player list on the event page and in Player View.
Open a read-only maindeck and sideboard with card names, quantities and
totals. Keep the player's own editor separate. Check audience access on
the server for both search and direct links. Return only safe display
names and recognized card entries. Omit pasted text, private notes,
review flags and contact details.

## Acceptance tests

- [ ] Submit two different lists before play. Verify only the second
      remains. Start with pairings held and try to save an open player
      draft. Verify the server refuses it and staff can still correct the list.
- [ ] Finish the last round, then complete the tournament. Verify the
      default publishes once at completion with no extra staff action.
- [ ] Test early publication, a staff correction, round-one rewind,
      restart, cancellation, private lists and disabled collection.
- [ ] Compare a corrected list, a Limited list, a paper exception and a
      missing list. Verify the reader sees only the intended boards.
- [ ] Open a restricted link as a player, spectator and invite holder.
      Check the returned fields and preserve any unsaved player draft.
