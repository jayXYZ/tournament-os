# Team competition

**Proposal · Awaiting organizer decisions**

Start with three-player Team Sealed. Two teams meet, each player faces the
opponent in the same position, and the team with more match wins takes the
round. The app keeps today's one-on-one match for each position and adds a team
above it for pairing, scoring and advancement.

Nothing here is built. The current rules in [CONTEXT.md](../../../CONTEXT.md)
stand until organizers settle the [open decisions](#decisions-for-organizers).
Multiplayer Commander and Draft are separate proposals, and this one depends on
neither. The app does not sanction events or report them to Wizards. Use the
Wizards workflow for a sanctioned event.

Code references describe `main` at `24227329`. External rules were read on
2026-12-29.

## What the official rules settle

The [Magic Tournament Rules](https://media.wizards.com/ContentResources/WPN/MTG_MTR_2026_Feb27_EN.pdf)
(MTR), effective 27 February 2026, cover these points.

| Topic                  | Rule                                                                                                                            | Section    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Membership             | Two or three members, depending on the format. A person can be on only one team per event.                                      | 8.2        |
| Positions              | Teams name players A, B and C at registration and keep those positions all event. A plays A, B plays B and C plays C.           | 8.2        |
| Drops                  | If one player drops, the whole team drops.                                                                                      | 8.2        |
| Disqualification       | If one player is disqualified, the whole team is disqualified.                                                                  | 8.2        |
| Tiebreakers            | Game points are not used. Only the overall match result counts.                                                                 | Appendix C |
| Round and cut guidance | Count each team as one player.                                                                                                  | Appendix E |
| Constructed decks      | When all members play the same format, no two decks on a team may share a card except basics. Mixed formats skip this check.    | 8.4        |
| Sealed pools           | Every card goes to one player's deck or sideboard and stays there. Regular events without decklists allow swaps between rounds. | 8.6        |
| Communication          | Teammates may talk, except one who may have learned hidden information while a teammate is still playing.                       | 4.6, 8.3   |
| Sanctioning minimum    | Four teams and two rounds.                                                                                                      | 10.1, 10.2 |

Wizards' [Team Sealed page](https://magic.wizards.com/en/formats/team-sealed-deck)
adds that a team wins once two of its players win their individual matches.

I found no rule in either source for 1–1–1, for a team ahead 1–0 with two
draws, or for a third match still running after two wins. Those answers below
are proposed app rules.

## Formats compared

| Format                               | How it plays                                                     | What the app lacks beyond teams                                                      | Recommendation              |
| ------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------- |
| Team Sealed, three players           | Three one-on-one matches from a shared pool                      | A pool-building clock and seating by team                                            | **First**                   |
| Team Constructed, one format         | Three one-on-one matches with no shared cards across the decks   | A legality check across three lists                                                  | Second                      |
| Team Constructed, format by position | For example, A plays Standard, B Modern and C Pioneer            | A format per position. Today the event has one, and every list is checked against it | After the second            |
| Two-Headed Giant                     | Two players a side share one game, one result and one life total | A match with four players and one score. Result entry requires exactly two today     | Separate follow-up          |
| Team draft or a drafted playoff      | A draft before each match or stage                               | Draft seating, timing and recovery                                                   | Wait for the Draft decision |

Wizards runs three-player Limited at its large events. It scheduled
[Team Limited in 2026](https://magic.gg/news/assemble-for-magic-spotlight-marvel-super-heroes-in-las-vegas-and-brussels)
and has [three such events planned for 2027](https://magic.wizards.com/en/news/announcements/everything-new-for-competitive-play-in-2027).
That does not show demand at a pilot store, so ask before building. If
the store wants Two-Headed Giant instead, revisit this order. Its scoring is
simpler, but the two-player rule runs through reporting, corrections, printing
and Player View.

Other organizer software sets useful expectations. [TopDeck.gg](https://topdeck.gg/blog/team-events-open-beta-20260702)
opened a team beta in July 2026. It ranks teams, seats teammates at adjacent
tables, locks rosters at round one and applies byes and drops to the team.
[Melee](https://help.melee.gg/docs/setting-up-team-tournaments/) says it does
not technically support team events and describes a workaround where one player
registers for everyone.

### Try the demand first

A store can rehearse this today with a test event. Add each team as one guest,
use best of five, and enter position wins as game wins and drawn positions as
drawn games. Best of three would refuse a 3–0 sweep. A bye shows as 3–0. This
has three known gaps:

- Tied teams can be separated by position wins, because the app ranks on
  game-win percentage after opponents' match-win percentage. The MTR does not
  use game points in team events.
- Members get no pairing, reporting or history of their own.
- A drop, penalty or correction names the team and never the player.

Use it to learn whether people come and which decisions they argue about. Do
not use it where tiebreakers award prizes.

## First version

**Included**

- Free Team Sealed events with exactly three players per team and best-of-three
  position matches.
- Staff build teams from confirmed individual entries and assign A, B and C.
- Swiss rounds with an optional top-N cut to single elimination, or straight
  single elimination. Each team keeps the same card pool throughout.
- Player and staff reporting, corrections, team byes, drops, disqualification,
  reinstatement and rewind.
- Team standings, pairings by team and by player, and printed sheets.
- At most 64 teams (192 players) until larger fields are measured.

**Left out**

- Paid entry, captain-created teams, team invitations and late entry.
- Substitutes after round one is paired.
- Player Meetings, because they seat two players per table alphabetically.
- Manual re-pairing of individual positions. Staff break and re-pair whole
  teams in a held Swiss round with no entered result. Bracket opponents stay
  fixed, as today.
- Manual table moves and swaps, because moving one table would split a team
  match. A fixed table request still moves the whole match while the round is
  held and neither the team match nor any position has a result or award.
- A pool-building clock. Staff time it outside the app. MTR Appendix B gives
  Team Sealed 20 minutes for deck registration and 60 for construction, plus 15
  on a new set's release weekend.
- Multiple Swiss phases and match-point cuts.
- The CSV export, whose agreed columns describe one player.
- Collected decklists. Limited lists already need staff review against the
  pool, and the app has no shared pool to compare three lists with.

The server must refuse each excluded action for a team event. Hiding a button
is not enough.

## How the model changes

Today one registration is the person, the competitor and the ranked row. The
[schema](../../../packages/backend/convex/schema.ts) keys match players,
standings, cuts and Player Meeting seats to it. A team event has to separate
the person from the competitor.

Keep one registration per person. That preserves approval, Guest Claim, private
answers, conduct history and the one-entry-per-event check. Add four tables.
The names are provisional.

| Table                 | Holds                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teams`               | Event, name, participation status, elimination round, fixed random tiebreaker                                                                                                      |
| `teamMatches`         | Round, both teams (one for a bye), bracket seat, status, current result revision                                                                                                   |
| `teamResultRevisions` | Append-only team results with outcome, points, position wins, kind, actor, reason and the position revisions used                                                                  |
| `teamStandings`       | One row per team per completed round, with rank, record, points, opponents, byes, opponents' match-win percentage, participation and playoff status, and the values staff released |

Add an optional team ID and position to each registration, indexed by team. One
person then has at most one team, and any entry leads straight to it. The team
row does not repeat its members.

Add an optional team match ID and position to `tournamentMatches`. Each
position match is then an ordinary match with two player rows, its own table,
clock extension and result history. Individual events leave all these fields
empty.

A position match also needs a **closed** state that records why it closed: the
round completed, or a team award settled it. A closed match has no winner or
score. Reminders, time extensions, Ghost Match flags, history and print must
treat it as finished, and the rewind check must not read it as an entered
result. An undecided team match has no current result revision. If a correction
makes it undecided again, clear that pointer and keep the history.

An event chooses individual or team competition before publication and cannot
change it after the first entry. Existing data needs no migration. Reset the
development database if a required field is added.

**Why not make the team one registration?** Pairing and standings would work
almost untouched. But a registration belongs to one Participant, so the captain
would own the team's conduct record, profile history, Claim and private
answers. Teammates would have no Player View and could enter twice.

### Which code can be reused

| Area                                                                                                                                                                                                             | Reuse                                                   | Change                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [Swiss pairing](../../../packages/backend/convex/model/pairing.ts)                                                                                                                                               | Bye choice, point groups and rematch avoidance          | Accept a generic competitor instead of a registration. Write one team match and three position matches per pairing |
| [Match results](../../../packages/backend/convex/model/matchResults.ts)                                                                                                                                          | Score validation, revisions and audit for each position | Recalculate the team result in the same transaction                                                                |
| [Standings](../../../packages/backend/convex/model/standings.ts)                                                                                                                                                 | Exact fractions, the 0.33 floor and bye exclusion       | Rank teams on match points, opponents' match-win percentage, then the fixed random value                           |
| [Cuts](../../../packages/backend/convex/model/cutoffs.ts) and [brackets](../../../packages/backend/convex/model/singleElimination.ts)                                                                            | Boundary, seeding and walkover rules                    | Read teams and `teamStandings`                                                                                     |
| [Participation](../../../packages/backend/convex/model/participation.ts)                                                                                                                                         | Status vocabulary and elimination stamps                | One operation updates the team and all three registrations. Refuse single-player changes                           |
| [Progression](../../../packages/backend/convex/model/progression.ts)                                                                                                                                             | Round steps, holds and rewind order                     | Count unresolved teams, not unresolved positions. Resolve the round count from teams                               |
| [Table planning](../../../packages/backend/convex/model/fixedTables.ts)                                                                                                                                          | Unique numbers and absolute fixed requests              | Reserve three adjacent numbers per team match                                                                      |
| [Player View](../../../packages/backend/convex/model/playerView.ts), [public results](../../../packages/backend/convex/model/publicResults.ts) and [print](../../../packages/backend/convex/model/roundPrint.ts) | Release rules, name redaction and result permissions    | Show both teams, all three positions and the team score                                                            |

`teams.participationStatus` decides who can be paired. The member registrations
carry a copy because existing readers use it. Tests must prove the four rows
never disagree.

Position matches never write `roundStandings`. A team event has no individual
standings.

## Rules to agree

"Seat" already means an admission place, a bracket slot and a Player Meeting
chair in CONTEXT.md. Use **position** for A, B and C. Use **team match** for
the whole contest and **position match** for each part. CONTEXT.md also uses
"team" for an organization's staff, so screens should say "organizer team"
there.

### Membership and positions

1. Every player registers individually. Capacity counts players and must be a
   multiple of three, from 6 to 192.
2. Staff assemble teams while registration is open. A player can be on one
   team.
3. Starting needs at least two complete teams. Today's check for two players
   would let one team through. The event also cannot start while an active
   entrant has no team, a team is short, a position is empty or a name is
   missing. With check-in on, a team is ready only when all three players are.
4. Pairing round one locks team names, members and positions. Rewinding round
   one returns to registration and unlocks active teams. A dropped team stays
   intact until it is reinstated. A disqualified team stays locked.
5. Cancelling or rejecting an active entry before round one removes that player
   from the team. The team is then short and cannot start until staff fill the
   position. Refuse to cancel one player on a dropped team. Reinstate the team
   first.

### Pairing and tables

Teams follow today's Swiss rules. Match points form the groups, repeat opponents
are avoided across all Swiss rounds, and the lowest-ranked team without a bye
gets the odd bye. The MTR is [silent on both](../../research/mtr-pairing-bye-dq-walkover.md).
A bye awards three team points and creates no position matches.

A team match takes three adjacent tables in A, B, C order. A fixed table
request from player B at table 20 puts the match at 19, 20 and 21. Requests
within a team match conflict if they imply different blocks. Requests in
different team matches conflict if their blocks overlap. In either case, or if
a block would go below table 1 or above 9999, refuse the draw and identify the
entries for staff, as today.

### Scoring

A position match is won, lost or drawn under the phase's best-of rule. Compare
position wins to get the team result. A position Double Loss gives neither team
a win. Equal wins make a draw unless all three positions are Double Losses.

| Position results for Team One                   | Team result | Team points |
| ----------------------------------------------- | ----------- | ----------- |
| 2 wins, any third result                        | Win         | 3–0         |
| 1 win, 2 draws                                  | Win         | 3–0         |
| 1 win, 1 loss, 1 draw                           | Draw        | 1–1         |
| 1 win, 1 draw, 1 Double Loss                    | Win         | 3–0         |
| 1 win, 2 Double Losses                          | Win         | 3–0         |
| 1 win, 1 loss, 1 Double Loss                    | Draw        | 1–1         |
| Draws and Double Losses only, at least one draw | Draw        | 1–1         |
| 3 Double Losses                                 | Double Loss | 0–0         |

A team match is **decided** when any of these is true:

- All three positions have a result.
- The lead in position wins is larger than the number of unresolved positions.
- A [team award](#team-awards) settles it.

At 2–0 the third match cannot change the winner. At 1–0 with one draw it still
can. The round needs every team match decided. Players may finish and report a
third match until the round completes, but result reminders for it stop.
Completing the round closes any match still open.

In single elimination no position match may be drawn, so three played positions
always produce a winner. Refuse a position-level Double Loss there, because it
could leave the teams 1–1. Staff can still record a Double Loss for both teams.

Swiss standings use team match points, then opponents' match-win percentage,
then the fixed random value. Skip both game-win percentages. Playoff standings
keep today's order. Teams rank by how far they advanced, then by those
tiebreakers within each group. Teams outside the bracket keep their Swiss
order. A champion therefore ranks first even with fewer points than the losing
finalist.

### Reporting and disputes

- Either player in a position match reports it. Teammates cannot report for
  each other. The result counts at once, as it does today.
- Each save recalculates the team result in the same transaction. Two positions
  reported together must both survive.
- The app has no separate dispute state. Players call staff, and an organizer
  corrects the position while the round is open.
- Every correction and team award pins all three position revisions and the
  team revision shown on screen. The save is refused if any of them changed. It
  is also refused if either team's participation or the round changed. Awards
  check participation today. Score corrections need that check added.
- An assigned scorekeeper may enter a missing position score. Corrections and
  team awards stay with organizers.
- A forfeit can apply to one position or the whole team. The form names the
  scope and shows the resulting team score before saving.

### Team awards

Position scores alone cannot express a team concession. Suppose the leaving
team has one win and one draw with C unfinished. Giving C to the opponent would
make it 1–1–1, a draw, although one team has quit.

Store the award on the team match. It overrides the position count, keeps every
reported position and closes the rest. The closed positions stay closed through
a rewind. No position score can be entered or changed while an award stands.

Only an organizer can replace an award, with a reason. A bye or Walkover cannot
be replaced, because it has no positions to play. Break the held Swiss pairing
or rewind instead. Otherwise they either record a different award or return to
the position count. Returning reopens the positions the award closed, and staff
resolve them. To correct a score under an award, return to the position count
first. Team awards are bye, concession, forfeit, No-Show, Double Loss and
disqualification. A concession comes only from a drop. If a team gives up the
match but stays in the event, staff record a forfeit.

A drop, absent player or disqualification never overturns a team match that is
already decided. If A and B have won and C never appears, the team keeps its
win and three points. C takes a position loss, so the score becomes 2–1. The
team drops unless staff keep it in.

### Drops, absences and disqualification

- **Drop.** Any player can drop, and the review must say that all three players
  leave. An undecided team match becomes a team concession. A decided one
  stands.
- **Absent player.** Staff choose between a position loss with the team staying
  in, and a No-Show that drops the team. If the team match is undecided, the
  drop gives it to the opponent as a team No-Show. If both teams have absent
  players and both drop, staff record that in one decision and an undecided
  match becomes a team Double Loss. If only one team drops from an undecided
  match, the other wins. The drop settles the match before any position loss
  counts, and every open position closes without a score. The drop is the
  default in MTR 2.10 and in the current No-Show form.
- **Disqualification.** All three players leave the standings and lower teams
  move up. An undecided current team match is lost. The private ruling names
  only the player responsible. Teammates get no conduct entry.
- **Reinstatement.** All three return together, under the current limits on
  cuts and paired brackets. An awarded loss stays until staff correct it.

### Advancement

A top-N cut counts teams. Seeds come from final Swiss team standings, and all
three members advance or miss the cut together. A playoff needs at least two
teams. With only one left, staff complete the event without it, as today.

Leaving works as it does for individuals:

- Before the first bracket round is paired, the next eligible team moves up.
- After that, the bracket is fixed. A team that leaves during an undecided match
  concedes it.
- If a team leaves after winning, its next scheduled opponent gets a Walkover
  when the next round is paired, as
  [ADR 0001](../../adr/0001-bracket-walkover-to-scheduled-opponent.md) decided.
  No eliminated team returns.
- A team Double Loss advances neither team. The empty slot gives the next
  scheduled opponent a Walkover. A Double Loss in the final leaves no champion.

Straight single elimination seeds teams by their fixed random value.

The app's automatic round count is the base-two logarithm of the field, rounded
up. MTR Appendix E suggests more in some ranges. For 9 to 16 teams it lists
five Swiss rounds and a top 4 for Sealed without a drafted playoff, where the
app would choose four. Organizers should set a fixed count when they follow
that table.

### Corrections and rewind

The current rule carries over. Correct results in the open round, or rewind
once to reopen the round before it.

- Any played result, forfeit, No-Show or Double Loss at a position or team
  blocks rewind. Byes, drop concessions and disqualification losses do not.
- A team forfeit, No-Show or Double Loss still blocks rewind and pairing breaks
  after staff return to the position count. The check reads the team's result
  history, because the current result is then empty.
- Rewind deletes the current team matches, their position matches and every
  automatic result revision together. A team match can hold more than one. It
  reopens the previous round with every position result, team award and
  revision intact.
- Positions closed because that round completed become open again. Positions
  closed by a team award stay closed.
- It restores teams eliminated by the removed or reopened round. Drops and
  disqualifications survive.
- If a correction leaves a team match undecided, the round cannot complete
  until staff resolve the open position.

At 64 teams a draw writes 32 team matches, 96 position matches and 192 player
rows. That is 32 more rows than the same 192 players in an individual event.
Measure rewind and concurrent reporting before raising the limit.

## Worked example

Five teams play three Swiss rounds and cut to a top 2. The field is small so
every number fits on the page. It is not a recommended structure. Scores show
position wins, then draws.

| Round | Result                                    | Team points        |
| ----- | ----------------------------------------- | ------------------ |
| 1     | Ash 2–1 Birch                             | Ash 3, Birch 0     |
| 1     | Cedar 2–0 Dogwood, with C unfinished      | Cedar 3, Dogwood 0 |
| 1     | Elm bye                                   | Elm 3              |
| 2     | Ash 1–1–1 Cedar                           | One each           |
| 2     | Elm 2–1 Birch                             | Elm 3, Birch 0     |
| 2     | Dogwood bye                               | Dogwood 3          |
| 3     | Ash 2–0 Dogwood, with C unfinished        | Ash 3, Dogwood 0   |
| 3     | Birch bye                                 | Birch 3            |
| 3     | Elm against Cedar, **entered as** Elm 2–1 | Elm 3, Cedar 0     |

In round 3 the only draw without a repeat is Elm against Cedar and Ash against
Dogwood. Elm against Cedar was entered as A to Elm, B to Cedar and C to Elm.

### Standings as entered

| Rank | Team    | Record | Points | Opponents' match-win % |
| ---- | ------- | ------ | ------ | ---------------------- |
| 1    | Elm     | 3–0–0  | 9      | 38.72                  |
| 2    | Ash     | 2–0–1  | 7      | 36.81                  |
| 3    | Cedar   | 1–1–1  | 4      | 70.26                  |
| 4    | Birch   | 1–2–0  | 3      | 88.89                  |
| 5    | Dogwood | 1–2–0  | 3      | 61.11                  |

Staff complete round 3 and pair the final, Elm against Ash. Cedar then shows
that C was entered backwards. Cedar's player won it.

### Recovery

1. No final result has been entered, so staff rewind. The final is deleted,
   round 3 reopens, and Cedar, Birch and Dogwood return to active play.
2. An organizer corrects C to Cedar with a reason. The original revision stays
   in the history. Position wins become 1–2, so the team result changes to a
   Cedar win in the same save.
3. Staff complete round 3 again. The app rebuilds the standings.

| Rank | Team    | Record | Points | Opponents' match-win % |
| ---- | ------- | ------ | ------ | ---------------------- |
| 1    | Cedar   | 2–0–1  | 7      | 53.59                  |
| 2    | Ash     | 2–0–1  | 7      | 47.93                  |
| 3    | Elm     | 2–1–0  | 6      | 55.39                  |
| 4    | Dogwood | 1–2–0  | 3      | 77.78                  |
| 5    | Birch   | 1–2–0  | 3      | 63.89                  |

Cedar and Ash tie on points. Cedar's opponents earned these percentages:

- Dogwood 0.33. It lost both rounds it played, and the floor applies.
- Ash 7 ÷ 9 = 0.7778.
- Elm 3 ÷ 6 = 0.50. Its bye is excluded.

The average is 0.5359. Ash met Birch (0.33), Cedar (0.7778) and Dogwood (0.33),
which averages 0.4793. Cedar is seeded first and the new final is Cedar against
Ash. Elm misses the cut.

If anyone had reported a position in the final, rewind would be refused and the
round 3 mistake would stand, as it does today.

**A harder case.** Suppose B had been unfinished at Elm 2–0 when the round
completed. Rewind reopens it, and correcting C leaves the teams 1–1 with B
unplayed. The team match is undecided and round 3 cannot complete. Staff must
have B played or award it.

I ran these results through the current pairing and tiebreaker functions, with
one synthetic entry per team and no game scores. The byes, round 3 pairings and
both percentage columns matched. That checks the arithmetic and none of the
proposed team code.

## Acceptance scenarios

Seed these through `specHelpers.ts` in Convex specs, then rehearse them on web
and native with synthetic players.

**Teams**

- [ ] Refuse to start with a two-player team, an empty position, a player
      without a team or a missing name. Name what staff must fix.
- [ ] Refuse to start with one complete team, or to enter a playoff with one.
- [ ] Cancel one entry before round one. Its team is short and cannot start.
      After a round-one rewind, refuse to cancel one player on a dropped team.
- [ ] Refuse a second team for one entry. A Guest Claim keeps the team and
      position.
- [ ] Lock members and positions when round one is paired. Rewind round one,
      swap A and B, and pair again with the new positions.
- [ ] Refuse every excluded action through the API, including late entry, a
      paid fee and a manual table move.

**Pairing and tables**

- [ ] Pair 5, 8 and 64 teams across all Swiss rounds. Each A faces an A, no
      team repeats while an alternative exists, and no team gets a second bye
      early.
- [ ] Put a fixed request in each position. Tables stay adjacent and unique.
      Conflicting requests refuse the whole draw and write nothing.
- [ ] Keep teams, positions and tables hidden from players until publication.

**Scoring and reporting**

- [ ] Produce every combination of three position results in every order.
      Complete a round containing each one, including 1–1–1 and three draws.
- [ ] Complete a round at 2–0 with C open. Refuse it at 1–0 with one draw and
      one position open.
- [ ] Report A and B at the same time. Both results persist and the team result
      uses both.
- [ ] Refuse a report from a teammate or an unrelated player.
- [ ] Open a correction to A and a team forfeit, then report B. Refuse both
      saves. Refuse them too if the team drops after a decided match.
- [ ] Close C through an award, then through round completion. Refuse a time
      extension or Ghost Match flag, and send no reminder.
- [ ] Refuse a forfeit or position count on a bye or Walkover.
- [ ] Refuse a position score while a team award stands. Return to the position
      count, correct it, and the team result follows the positions.
- [ ] Refuse draws and a position Double Loss in single elimination.
- [ ] Rank two teams with equal points and equal opponents' percentages but
      different game wins by the fixed random value alone.

**Leaving the event**

- [ ] Drop a player whose team has one win and one draw with C open. The
      opponent wins the team match, both reported results remain and all three
      players are dropped.
- [ ] Drop a player after the team match is decided. The team result stands.
- [ ] Win A and B, then record C as a No-Show. The team wins 2–1 with three
      points and drops. Repeat with the team staying in.
- [ ] At 1–1, record both C players as No-Shows and drop both teams. The match
      is one team Double Loss with no points. Drop only one team instead, and
      the other wins.
- [ ] At 0–0, record Team One's A and Team Two's B as No-Shows. Dropping both
      gives a team Double Loss. Dropping one gives the other the win. All open
      positions close without a score.
- [ ] Disqualify B. Three players leave the standings, lower teams move up, and
      only B has a conduct entry.
- [ ] Reinstate a dropped team before a cut. All four status records agree.
      Refuse to reinstate a disqualified team.

**Cut and recovery**

- [ ] Replay the [worked example](#worked-example) and match both standings
      tables, both finals and the revision history.
- [ ] Replay the harder case. Block completion until B has a result.
- [ ] Refuse to rewind a final with one reported position. Allow it when the
      only result is a drop concession, and keep the drop.
- [ ] Rewind into a round with a team concession and another team match closed
      at 2–0. Only the second one's open position reopens. Replace the
      concession with the position count, and its positions reopen too.
- [ ] Record a team forfeit before any position finishes, then return to the
      position count. Rewind and pairing breaks stay refused.
- [ ] Rewind a round whose only results are byes, a concession and a
      disqualification with closed positions.
- [ ] Drop a top-2 team before the bracket is paired. The third team moves up.
- [ ] Drop a team during an undecided semifinal. The opponent wins by
      concession and plays the final. In another run, drop a semifinal winner
      before the final is paired. The other finalist gets a Walkover.
- [ ] Record a team Double Loss in a semifinal, then in a final. The other
      finalist gets a Walkover, and the second event has no champion.
- [ ] Let a top seed with more points lose the final. The champion ranks first.
- [ ] Run straight single elimination with 5 teams through byes to a champion.
- [ ] With staff standings review on, revoke the round 3 release on rewind and
      require a new one.
- [ ] Run every existing individual-event spec unchanged.

**On the floor**

- [ ] Players find their opponent, table and team score on web, native and
      paper.
- [ ] Read team and position labels with a screen reader and at narrow widths.
- [ ] Staff complete the worked recovery with replaced pairing sheets and
      slips.

## Delivery order

1. **Ask and rehearse.** Settle the decisions below and run the single-guest
   rehearsal.
2. **Teams and Swiss.** Add teams, pairing, reporting, corrections, drops,
   standings and single-round rewind behind test events.
3. **Cut and playoffs.** Add team advancement, Walkovers and rewind across the
   cut.
4. **Event outputs.** Add print, alerts, public results and native views, then
   rehearse at 64 teams. Open the format to real events only after this passes.

Update CONTEXT.md in the same change that introduces each rule. Captain-created
teams, paid entry and unified Constructed checks each need their own scope.

## Decisions for organizers

The recommendation applies only if you agree.

| Decision                                                                | Recommendation                                                                                                 |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Which team event would you run first, and for how many teams?           | Team Sealed for up to 64 teams. Change the plan if the answer is Two-Headed Giant                              |
| Is one win with two draws a team win?                                   | Yes. More position wins takes the round                                                                        |
| Must the third match finish at 2–0?                                     | No. Let players finish by choice                                                                               |
| If a correction makes an unfinished match matter, what happens?         | Staff have it played if both players are present. Otherwise the head judge awards it                           |
| Does an absent player cost the position or drop the team?               | Default to the drop, with an explicit choice to stay                                                           |
| Can a team continue with two players after someone leaves?              | No. The MTR drops the team. A different casual rule would need its own setting                                 |
| Can a teammate or captain report for another position?                  | No. Staff can enter a missing score                                                                            |
| How large is the cut?                                                   | Follow MTR Appendix E. Top 4 for 9 to 16 teams, top 8 for 17 to 64, and straight single elimination for 4 to 8 |
| Do playoffs reuse the Sealed pools?                                     | Yes. A drafted playoff waits for the Draft decision                                                            |
| Who builds teams?                                                       | Staff at first. Add captain invitations if assembling them takes too long                                      |
| What does a player's profile show?                                      | The team's placement and the player's own position matches, with no combined win rate                          |
| Who pays, and what happens to the fee if a teammate withdraws?          | Decide before offering paid team entry                                                                         |
| Does the venue number three tables per match or one table with A, B, C? | Three adjacent numbers. It keeps each table unique in the current tools                                        |
| One result slip per team match or one per position?                     | One per position, so each pair can report and leave                                                            |
