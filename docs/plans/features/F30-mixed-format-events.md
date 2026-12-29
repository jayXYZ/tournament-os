# F30 · Run a Draft-to-Standard event

**Proposal for [Milestone 5](../../../TODO.md#milestone-5--additional-formats)
and [§2](../../../TODO.md#2-phase-structure-and-cuts). Nothing here is
decided or built.** A pilot organizer needs to answer the
[open questions](#questions-for-the-pilot-organizer) first. The rules in
[CONTEXT](../../../CONTEXT.md) stay as they are until then.

## Recommendation

Give each event one or more **deck slots**. A slot is one deck a player
registers. It carries the format, deadline, legality policy and sharing
rules for that deck. Each phase names the slot it plays. Phases that use
the same deck share a slot, so a Standard playoff after Standard Swiss
needs no second submission.

An ordinary event has one slot used by every phase and behaves as it does
today. A Draft-to-Standard event has two. The slot in play comes from the
phase that owns the match, never from a stored "current list". A rewind
therefore restores the Draft list, its checks and its visibility without
writing to either list.

Three rules matter most:

1. A slot stops taking submissions at its own deadline or when the first
   phase that uses it is paired, whichever comes first.
2. For any slot after the first, sharing opens when that phase's pairings
   are **released**, and only for players seated in it. Opening at pairing,
   as round one does now, would reveal a held cut.
3. Lists never decide who advances. Standings and the
   [Cut](../../../CONTEXT.md#structure) do.

This proposal leaves out draft seating, build seats, pod sheets, draft
timers and pod-constrained pairing. Those belong to the separate Draft
evaluation in Milestone 5.

## What happens today

Checked at `24227329`.

- An event has one [format](../../../packages/backend/convex/schema.ts),
  one deadline, one legality setting and one sharing policy. Phases have a
  type, match length, round count and cut, but no format.
- Each registration has one list. A resubmission
  [replaces it in place](../../../packages/backend/convex/model/decklists.ts).
  The roster row holds a single list reference, revision, sharing code and
  paper or guest exception.
- Player submissions close when the event leaves registration, even if the
  deadline is later. Setup [locks at the same moment](../../../packages/backend/convex/model/tournaments.ts),
  so nobody can move the deadline during play.
- With sharing at tournament start, the directory opens when round one is
  paired, even during a hold. It [lists every confirmed entrant](../../../packages/backend/convex/model/publicResults.ts)
  except disqualified players, exceptions and ineligible lists. A cut does
  not change it.
- [Rewind](../../../packages/backend/convex/model/progression.ts) reopens
  exactly one round and can cross a phase boundary. It never touches lists.
  [Existing tests](../../../packages/backend/convex/decklists.convex.spec.ts)
  confirm that corrections survive and a passed deadline stays passed.
- Any format outside the six Constructed ones gets the
  [40-card Limited check](../../../packages/shared/src/decklist-legality.ts).
  A new "mixed" event format would silently check Standard decks as Limited.

I replayed the [worked example](#worked-example) through the current public
mutations in a throwaway spec, with the event set to Standard and sharing
at start. In Draft round one, all eight Standard lists were in the
directory and Match offered the opponent's Standard list. Both leak the
later deck. After the cut and again after a rewind to Draft, all eight were
still listed.

## Options

| Option                                    | Works for                                                                                       | Fails on                                                                                                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Label the event Standard, Draft on paper  | A stopgap today. Points, cuts and rewind already cross phases. Keep sharing at completion.      | Table checks show Standard lists during Draft. Sharing at start leaks them. Draft lists have no digital record, queue or legality check.                                   |
| Run two events                            | Separate lists and deadlines with no code changes.                                              | Points, tiebreakers, opponent history and rewind stop at the boundary. Staff re-enter the field. A late Draft correction cannot reopen the Standard field.                 |
| One list, replaced at the transition      | The smallest schema change.                                                                     | A Standard list due before the draft has nowhere to live. A rewind needs the overwritten Draft list back.                                                                  |
| One list per phase                        | Each phase stands alone. Rewind works.                                                          | Standard Swiss and a Standard playoff need the same deck twice. The copies can disagree after a correction. Editing phases before play can delete the row a list hangs on. |
| **Deck slots shared by phases** (propose) | All the cases above, including one deck used in two separated phases. One code path for events. | More work than a phase field. Every list reader and writer must name a slot.                                                                                               |

The slot model fits a real schedule. The
[Pro Tour Secrets of Strixhaven fact sheet](https://magic.gg/events/pro-tour-secrets-of-strixhaven-fact-sheet-for-competitors)
lists Draft then Standard on Friday, Draft then Standard on Saturday, and
a Standard playoff. That is five phases and three decks. Standard lists
were due two days before play. Opponents could read Standard lists between
games, while Draft lists were limited to the featured table.

## Proposed design

### Phase format and data

```text
deck slot     event, order, format, collect lists, enforce legality,
              deadline, sharing time, sharing audience
phase         existing fields + deck slot
slot entry    registration, slot, list, revision, sharing code,
              deck name, exception
list          existing fields + slot. One per registration and slot.
original      existing fields + slot
```

- A phase takes its format from its slot. It has no format field of its own
  that could disagree.
- Move the decklist settings off the event, and the list reference,
  revision, code, name and exception off the registration. Each slot needs
  its own revision. A Standard correction must not invalidate an open Draft
  table check.
- Slots are editable before play, like phases. Changing a slot's format
  rechecks its saved lists, as an event format change does now. Refuse to
  delete a slot that holds lists or exceptions.
- Keep the event's `format` for schedule filters only. The organizer picks
  it from the slot formats. Cards and pages show the sequence, such as
  "Draft, then Standard". No legality or list code may read it.
- [Copying an event](../../../CONTEXT.md#participation) copies slots and
  phase assignments. Staff review each deadline separately.
- Reset the database. The app is pre-production, so no migration is needed.

Offer at most two slots and one transition in the first release. The model
allows more, but a second draft needs a deadline staff can set during play.

### Submissions and deadlines

- The editor shows each slot by name and format. A save names its slot and
  revision. A stale or wrong-slot save fails and keeps the draft text.
- A Standard list can be saved before the event or during Draft, until its
  deadline. This is new. Today the start of play closes everything.
- Require a deadline on every later slot that collects lists, both at
  publication and on later setup edits. Recommend one before the draft begins. Pairing the
  first Standard round still closes submissions if the deadline is later.
- The Draft slot keeps today's behavior. Players draft and build while the
  event is still in registration, then submit. Pairing round one closes it.
- Deadlines are absolute and never move on rewind. If the Standard deadline
  has not passed, rewinding its first round reopens submissions. That
  matches the round-one rule and has the same weakness, because players may
  already have seen other lists. An early deadline avoids it.
- Paper and guest exceptions apply to one slot. An event can take Draft
  lists on paper and Standard lists online.
- The [previous-list picker](../../decklist-legality.md#reuse-a-previous-decklist)
  offers each saved slot with its format. The destination slot's rules apply.

### Eligibility and advancement

- Match points, tiebreakers and opponent history continue across phases,
  as they do now. The Draft phase's cut decides who plays Standard. With no
  cut, every active player does.
- A missing or flagged Standard list never drops, cuts or blocks a player.
  This keeps the current rule that missing lists do not block play. Before
  pairing Standard, show staff the number of missing and flagged lists
  among the players who would advance.
- The missing-list and review queues work per slot and follow active
  players. A cut player leaves the Standard queue.
- [Late Entry](../../../CONTEXT.md#participation) keeps its window, which
  ends within the first Swiss phase. The review names each slot without a
  list. The entrant can submit a Standard list if its deadline has not
  passed. Whether to admit someone who missed the draft is an organizer
  question.

### Legality

- Check each list against its slot's format and enforcement setting.
  Standard uses the existing 60-card, 15-card sideboard, copy-limit and
  card-legality checks. Draft uses the 40-card minimum and stays in manual
  pool review.
- Keep the saved verdict and live recheck. If a ban lands between the
  Standard deadline and Standard round one, the queue flags the list under
  current data. The checker does not rewrite or withdraw it.
- A table check reads the slot of the match's phase. It names the format
  above the lists so staff can see which deck they are checking.

### Publication and privacy

Set sharing time and audience per slot. The choices stay private, start
and completion, with completion as the default.

| Sharing time | First slot                                 | Later slot                                                                                     |
| ------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Start        | Opens when round one is paired. Unchanged. | Opens when the first pairings of its first phase are released, for players seated in the slot. |
| Completion   | Opens when the event completes. Unchanged. | Opens when the event completes, for players seated in the slot.                                |
| Private      | Never opens to other players or visitors.  | Same.                                                                                          |

"Seated" means a match or Bye in a released round of a phase that uses the
slot. Seated players stay in the directory after a later drop or
elimination. Disqualified players are excluded as they are now.

- The narrower rule for later slots does two jobs. It keeps a held cut
  hidden. It also means a player who never reached Standard never has that
  list shared. If Standard is skipped because too few players qualify, none
  of its lists are shared.
- Match offers an opponent's list only from the slot in play and only if
  that slot shares at start. A Draft round can never open a Standard list.
- Cancellation preserves sharing only for slots that had already opened.
  A held first Standard round has not opened its slot.
- Confirmed players always see their own lists in both slots. Active
  organization members see both. [Visiting staff](../../event-staff.md)
  gain no access.

### Corrections

- Staff correct one named slot with a reason. The private original,
  revision check and sharing-code rules apply within that slot.
- Staff can correct an active player's Standard list during Draft,
  including after its deadline.
- Lock a slot's corrections once a phase using another slot has started and
  no remaining phase uses the locked one. This is new. It prevents staff
  from editing the finished Draft list when they meant the Standard one.
  Rewinding into Draft unlocks it.

### Rewind

The [existing rules](../../../CONTEXT.md#structure) do not change. Staff
can un-pair the first Standard round only while it has no played result,
Forfeit or No-Show. That reopens the last Draft round. Its recorded results
then block a second rewind, so earlier Draft rounds stay closed.

| After crossing back into Draft | Result                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| Deck in play                   | Draft. Reported matches keep table checks and opponent links closed, as they do now.          |
| Draft lists                    | Unchanged. Corrections open again. Submissions stay closed because Draft round one is paired. |
| Standard lists                 | Kept with revisions, corrections and exceptions. Submissions follow the original deadline.    |
| Standard sharing               | Directory, direct links and opponent links all close.                                         |
| Cut                            | Undone, then drawn again from the corrected standings.                                        |
| Re-released Standard round     | Opens lists for the new field only.                                                           |

A rewind cannot make anyone forget a list. The confirmation should say how
many Standard lists have already been shared.

## Worked example

Eight players form one draft pod on Saturday 6 March 2027. Times are local
to the venue. Draft is three Swiss rounds with a cut to the top four.
Standard is two Swiss rounds. One pod of eight needs no pod matcher,
because every opponent is already in the pod.

| Slot     | Deadline                 | Legality              | Sharing                              |
| -------- | ------------------------ | --------------------- | ------------------------------------ |
| Draft    | When round one is paired | Enforced, pool review | Completion, registered players only  |
| Standard | 09:00, before the draft  | Enforced              | Start, anyone who can open the event |

Every match in the example ends 2-0.

| Round   | Results                                                               |
| ------- | --------------------------------------------------------------------- |
| Draft 1 | Ash beat Blair, Casey beat Devon, Emery beat Finley, Gray beat Harper |
| Draft 2 | Ash beat Gray, Emery beat Casey, Blair beat Devon, Finley beat Harper |
| Draft 3 | Ash beat Emery, Gray beat Blair, Devon beat Harper, Casey beat Finley |

Staff enter the last result the wrong way round, as a win for Finley.

| Match points after Draft 3 | Ash | Emery | Gray | Casey | Finley | Blair | Devon | Harper | Top four                 |
| -------------------------- | --- | ----- | ---- | ----- | ------ | ----- | ----- | ------ | ------------------------ |
| As entered                 | 9   | 6     | 6    | 3     | 6      | 3     | 3     | 0      | Ash, Emery, Finley, Gray |
| Corrected                  | 9   | 6     | 6    | 6     | 3      | 3     | 3     | 0      | Ash, Casey, Emery, Gray  |

1. **08:30.** Everyone saves a Standard list. At 09:00 the slot closes.
2. **10:00.** The pod drafts and builds. Players save 40-card Draft lists.
3. **11:45.** Staff pair and release Draft 1. The Draft slot closes.
4. **15:00.** Draft 3 completes with the wrong score.
5. **15:05.** Staff pair Standard round 4 and hold it. Casey is cut.
6. **15:10.** Staff release it. Ash plays Finley and Emery plays Gray.
7. **15:12.** Casey reports the error before any result is in. Staff rewind.
   Round 4 is gone, Draft 3 is open and Casey is active again.
8. **15:15.** Staff correct the score, complete Draft 3, then pair and hold
   round 4 again.
9. **15:18.** Staff release it. Ash plays Casey and Emery plays Gray.
10. **18:00.** The event completes after round 5.

### Who can read the lists

Each player can always read their own two lists, and active organization
members can always read all of them. Visiting coverage, judge and
scorekeeper roles add no list access at any step. The tables show everyone
else. "Entrants" are confirmed players, including those who were cut.

| Step              | Standard directory, anyone who can open the event | Opponent's Standard list on Match |
| ----------------- | ------------------------------------------------- | --------------------------------- |
| 1 to 4, Draft     | None                                              | None                              |
| 5, held           | None                                              | None                              |
| 6, released       | Ash, Emery, Finley, Gray                          | Ash and Finley, Emery and Gray    |
| 7, rewound        | None. Old links return nothing.                   | None                              |
| 8, held again     | None                                              | None                              |
| 9, released again | Ash, Casey, Emery, Gray                           | Ash and Casey, Emery and Gray     |
| 10, completed     | Ash, Casey, Emery, Gray                           | None                              |

| Step                      | Draft directory, entrants | Draft directory, other visitors | Opponent's Draft list on Match |
| ------------------------- | ------------------------- | ------------------------------- | ------------------------------ |
| 1 to 9, before completion | None                      | None                            | None                           |
| 10, completed             | All eight                 | None                            | None                           |

At step 9 Finley's Standard list is private again, although anyone could
have read it for two minutes. Blair, Devon and Harper never have their
Standard lists shared. At step 5 the public standings still show Casey as
active, so an open directory of four names would have revealed the cut.
Had either table reported a result before step 7, the app would have
refused the rewind and the wrong cut would stand.

## Acceptance tests

Write these with the delivery step they cover. Use public mutations and the
eight-player example unless noted.

1. **Ordinary events do not change.** The existing decklist, publication,
   deck-check and copy specs pass on a one-slot event with only setup and
   argument changes. No expected result changes.
2. **Shared slot.** Standard Swiss into a Standard playoff asks for one
   list. A correction in Swiss shows in the playoff.
3. **Independent deadlines.** One millisecond before 09:00 a Standard save
   succeeds. At 09:00 it fails while a Draft save succeeds. With a noon
   deadline, a Standard save succeeds during Draft 1.
4. **Pairing closes a slot.** With a later deadline, a Standard save racing
   the first Standard pairing either lands first or is refused.
5. **Required deadline.** Publication refuses a second slot that collects
   lists without a deadline.
6. **Slot isolation.** A Draft save cannot change the Standard list,
   revision, code, exception or original. A wrong-slot save is refused.
7. **Legality by slot.** Forty Islands pass the Draft minimum, stay in pool
   review and fail Standard. A card banned in Standard is flagged only
   there. Changing the event's listing format changes neither verdict.
8. **Non-blocking lists.** A qualifier with no Standard list is paired. The
   staff count shows one missing and the player keeps their place.
9. **Table checks.** A Draft table shows Draft lists only. A Standard
   correction leaves an open Draft check and its time form valid. A Draft
   correction invalidates them.
10. **No early leak.** Through steps 1 to 5, no public, Match, visiting-staff
    or other-entrant read returns a Standard card, player name or code.
11. **Held cut.** At step 5, reads of other players' Standard lists are
    identical for a cut player, a qualifier and a visitor.
12. **Field-only sharing.** After steps 6, 9 and 10 the directory matches
    the worked example. Repeat with no cut, a Bye, a player who dropped
    during Draft and a qualifier who drops after round 4.
13. **Rewind.** At step 7 both lists, revisions, codes and exceptions equal
    their values before the rewind. Every old Standard link returns null.
    The workspace names Draft as the deck in play. Table checks stay closed
    on the reported Draft 3 matches and never fall back to Standard.
14. **New field.** At step 9 Casey's list opens and Finley's old link stays
    closed.
15. **Rewind limits.** One played Standard result, Forfeit or No-Show blocks
    the crossing. A Bye or drop Concession does not. A second rewind from
    the reopened Draft 3 is refused.
16. **Deadline after rewind.** With a passed deadline Standard stays closed
    after step 7. With a later one it reopens for active players.
17. **Correction lock.** The Draft list is locked at step 6 and unlocked at
    step 7. The Standard list can be corrected at step 4.
18. **Cancellation.** Cancelling at step 5 or 7 shares no Standard list.
    Cancelling at step 6 keeps the four that were shared.
19. **Skipped Standard phase.** If fewer than two players qualify and the
    event completes, no Standard list is shared.
20. **Player Meeting.** Seating Standard qualifiers at a meeting neither
    closes submissions nor opens sharing. Repeat the rewind with a superseded
    meeting.
21. **Late entry and claims.** Late review names both missing slots. A Claim
    moves both slot entries with the registration.
22. **Copy, reset and deletion.** A copy keeps slots and phase assignments
    without lists. Deletion drains lists and originals in every slot.
23. **Full field.** Run the cut, release, directory and rewind at 2,048
    players within the transaction limits.
24. **Clients.** On web and native, switch slots with an unsaved draft,
    reconnect during step 7 and confirm that a cached Standard list closes.

## Delivery order

1. Move ordinary events onto one slot with no visible change. This step can
   ship alone.
2. Add per-slot sharing, table checks, Match links and correction locks.
   Refuse publication of any event with two slots.
3. Add the second slot to setup, the editors and staff queues on web and
   native.
4. Rehearse the worked example with the pilot organizer on both clients.
   Then allow two-slot events to be published.

Keep steps 2 and 3 in that order. A second slot without per-slot sharing
would leak Standard lists during Draft.

Derive "seated" from released seats, not from a stamp that a rewind must
clear. The directory needs one read of the opening round plus lookups for
players reinstated later. Measure that at 2,048 before choosing anything
more elaborate. On acceptance, update CONTEXT, the
[decklist guide](../../decklist-legality.md), the
[audit policy](../../audit-policy.md) and the copy rules with the code.

## Questions for the pilot organizer

| Question                                                                        | Suggested default                                              | What the answer changes                                                                               |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Does everyone play Standard, or is there a cut after Draft? Is there a playoff? | Cut after Draft, no second draft                               | Phase setup. A second draft needs a deadline set during play.                                         |
| When are Standard lists due?                                                    | Before the draft starts                                        | A later deadline lets players react to the draft and can reopen after a rewind.                       |
| Do you want Draft lists online, on paper or not at all?                         | Online with staff pool review                                  | Paper needs exceptions. No collection removes the digital table check.                                |
| When should players see each other's lists?                                     | Draft at completion, Standard at start                         | Sharing time per slot.                                                                                |
| Who may browse the lists?                                                       | Entrants for Draft, anyone who can open the event for Standard | Audience per slot.                                                                                    |
| Should a Standard list stay private if its owner never reached Standard?        | Yes                                                            | If no, completion sharing can include it. Sharing before then would still have to protect a held cut. |
| What happens to a qualifier with no Standard list?                              | Staff decide. The app pairs them.                              | An automatic drop or loss would change current rules and needs its own decision.                      |
| Can someone who missed the draft join for the remaining Draft rounds?           | No. Staff decline by policy, with no new block in the app.     | Admitting someone directly into Standard would extend Late Entry and needs its own decision.          |
| Will there be more than one pod? Must opponents stay in their pod?              | One pod of eight for the first rehearsal                       | More pods depend on the separate Draft evaluation.                                                    |
| Should staff be able to correct a Draft list once Standard starts?              | No, unless a rewind reopens Draft                              | Removes the proposed lock.                                                                            |
| Which format should the schedule filter use?                                    | Standard, with both formats on the card                        | Showing the event under both filters needs a different index.                                         |
| Who tells players that lists were exposed before a rewind?                      | The organizer, using the count in the confirmation             | Whether the app should notify players.                                                                |

## External rules

I read these on 29 December 2026. They describe other people's events and
rules. They do not make a Paper Pairings event sanctioned or eligible for
sanctioning. Organizers must check the rules that apply to their own event.

- The [Magic Tournament Rules effective 27 February 2026](https://media.wizards.com/ContentResources/WPN/MTG_MTR_2026_Feb27_EN.pdf)
  were the edition linked from the [WPN rules page](https://wpn.wizards.com/en/rules-documents).
  §2.7 sets Constructed lists due before the tournament starts and Limited
  lists before the player's first round. §1.1 says some Premier tournaments
  combine formats, but I found no separate list schedule for them. The suggested deadlines satisfy each sentence on its
  own terms, but that is my reading.
- §2.7 says lists are generally not public during a tournament, with
  opponents' lists provided at Professional level. Sharing at start is an
  organizer's choice to check against the rules for their event.
- §2.10 bars re-entry to a portion that needs a deck built in a construction
  period the player missed. It addresses dropped players, not first-time
  late entrants.
- §7.6 keeps opponents within a pod, with an exception organizers can
  announce at Regular level. See the earlier
  [MTR research](../../research/mtr-pairing-bye-dq-walkover.md).
- Melee [describes phases](https://help.melee.gg/docs/step-by-step-tournament-process/)
  as able to apply decklist parameters. Its
  [decklist guide](https://help.melee.gg/docs/decklists-a-help-guide-for-organizers/)
  drops players without a valid list when round one is created. This
  proposal does not copy that drop.
