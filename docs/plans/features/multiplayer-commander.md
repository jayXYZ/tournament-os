# Multiplayer Commander tournaments

Proposal for [Milestone 5](../../../TODO.md#milestone-5--additional-formats).
Nothing here is approved or built. [CONTEXT.md](../../../CONTEXT.md) stays the
competitive rulebook until an organizer settles the [open
decisions](#decisions-for-the-organizer) and we update it.

The proposal covers free-for-all Commander, where three or four people play
one game and each competes alone. Team events, including Two-Headed Giant,
Draft and mixed-format events have their own roadmap entries. Commander deck
construction checks are out of scope too. The pairing and scoring rules below
never consult them.

Three labels appear throughout. An **assumption** needs checking with an
organizer. A **recommendation** is my pick among the options. A **decision**
(D1 to D12) belongs to the organizer.

## Recommendation in brief

Keep running Commander in a pod-aware tool until an organizer commits to a
pilot. Then build one small format.

- Pods of four, with pods of three when the field does not divide. No byes
  from six players up.
- One game per round. Five points for a win, one for a draw, none for a loss.
- Balance turn order across rounds. Never adjust points for it.
- Rank by match points, then opponents' match-win percentage.
- One player reports. Anyone else in the pod can object until the round
  closes.
- After Swiss, the top four play one final pod.

## Where the one-on-one model stops

I checked `24227329`. The engine assumes two sides in more places than the
pairing code.

| Area        | Today                                                                                                                                                                                                                                           | What a pod needs                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Seats       | Each player's match row stores one `opponentPlayerId` and no turn order ([schema](../../../packages/backend/convex/schema.ts)). `matchPlayers` reads at most three rows ([tournaments](../../../packages/backend/convex/model/tournaments.ts)). | Three or four numbered seats. Opponents derive from the pod.                         |
| Results     | `applyMatchResult` takes two game-win counts and rejects any other number of players ([matchResults](../../../packages/backend/convex/model/matchResults.ts)).                                                                                  | One outcome per seat.                                                                |
| Awards      | A Concession, Forfeit, No-Show or DQ loss gives the one opponent a win and completes the match.                                                                                                                                                 | One seat loses while the others play on.                                             |
| Points      | Win and draw are fixed at 3 and 1. Standings infer a win from exactly 3 points ([standings](../../../packages/backend/convex/model/standings.ts)).                                                                                              | Read the stored outcome. A 5-point win would count as a loss today.                  |
| Tiebreakers | Percentages divide by 3 per match and floor at 0.33. Game wins feed two of the three.                                                                                                                                                           | A lower floor and no game-win columns.                                               |
| Pairing     | Swiss pairs players with a maximum matching and gives one bye to an odd field ([pairing](../../../packages/backend/convex/model/pairing.ts)).                                                                                                   | Groups of three and four.                                                            |
| Playoff     | Each contested bracket match has two players and at most one winner ([singleElimination](../../../packages/backend/convex/model/singleElimination.ts)).                                                                                         | A final with four seats.                                                             |
| Rewind      | Looks at whole-match results only.                                                                                                                                                                                                              | Also check losses awarded to single seats.                                           |
| Views       | Player View, score entry, alerts, match history, printed slips and decklist links assume one opponent.                                                                                                                                          | List every seat in turn order. Drop game percentages from printed standings and CSV. |

Registration, check-in, staff access, the round clock, held pairings,
publication and staff review of standings carry over. Each player still has
one seat per round. Fixed tables work if everyone in a pod who needs one asks
for the same number.

Entering a pod as six one-on-one matches would avoid the new model. It also
gives the winner three wins and invents results between the losers. I would
not do it.

## What published practice says

Checked on 2026-12-29. None of these sources makes this proposal official, and
I make no claim that such an event can be sanctioned or reported to Wizards.

- The [Magic Tournament Rules][mtr] effective 27 February 2026 do not list
  Commander among the formats in section 3.2. Appendix C awards 3, 1 and 0
  match points. Section 3.1 says some tiebreakers may not suit single-game
  matches.
- The [Comprehensive Rules][cr] effective 6 November 2026 make free-for-all
  the default multiplayer Commander setup (903.2). The last player left in the
  game wins (104.2a). A player who loses or concedes leaves the game (104.3a,
  104.5) and the rest continue (800.4). If everyone remaining loses at once,
  the game is a draw (104.4a). Free-for-all seating is random by default
  (806.3).
- Two community documents, the [TopDeck addendum][addendum] and the [cEDH UK
  addendum][uk], share several choices. Both use one-win matches,
  software-assigned turn order, 1 point for a draw, a 0.20 percentage floor
  and playoff seating by seed. TopDeck awards 5 points for a win. cEDH UK
  awards the round count plus one, with a minimum of 5.
- Both addenda generally allow one pod of three per round and give byes to
  anyone left over. cEDH UK makes an exception for small events and recommends
  no byes for up to 20 players. In a drawn playoff game, TopDeck advances the
  highest seed.
- [TopDeck's organizer guide][topdeck] offers full pods with byes, or pods of
  three or five taken from the top or bottom of the standings. Result
  confirmation by the whole pod is optional.
- One [analysis of 648 decisive Swiss pods][seats] put wins at 31.5%, 24.2%,
  24.1% and 20.2% from first to fourth seat. The author found the first seat's
  advantage and the fourth seat's disadvantage statistically significant. The
  data covers competitive events up to January 2023. A store playing casual
  decks may see something else.

## Pod sizes and byes

For `N` active players, use `(4 - N mod 4) mod 4` pods of three and put
everyone else in fours. Five is the exception.

| Active players | Pods       | Bye        |
| -------------- | ---------- | ---------- |
| 3 or 4         | One pod    | None       |
| 5              | One four   | One player |
| 6              | 3, 3       | None       |
| 9              | 3, 3, 3    | None       |
| 10             | 4, 3, 3    | None       |
| 11             | 4, 4, 3    | None       |
| 12             | 4, 4, 4    | None       |
| 13             | 4, 3, 3, 3 | None       |

With one or two active players there is no pod round to pair. Staff complete
the event.

| Option                   | Good                                | Bad                                                    |
| ------------------------ | ----------------------------------- | ------------------------------------------------------ |
| Fours and byes only      | Every game has the same size.       | Up to three people sit out each round with a full win. |
| At most one pod of three | Fewer short pods.                   | Fields such as 13 or 14 still need byes.               |
| **Fours and threes**     | Everyone plays from six players up. | Winning a three is easier.                             |
| Allow fives              | Fewer short pods.                   | Longer games and more waiting.                         |

Assume equal players and no draws. A seat in a four earns 1.25 points on
average, a seat in a three earns 1.67 and a bye earns 5. A short pod is a
small gift. A bye is a large one. I recommend fours and threes at every field
size, with the same points for both so players can add up their own score
(D1). That allows more short pods than either addendum.

Short seats go first to players with the fewest earlier short pods. A bye in a
five-player round goes to the lowest-ranked player without one, as the current
Bye rule says. It counts as a win and adds no opponents. A pod of four that
loses someone to a no-show remains a four in the records.

## Scoring

A pod match is one game. Each seat gets a win, draw or loss.

- One winner. Every other seat loses.
- A draw needs at least two drawing seats. Anyone who had already lost or
  conceded keeps the loss.
- The round clock never sets a result. After the organizer's end-of-round
  procedure, the players still in the game report a draw. A sole survivor
  wins.

| Option                        | Average from a four | Average from a three | Everyone draws |
| ----------------------------- | ------------------- | -------------------- | -------------- |
| 3 for a win, 1 for a draw     | 0.75                | 1.00                 | 1.00           |
| **5 for a win, 1 for a draw** | 1.25                | 1.67                 | 1.00           |

The averages assume equal players and no draws in play. Under 3 and 1, a pod
of four does better by agreeing to draw than by playing. Five points removes
that for an average seat. In a pod of four, a win must pay more than four
points to do so. I recommend 5, 1 and 0 (D2).

Points for elimination order (such as 4, 3, 2 and 1) would separate losing
players. They also reward finishing off a weak opponent over stopping the
leader, and somebody must record every elimination. I would leave them out.

## Turn order

Seat one takes the first turn. Using the win rates above, a player's average
from a decisive game would be 1.58 points in seat one and 1.01 in seat four.
That last figure is almost what a guaranteed draw pays.

| Option                             | Good                                           | Bad                                                                                            |
| ---------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Random every round                 | Simple and matches the default game rule.      | Someone can sit last three times.                                                              |
| **Balance seats over the event**   | Staff can check it by hand. Scores stay plain. | Cannot fully even out three or four rounds.                                                    |
| Pay more for wins from later seats | Targets the imbalance directly.                | Fixes a disputed estimate into the score. The rates above would pay 3.97, 5.17, 5.19 and 6.19. |
| Break ties by seat                 | Leaves points alone.                           | Late seats still lose points.                                                                  |

I recommend balancing (D3). Each played seat adds to a player's **seat load**.

| Pod   | Seat 1 | Seat 2 | Seat 3 | Seat 4 |
| ----- | ------ | ------ | ------ | ------ |
| Four  | 0      | 2      | 4      | 6      |
| Three | 0      | 3      | 6      |        |

In each new pod, the player with the highest load goes first and the lowest
goes last. The round's pairing order breaks ties. Both sizes average 3, so a
player's fair total is three times the rounds counted. A Bye or Missed Round
adds 3. The final uses seed order instead.

Store the seat with every result. After a pilot, publish win rates by seat
before anyone proposes weighted points.

## Pairing

Splitting a field into repeat-free groups is much harder than pairing it, so
the current guarantee of the fewest possible rematches cannot carry over to
large fields. Small fields hit a simpler limit. A repeat-free pod of four
needs players from four different pods in round one. With only three pods in
round one, every four in round two contains a rematch.

Build the pods in this order.

1. Limit short seats to players with the fewest earlier short pods.
2. Minimize the point spread, which is the highest score minus the lowest in
   each pod, summed over all pods.
3. Minimize repeats. Count each earlier meeting of each pair.
4. Give short seats to the lowest players in the pairing order. Compare two
   plans from their lowest short seat up and take the one with the lower
   player at the first difference.
5. Write each remaining plan as one list. Put fours before threes, order pods
   of each size by their first player and keep each pod in pairing order. Take
   the plan with the higher player at the first difference.

The pairing order runs from most points to fewest. Players on equal points are
shuffled from the event seed, except in the last Swiss round, which uses
standings order like today's Power Pairing. The same field, results and seed
always give the same pods.

Search every split for up to 12 players. For larger fields start from the
ordered list, improve it with a bounded set of swaps and never return a plan
worse than the starting one. Staff see the spread and repeats before release
and can edit held pods.

This puts score ahead of rematches, which reverses the current rule (D4). Each
round uses up three opponents, so avoiding repeats first scatters the leaders.
In round three of the example below, it would cut repeats from 9 to 4 but
raise the point spread from 5 to 14.

Use a fixed number of rounds chosen by the organizer (D5). Today's automatic
count assumes that each match halves the unbeaten players.

## Standings

Rank by match points, then opponents' match-win percentage (OMW), then the
existing fixed random value.

- Match-win percentage is points divided by 5 for each round played, with a
  floor of 0.20. Byes and Missed Rounds stay out, as they do now.
- OMW averages every opponent faced. Someone met twice counts twice. Dropped
  players keep feeding it. With no opponents yet, it is 0.20.
- The current 0.33 floor sits above the 0.25 an average player earns in fours.
  It would flatten most of the field to one value. A player who only draws
  earns exactly 0.20.
- Game-win percentages go. A single game repeats the match result.

A third percentage based on opponents' opponents would settle more ties. I
would wait to see how often a cut depends on the random value (D6).

## Reporting and disagreement

| Option                             | Good                        | Bad                                                         |
| ---------------------------------- | --------------------------- | ----------------------------------------------------------- |
| First report stands                | Fast and familiar.          | Three people have no way to contest it in the app.          |
| Everyone confirms                  | Strong agreement.           | Guests cannot confirm. One person leaving stalls the round. |
| **One reports, anyone can object** | Fast when nobody disagrees. | Needs a new disputed state.                                 |

I recommend the third (D7).

1. Any seated player with an account, or staff, reports one outcome per seat.
   The result counts immediately, as it does today.
2. Until the round completes, any seated player can object and say what they
   think happened. That includes the reporter, for typos, and players already
   out of the game. Staff can file one for a Guest.
3. An open objection blocks round completion. It never changes the score.
4. Staff keep the result or replace it, with a note. A replacement is a new
   revision. The journal keeps the reports, objection and ruling.
5. After a ruling, only staff can change that result. Players cannot object to
   it again, even after Rewind.

Everyone listed as drawing must have agreed to an intentional draw or still
been in the game when it ended that way. The report form says so. The app
records outcomes and cannot detect collusion or kingmaking. The organizer
needs a published policy on table talk, concessions and draws (D8).

## Leaving a pod early

These rules replace "the opponent wins" for pods only (D9).

- **Concession.** A player who concedes leaves the game. The pod's report
  records the loss when the game ends.
- **Drop.** An undecided seat takes a loss at once. The others keep playing
  and one of them can still win or draw. A drop also removes the player from
  later rounds. Reinstatement never puts them back in that game.
- **Forfeit.** Staff award one seat a loss. The player stays in the event.
- **No-Show.** Each absent seat takes a loss and drops by default. The rest
  play a smaller game.
- **Disqualification.** An undecided seat takes a loss. A decided pod stands.
- **Last seat.** When these awards leave one undecided seat, that player wins
  an Awarded Result. If they leave none, all lose and nobody scores.
- **Between rounds.** A player who drops with no undecided seat takes no extra
  loss. The next round uses the smaller field.

All seated players still count as opponents, including someone who never
arrived. Late Entry and Missed Round keep their current rules.

## Advancement and the final

| Option               | Good                                                                   | Bad                                     |
| -------------------- | ---------------------------------------------------------------------- | --------------------------------------- |
| Swiss only           | Shortest event.                                                        | Points and tiebreakers pick the winner. |
| **Top 4, one final** | One extra game. Reuses the current cut.                                | Fifth place may miss on tiebreakers.    |
| Top 10               | Seeds 1 and 2 go straight to the final. Two pods fill the other seats. | Two extra rounds.                       |
| Top 16               | Four pods feed the final.                                              | Two extra rounds and a larger field.    |

Start with Swiss only or a Top 4 (D10). A points-bar cut cannot promise four
finalists, so leave it out of the first version. Add 10 and 16 after a pilot
shows the need.

- The cut skips players who have left, so the next active player moves up.
  Once the final is paired, an empty seat stays empty. A final needs at least
  two players when paired. If one qualifies, staff complete the event as
  today.
- The highest seed sits first, then the others in seed order. That rewards the
  Swiss result, and both addenda do it.
- A drawn game does not decide the final. Everyone plays again in the same
  seats, including players who had lost the drawn game. A drop, DQ, Forfeit or
  No-Show lasts through every replay.
- If awards leave every finalist with a loss, the event ends without a winner.
  Today's Double Loss rule does the same.
- If the venue must close, an unfinished game counts as drawn. Staff may award
  the win to the highest seed among the players still in that game (D11). The
  record shows an award. The top seed gains from stalling under this rule, so
  I would use it only as a last resort. TopDeck applies it to every drawn
  playoff game.
- The winner ranks first and the other finalists follow in seed order. Without
  a winner, all finalists rank in seed order. Everyone else comes next in
  their relative Swiss order. A disqualified player has no place, as today.
  The final adds no match points and changes no percentages.

## Corrections and rewind

Keep the current boundaries.

- Staff can correct a result while its round is open. This recalculates the
  round's points and every affected percentage when it completes.
- Staff can also undo a loss given to the wrong seat while the round is open.
  That withdraws any last-seat win it caused. As today, that alone does not
  reinstate a dropped player.
- Rewind removes the current round and reopens the previous one. Its results
  stay. Players can object again unless staff have already ruled.
- A played result, Forfeit or No-Show blocks Rewind. In a pod, that applies
  even when one seat has the loss and the rest are still playing.
- Byes, losses from drops or a DQ, and a last-seat win caused only by those do
  not block it. The drop or DQ survives.
- Removing a round also removes its seat loads, short-pod counts and
  opponents. Pairing again from the same state gives the same pods.
- Rewinding an unplayed final reopens the last Swiss round and restores the
  players who missed the cut. A completed event is final.

## Worked example

Twelve players, three Swiss rounds and a Top 4. The fixed random order is A to
L, with A first. Pods appear in turn order, seat one first. `W`, `D` and `L`
are the outcomes.

### Rounds

Round 1, pairing order `A B C D E F G H I J K L`.

| Pod | Seat 1 | Seat 2 | Seat 3 | Seat 4 | Spread | Repeats |
| --- | ------ | ------ | ------ | ------ | ------ | ------- |
| 1   | A L    | B W    | C L    | D L    | 0      | 0       |
| 2   | E W    | F L    | G L    | H L    | 0      | 0       |
| 3   | I L    | J L    | K L    | L W    | 0      | 0       |

Round 2, pairing order `E L B H C J A F D I G K`. B, E and L have 5 points and
the rest have 0.

| Pod | Seat 1 | Seat 2 | Seat 3 | Seat 4 | Spread | Repeats |
| --- | ------ | ------ | ------ | ------ | ------ | ------- |
| 1   | L L    | H L    | B W    | E L    | 5      | 1       |
| 2   | C D    | J D    | F D    | A L    | 0      | 1       |
| 3   | D L    | G L    | K W    | I L    | 0      | 1       |

In pod 2, A lost before time ran out. C, J and F were still playing, so they
drew. In pod 3, D dropped during the game and took a loss. G, K and I played
on and K won.

Round 3 has 11 active players, so one pod has three seats. The pairing order
is the standings, `B L E K C J F H I A G`. Nobody has had a short pod.

| Pod | Seat 1 | Seat 2 | Seat 3 | Seat 4 | Spread | Repeats |
| --- | ------ | ------ | ------ | ------ | ------ | ------- |
| 1   | K L    | B L    | L L    | E W    | 5      | 4       |
| 2   | H W    | I L    | A L    | G L    | 0      | 2       |
| 3   | F W    | C L    | J L    |        | 0      | 3       |

K opens pod 1 with a seat load of 8. B, L and E all have 6, so the pairing
order seats them.

### A disputed result

L first reports a win in round 3, pod 1. B objects and names E. The round
cannot complete. Staff ask the pod, record E as the winner and add a note.

|          | L's report           | After the correction |
| -------- | -------------------- | -------------------- |
| Top four | L 10, B 10, F 6, E 5 | E 10, B 10, F 6, L 5 |
| Top seed | L                    | E                    |

The same four advance, but L falls from first seat in the final to last.

### Swiss standings

Match-win percentage (MWP) is points over 5 times rounds played, or 0.20 if
that is higher. The sum column adds the MWP of every opponent.

| Rank | Player      | Seats         | W-L-D | Points | MWP | Sum / opponents | OMW      | Seat load |
| ---- | ----------- | ------------- | ----- | ------ | --- | --------------- | -------- | --------- |
| 1    | E           | 1/4, 4/4, 4/4 | 2-1-0 | 10     | 2/3 | 18/5 / 9        | 40.0000% | 12        |
| 2    | B           | 2/4, 3/4, 2/4 | 2-1-0 | 10     | 2/3 | 49/15 / 9       | 36.2963% | 8         |
| 3    | F           | 2/4, 3/4, 1/3 | 1-1-1 | 6      | 2/5 | 11/5 / 8        | 27.5000% | 6         |
| 4    | L           | 4/4, 1/4, 3/4 | 1-2-0 | 5      | 1/3 | 61/15 / 9       | 45.1852% | 10        |
| 5    | H           | 4/4, 2/4, 1/4 | 1-2-0 | 5      | 1/3 | 53/15 / 9       | 39.2593% | 8         |
| 6    | K           | 3/4, 3/4, 1/4 | 1-2-0 | 5      | 1/3 | 3 / 9           | 33.3333% | 8         |
| 7    | C           | 3/4, 1/4, 2/3 | 0-2-1 | 1      | 1/5 | 37/15 / 8       | 30.8333% | 7         |
| 8    | J           | 2/4, 2/4, 3/3 | 0-2-1 | 1      | 1/5 | 34/15 / 8       | 28.3333% | 10        |
| 9    | G           | 3/4, 2/4, 4/4 | 0-3-0 | 0      | 1/5 | 43/15 / 9       | 31.8519% | 12        |
| 10   | D (dropped) | 4/4, 1/4      | 0-2-0 | 0      | 1/5 | 9/5 / 6         | 30.0000% | 6         |
| 11   | A           | 1/4, 4/4, 3/4 | 0-3-0 | 0      | 1/5 | 13/5 / 9        | 28.8889% | 10        |
| 12   | I           | 1/4, 4/4, 2/4 | 0-3-0 | 0      | 1/5 | 7/3 / 9         | 25.9259% | 8         |

To check L by hand, take opponents I, J and K, then H, B and E, then K, B and
E. Their MWPs are 1/5, 1/5, 1/3, 1/3, 2/3, 2/3, 1/3, 2/3 and 2/3. The sum is
61/15. Divided by nine opponents, that is 45.1852%, enough to put L ahead of H
and K for the last place in the final.

### Final

The seats are E, B, F, L. The first game ends with all four players drawing,
so they play again. F wins. The final order is F, E, B, L, then H, K, C, J, G,
D, A, I. Everyone keeps their Swiss points and percentages.

## Acceptance tests

These become the engine's first fixtures if the proposal is approved.

| #   | Given                                                       | Expect                                                                                                                                           |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Every field size from 3 to 2,048                            | The formula's pod count. Everyone is seated once. Only five players produces a bye.                                                              |
| 2   | The worked example                                          | Every pod, seat, score, fraction and rank above.                                                                                                 |
| 3   | Up to 12 players with any history                           | The plan equals an exhaustive search.                                                                                                            |
| 4   | More than 12 players                                        | The plan is no worse than the ordered starting plan. Repeating it gives the same pods.                                                           |
| 5   | Players with unequal short-pod counts                       | No one gets another short seat while an eligible player has fewer.                                                                               |
| 6   | Seat loads 8, 6, 6 and 6                                    | The 8 sits first. Pairing order decides the rest.                                                                                                |
| 7   | Two winners, one drawing seat, a missing seat or a stranger | The report is refused.                                                                                                                           |
| 8   | A draw after one player has lost                            | The survivors get 1 point each. The other gets 0.                                                                                                |
| 9   | Two reports at once                                         | One is stored. The second player sees it and can object.                                                                                         |
| 10  | An open objection                                           | Round completion is refused until staff rule. The journal keeps every step.                                                                      |
| 11  | A drop with three others playing                            | One loss. The pod stays open and accepts a winner.                                                                                               |
| 12  | In Swiss, drops or no-shows leave one seat                  | That player gets 5 points as an Awarded Result. With nobody left, all get 0.                                                                     |
| 13  | A DQ after a pod is decided                                 | The result and opponents' percentages stand.                                                                                                     |
| 14  | One no-show in an unfinished pod                            | Rewind is refused. If drops alone caused every loss, Rewind succeeds even after a last-seat win. The drops survive.                              |
| 15  | Correct round 2, complete it and pair again                 | Points, OMW, seat loads and pods match an event that had the correct result all along.                                                           |
| 16  | The second seed drops before and after the final is paired  | Before, fifth place moves up and the second seed ranks fifth. After, the seat stays empty and they rank as a finalist. Every place is used once. |
| 17  | A drawn final                                               | It cannot complete without a winner or a staff award. A replay keeps the seats and any awarded loss.                                             |
| 18  | Every finalist takes an awarded loss                        | The event completes without a winner. Finalists rank first to fourth in seed order.                                                              |
| 19  | Rewind reopens a disputed result and an undisputed one      | Players can object only to the second.                                                                                                           |
| 20  | A one-on-one event                                          | Pairings, points, tiebreakers, awards and exports are unchanged.                                                                                 |

A rehearsal should also cover a printed pod slip, a Guest in a disputed pod
and a held pod edited by staff.

## If it goes ahead

| Approach                    | Verdict                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Stay with a specialist tool | Right until an organizer commits. The [December audit](../../repository-audit-2026-12-17.md) opens with the same advice. |
| Separate pod tables         | Isolates the new code but duplicates rounds, publication, recovery, history and printing.                                |
| **Extend the match model**  | Recommended. A match gains numbered seats and one outcome per seat. Two-player matches use the same rows.                |

Add pod Swiss and pod final as phase types with their own scoring settings.
Record the cause of a loss on the seat, not only on the match. Keep the
pairing and standings rules as pure functions so the worked example can test
them without a database. Reset and reseed pre-production data instead of
migrating it.

Build in this order, with each step usable for review.

1. Settle the decisions and update CONTEXT.md.
2. Pairing, seating and standings functions with tests 1 to 6.
3. Storage, reporting, objections, early exits and rewind.
4. Web, native and printed views. Alerts and history show the full pod.
5. A synthetic rehearsal, then a free pilot with a paper backup.

## Assumptions to check

- The first event has 12 to 32 players, runs three or four Swiss rounds and is
  free and independent.
- Players accept assigned turn order.
- One device per pod is enough to report.
- The organizer has someone who can rule on disputes and draws.
- Staff check decks outside the app. Commander is not one of today's formats.

## Decisions for the organizer

The recommendations stand in for answers only while we discuss this.

| #   | Question                                             | Recommendation                                      | Changes a current rule                        |
| --- | ---------------------------------------------------- | --------------------------------------------------- | --------------------------------------------- |
| D1  | Pods of three, or byes? Equal points at both sizes?  | Threes, equal points                                | Bye                                           |
| D2  | What is a win worth?                                 | 5, with 1 for a draw                                | Match Points are 3, 1 and 0 on every event    |
| D3  | How is turn order set?                               | Balanced seat load                                  | New rule                                      |
| D4  | Which comes first, close scores or fresh opponents?  | Close scores                                        | Rematch Avoidance                             |
| D5  | How many rounds, and how long?                       | Organizer sets both before registration opens       | Automatic round count                         |
| D6  | Is one percentage enough to break ties?              | Yes for a pilot                                     | Tiebreakers and the 0.33 floor                |
| D7  | Can one player report for the pod?                   | Yes, with objections                                | Reported Result                               |
| D8  | What table talk, concession and draw policy applies? | Organizer publishes one                             | None. Floor policy                            |
| D9  | Do the others play on when someone leaves?           | Yes                                                 | Concession, Forfeit, No-Show, Double Loss, DQ |
| D10 | Is there a final?                                    | Top 4                                               | Adds a pod phase beside the Bracket           |
| D11 | What if the final cannot finish?                     | Highest seed among those who drew, as a last resort | Brackets have no draw                         |
| D12 | Who will run the pilot, and on what date?            | Do not start building without an answer             | None                                          |

[mtr]: https://media.wizards.com/ContentResources/WPN/MTG_MTR_2026_Feb27_EN.pdf
[cr]: https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt
[addendum]: https://topdeck.gg/mtr-ipg-addendum
[uk]: https://cedh-uk.github.io/mtr-ipg/mtr/
[topdeck]: https://topdeck.gg/help/running-commander-tournament
[seats]: https://topdeck.gg/articles/first-player-adv-silicon-dynasty
