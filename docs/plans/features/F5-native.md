# F5 · Complete the native player workflow

**Draft for review · Milestone 1 · Audit workflow 29**

A registered player should be able to submit a deck, follow the event,
review a result and leave early without switching to the website. The
[native tournament screen](../../../apps/native/src/app/tournaments/%5Bcode%5D.tsx)
already handles meetings, the current match, its adjusted clock and reporting.
Preserve free and approval joining, the scanner and the existing web payment handoff.

**Decision for review** — Add four destinations inside a registered event.
Deliver read-only standings and history first, then self-drop and structured
deck editing. Keep the existing timer placement unless it obstructs navigation.
Leave push, native checkout, judge tools and offline writes for separate work.

## Player experience

| Destination | Behavior                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Match       | Default on entry during play. Keep meeting seating, pending pairings, bye, no match, between rounds, result and completion states. Make the current match reachable in one tap.                                          |
| Standings   | Show the latest released completed round, ordered by rank, with record, points, tiebreaks and a way to find my row. State which round the table reflects.                                                                |
| History     | Show my released rounds in order with opponent, score, games drawn and awarded outcomes. Distinguish an unreported match from a loss.                                                                                    |
| Deck        | When collection applies, show my saved boards, exception or empty state, deadline and edit availability. Support adding, removing and changing quantities on both boards, reviewing totals, submitting and resubmitting. |

Use the [registered-player queries](../../../packages/backend/convex/tournaments/player.ts)
and [decklist contract](../../../packages/backend/convex/tournaments/decklists.ts).
Handle empty, loading, refused and retry states separately. No standings
yet is a normal state. Never infer a held pairing from another view.
Keep drafts during tab changes for the same player and event. A new match
invalidates the previous scoreboard. Clear private state on sign-out,
account change or loss of access.

## Writes and recovery

- Provide **Drop from event** away from routine scoring. Offer it only for
  eligible active players during play. Use the [shared confirmation](../../../packages/tournament-core/src/player-view.ts)
  and server-provided `dropWouldConcede`. Warn even during a hold without
  revealing the opponent. Explain how to report a finished match first.
  If the match or consequence changes while confirming, require a fresh
  decision. Guard the write against a stale confirmation at the server.
  The current `dropSelf` takes only a tournament ID. Bind confirmation to
  the reviewed state without exposing a held match ID. Update the web caller
  and shared hook alongside native.
- Disable duplicate submits, wait for authoritative state and retain access
  to permitted results after a drop. On a lost response, refresh before
  retrying. Never queue a drop or report for automatic replay.
- Respect `submissionOpen`, deadline and `expectedRevision`. Keep an unsaved
  draft on network, deadline or revision failure. Offer to review the current
  saved version before replacing it. Surface [F4](F4-decklists.md) feedback
  during entry and on refusal. Structured drafting works without import or
  card data. Submission follows the same tournament legality setting as web.
  If enforcement blocks a save, show why and retain the draft.
- F5 owns navigation and these actions. [F6](F6-results.md) owns score inputs
  and the no-game choice. Avoid duplicating web-only display or scoring logic.

## Acceptance tests

- [ ] Join a free tournament and an approval event. Test a pending entry,
      a meeting, a released round with a time extension, a held cut, a bye,
      a correction, a rewind and final results. Compare history and ranking
      with the same player on web.
- [ ] Drop between rounds, in an unfinished match, after a report and while
      pairings are held. Cancel once, double-tap once and race a new pairing.
      Confirm no unintended concession and no duplicate transition.
- [ ] Submit both boards, reconnect after a lost response, encounter a staff
      edit on another device and cross a deadline while editing. A different
      account on the same device must never see the first player's draft.
- [ ] Test shared state with unit tests and add repeatable [device flows](../../../apps/native/README.md).
      Record iOS and Android results separately, including large text, screen
      reader labels, keyboard dismissal, focus and safe areas. Record any
      platform not exercised. A successful export alone proves only bundling.
