# F12 · Publishing pairings, standings and decklists

**Draft for review · Milestone 3 · Web and native**

Staff can check the next round before posting it. While players wait,
they can still see the standings from the last completed round. When the
organizer completes the tournament, collected decklists appear on the
event page by default.

## Tournament settings

| What appears               | When                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| Pairings and match results | Staff publish each round, or turn on automatic publication.                                       |
| Standings                  | Automatically when each round finishes.                                                           |
| Decklists, if collected    | **At tournament completion** by default. Also offer **At tournament start** and **Keep private**. |

By default, everyone who can open the event page can see published results
and lists. A private event stays private. Before play starts,
[Owner, Admin and Staff](F7-permissions.md) can limit each audience to
**Registered players**. This includes confirmed entrants who later drop
or are eliminated. Hide decklist settings when collection is off.

## Running the event

- **Pairings.** Keep the [existing switch](../../../apps/web/src/components/organizer-workspace/tournament-manager/settings/pairings-publication-card.tsx)
  and **Publish pairings** action. By default staff review new pairings
  first. Once published, players can find their table and report results
  on their phones. Changing the switch affects future rounds only.
- **Standings.** Keep showing the [latest completed round](../../../packages/backend/convex/model/publicResults.ts)
  while the next round is held or in progress. At a cut, wait until the
  playoff pairings are published to reveal who advanced. Rewind falls back
  to the last round that is still complete. There is no separate action
  to publish or hide standings.
- **Decklists.** Players can replace their list before play. Tournament
  start locks player edits. Staff can still correct a list during play.
  By default, [F14](F14-decklist-publication.md) publishes the current list
  when staff complete the tournament. Finishing the last round or cancelling
  the event does not trigger publication.
- **Bad reception.** Staff can [print pairings and result slips](F1-print.md)
  before or after publication and enter scores from returned slips.
  Printing changes nothing in the app. Players with service can keep
  reporting normally.

## Acceptance tests

- [ ] Hold round two. Verify round-one standings stay visible and round-two
      opponents stay hidden. Publish, rewind, correct and pair again.
- [ ] Print a held round. Publish once, take one score by phone and another
      from a slip. Verify both count once and printing sends no alerts.
- [ ] Check audience restrictions on the event page, both player clients,
      profiles and direct queries. An invite alone grants no player access.
      Staff can still inspect held pairings in management views.
- [ ] Enable collection and keep the defaults. Verify lists appear only
      when staff complete the tournament. Repeat with collection off.
