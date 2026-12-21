# Bringing ManaStream coverage into Paper Pairings

Architecture review and proposal · 21 December 2026

**Build a Broadcast workspace inside each competitive tournament.** Keep OBS
in charge of cameras, audio, scenes, encoding and distribution. Give the crew
one stable browser source for match graphics and a phone-friendly controller.
The organizer runs the competition. The producer decides which eligible
match goes on air. A table operator tracks what the camera sees.

The biggest opportunity is **before pairings go public**. Today an external
tool learns about the draw after the host supplies it. In Paper Pairings an
organizer can review a held draw, find a good match, move it to the camera
table under the existing seating rules, then publish once. The players get
the right assignment the first time. The graphics are ready when they sit
down. No one has to refresh Melee or type the players' names.

Start with one table, one production and one complete round. Prove the crew
can switch matches, recover a phone and clear the screen safely. Keep
ManaStream available for externally hosted events during the trial. Leave
the current [tournament pilot](../../TODO.md#before-the-pilot) independent
of this proposal.

[Current architecture](#what-manastream-does-today) ·
[Crew workflow](#a-round-from-the-crews-perspective) ·
[Proposed architecture](#the-architecture-i-would-build) ·
[Release plan](#what-to-ship-and-what-to-leave-behind) ·
[Verification](#evidence-and-limits)

## What ManaStream does today

I reviewed [ManaStream main at 6f6002d](https://github.com/jayXYZ/manastream/tree/6f6002d762cb2a54c5fde70121964c39678508cb)
against [Paper Pairings at ae3f389](https://github.com/jayXYZ/tournament-os/tree/ae3f389eb92a9894fe9b2e66d6c9114d7a017cdd).
The [README](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/README.md)
still describes Spicerack. The current integration is Melee. The most
important distinction is that **the OBS graphics are already reactive**.
Polling happens upstream, between the host and ManaStream.

ManaStream uses Next.js, React and Convex Auth. The [dashboard][dashboard]
and phone write to Convex. OBS loads [a browser source][source] by UUID,
which subscribes to the enriched overlay. Some templates make secondary
reads, including the [deck renderer][deck]. A parallel HTTP route serves JSON.

In automatic mode, Convex [schedules the next Melee poll][poll] with a
normal [two-minute delay][interval]. Even a quiet cycle checks the overview
and matches. New pairings, late lists, missed playoff rounds and the final
need special handling. Manual mode lets a crew work without that feed.

| Workflow        | ManaStream today                                                                                                                                         | Rewrite decision                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Tournament data | Account credentials, polling sessions, watchdogs, player sync and backfills                                                                              | Remove that machinery for events run here. Read tournament rows directly.                                   |
| Ownership       | The [schema][schema] mixes account-owned overlays with shared players and features. [Removing a feature][remove] clears other accounts' deck selections. | Make decisions local to one production. Give crew members explicit access.                                  |
| Selection       | Filter by points, star pairings and [rank rare archetypes][rank]. The [classifier][classifier] targets Premodern and Other.                              | Keep a shortlist. Add prior airtime and readiness. Keep recommendations separate from competition pairings. |
| Live play       | [Life and wins][match] live on a graphic. A [round change][round] resets the account's match overlays.                                                   | Store observations per covered match. Let the producer switch a stable output between them.                 |
| Direction       | Event, deck and standings edits use separate writes. Other controls include commentary, a manual clock and card popout.                                  | Preview and publish a complete choice atomically. Keep a separate break clock.                              |
| Graphics        | Match, card, deck, commentary and standings templates include event-specific designs. Standings also renders the Top 8.                                  | Keep recognizable designs. Supply each source with one complete, minimal response.                          |

[poll]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/tournamentSync.ts#L1284-L1518
[interval]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/constants.ts#L22-L30
[schema]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/schema.ts
[remove]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/featurematches.ts#L118-L146
[rank]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/pairingRankings.ts
[classifier]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/deckClassification/deckClassification.ts#L14
[match]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/overlays/match.ts#L90-L228
[round]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/rounds.ts
[dashboard]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/app/dashboard/controllers/components/tournament-preview-controller.tsx#L240-L293
[source]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/app/overlay/%5Bpublic_id%5D/page.tsx
[deck]: https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/app/overlay/components/deck/deck-overlay.tsx

One detail matters when reading the [tenancy notes](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/README.md).
They describe a pairing as belonging only to the first account that captured
it. The [current lookup](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/pairings.ts#L110-L127)
also checks the account's tournament ID. Two accounts can keep separate
pairing rows while sharing a feature selection. Copying that split would make
it hard to tell which operator owns a change. Likewise, keep any crew edits
to spelling or archetypes confined to the production. ManaStream's manual
player edits can suppress future sync changes for every linked account.

### Two behaviors worth testing before the first broadcast

I exercised both with synthetic records in a temporary clone using
ManaStream's Convex test harness.

1. **A scoreboard can deliver a decklist.** I attached a player with a
   synthetic list to a match overlay. Both the signed-out UUID query and
   [HTTP response](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/http.ts)
   contained the full list, `60 Mountain`, in `player1Data.deckList`.
   [Match enrichment](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/lib/overlays.ts#L177-L199)
   joins the same player data used by deck graphics. Hiding a field in React
   leaves it in the response. Test the actual serialized scoreboard.
2. **A late tap can cross a game boundary.** The [phone](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/app/lifetracker/health.tsx#L89-L151)
   waits two seconds after the last tap to send an absolute total. I held a
   write setting life to 3, awarded the opponent a game, observed the reset
   to 20, then delivered the earlier write. The new game showed 3. This
   reproduces the server ordering, without assuming how often it happens
   on a phone. Every input needs a match and game identity.

## A round from the crew's perspective

1. **Prepare.** An Owner or Admin enables coverage for the event. A producer
   pastes one source URL into OBS and checks a synthetic test graphic,
   transparency, text fit, camera orientation and the local emergency hide
   control. Use synthetic players for rehearsals.
2. **Choose.** If pairings are held, only the organizer sees the proposed
   draw. They mark a candidate and can use the [existing move or swap
   control](../../packages/backend/convex/model/manualPairing.ts#L340).
   Fixed Table requests stay private and take priority. A changed draw
   requires another look. With automatic publication, pick from
   released tables and take a camera to the match if necessary. Featuring
   a match grants no authority to move players.
3. **Stage.** After release the producer selects the pairing, confirms the
   players are willing to appear and selects an authorized operator. The operator
   confirms which player is on camera left. The producer sees **Preview**
   beside **On air**. Only the producer can press **Take** to replace the
   program graphic. A solo organizer can do all three jobs.
4. **Play.** Life changes and game wins appear without another Take. The
   operator can undo a mistake, mark a drawn game and start the next game.
   The producer can hide a disputed graphic or take over a lost phone.
   Swapping camera sides moves each player's life, games and labels together.
5. **Finish.** A reported result counts immediately in Paper Pairings. The
   console shows any difference from the observed score and stops game
   edits. The producer can take the released result when the footage catches
   up, then clear the graphic or take a second match. A new draw never puts
   a different pair of players on screen by itself.

This adds value even with a single camera. With two cameras, the second
operator can track a match from game one while another table is live.
Cutting to it at 11–7 life in game three should preserve that score.

## The architecture I would build

Keep one Convex backend and one web deployment. A second service consuming
the public API would have to rediscover changes, enforce release rules again
and correlate edits across systems. A graphic that always follows Table 1
could show the wrong players after a redraw or spoil a delayed broadcast.
**Store the production decision and derive the permitted facts
when rendering.** A Convex subscription can follow both inputs.

```text
Organizer and players ─► released tournament facts ───┐
Producer ─► Preview ─► Take ─► program selection ─────┼─► public source query ─► OBS
Table operator ─► observed life and games ────────────┘
```

Only the public source query supplies graphics to OBS. The private preview
uses the same projection and renderer with a proposed selection. The
operator console gets diagnostics separately. No broadcast action reports
a result, changes the Round Timer, releases tournament data or triggers
a pairing notification.
Tournament operations must still work if nobody has enabled coverage.

### State and ownership

| Owner                   | Keep here                                                                                                                                                | How it changes                                                                                                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Competition, existing   | Event, phase, round, actual table, seats, match structure, clock, result revisions, standings and eligible lists                                         | Existing [tournament model](../../packages/backend/convex/model/tournaments.ts), [progression](../../packages/backend/convex/model/progression.ts) and [result writers](../../packages/backend/convex/model/matchResults.ts) exclusively |
| Production, new         | One event-scoped production initially. Enabled state, theme, private staged choice, live choice and program revision                                     | Stage privately. Take atomically checks the preview and changes the live choice. Clear always has a prominent control. Index by tournament.                                                                                              |
| Feature assignment, new | Production, round and match IDs, both match-player row IDs, orientation, operator grant, game number, revision, observed scores and a short undo history | One row per covered match, indexed by production and match. Life belongs to a seat within that assignment. Switching graphics preserves it. A replacement pairing starts fresh.                                                          |
| Source, new             | Opaque, rotatable read key, production, output kind, enabled state                                                                                       | Look up by key. Keep the URL across rounds. Revocation invalidates an open subscription. Add separate outputs only when a crew needs separate OBS layers.                                                                                |
| Device                  | Unsent taps, connection state, focus, zoom and local countdown ticks                                                                                     | Disposable. The server holds acknowledged state. The personal Life Tracker keeps its own files.                                                                                                                                          |

Keep frequent life changes off the tournament and program rows. A match
source needs one indexed key lookup, its production and assignment, the
specific tournament, round, match and two seats, plus authorization checks.
Use [matchPlayers and isTwoPlayerTable](../../packages/backend/convex/model/tournaments.ts)
to validate the pairing. Never load all registrations, standings or lists on
a tap. A separate producer query can page through candidates.
When records are added, bind them to a released round before the match
and fetch only the two eligible records. Never let a new standings
release reveal the outcome of the match currently on camera.
Measure subscription reads with a full field before adding any cache.

### Commands and failure behavior

- **Stage and Take.** Bind the reviewed selection to the exact event, round,
  pairing revision, publication, match and seats. Check those again with
  the actor's current grant and expected program revision in one mutation.
  Two producers pressing Take from the same preview get one change and
  one request to review. A stale preview cannot bring an earlier choice
  back after Clear. Take changes graphics only. OBS still switches cameras.
- **Track and correct.** Allow one active writer per assignment. Send
  small life deltas keyed by seat, with an operator grant, game number,
  expected revision and command ID. Serialize pending edits on that
  device, apply each command once and reject stale commands. Keep
  grouped undo independent of network batching. A game boundary commits
  wins or a draw, resets life and advances the game number together.
  Producer takeover replaces the grant, invalidating the old device.
  Base score controls on [phase match structure](../../packages/shared/src/match-structure.ts).
  Life reaching zero never declares a winner.
- **Handle results.** Freeze the observed graphic when a result comes
  in. Hide the clock. Offer a separate result graphic bound to the current
  result revision. A correction retires that graphic and requests review.
  Show awarded outcomes without inventing games played or publishing
  reasons. A completed round can stay on air as a labelled recap while
  its selected data remains released.
- **Rewind or withdraw.** Revalidate on every source read as well as every
  write. A removed match, invalidated pairing, revoked appearance or lost
  audience clears affected output immediately on connected clients. Use
  `standingsRewindRevision` to invalidate selections even when a round
  reopens with the same IDs. A clock change alone should leave the match
  intact. Follow [the CSV review precedent](../../packages/backend/convex/model/standingsCsv.ts).
  Never fall back to another round or table.
- **Disconnect.** Mark unacknowledged input on the controller and stop new
  live edits while offline. On reconnect compare assignment, grant, game
  and revision before resuming. Offer a reviewed correction for a missed
  sequence. Never replay a phone's old absolute total. On OBS, start
  transparent, clear on refusal, and fade to transparent after a short
  connection loss. Require a fresh response on recovery. Keep a local
  OBS hide shortcut because an offline browser cannot receive a remote
  Clear. Show errors and connection status only to the crew.

### Who may see or change what

The existing [visiting Coverage role](../event-staff.md) is read-only and
can see some tables that the public cannot. Preserve that contract. For
the first trial use an active organizer as producer. Let an Owner or Admin
give a signed-in table helper a revocable grant for one feature assignment.
Reuse the [staff access checks](../../packages/backend/convex/model/eventStaff.ts)
for identity, active event, competitor exclusion and revocation. A new
grant must have a new identity, even for the same helper. That assignment
alone grants no scoring, tournament management or private deck access.
Record grants, takeovers, source rotation and on-air changes with actor and
time. Keep the life tap history out of the event journal.

**Treat everything OBS receives as public.** Resolve the source independently
of any Clerk session, invite or player registration in the browser.
[Publication for a viewer](../../packages/backend/convex/model/publication.ts)
can consult the signed-in user. Factor out an anonymous policy using the
existing visibility check, `resultsAudience(tournament, false)` and
`listsReleased`. Apply the same policy to previewing the public output.
A valid key selects a source and cannot widen its audience.

| Content                     | Proposed public rule                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event and names             | Start with explicitly enabled public competitive events. Exclude setup, private, unlisted and registration-only events in the trial. Unlisted is a deliberately stricter broadcast default. Require both appearances to be cleared by the producer. Use the pairing's [public name stamps](../../packages/backend/convex/model/publicResults.ts) with email redaction. Allow hiding a name. Never fall back to contact details or an organizer label. |
| Match, life and round clock | Require public pairings and the exact published round. Held pairings stay off every public response, including feature queues. Use the [public round timer](../../packages/backend/convex/model/views.ts) only for its own round and tick [locally](../../packages/shared/src/timer-utils.ts). Label it **Round time**. Keep individual extensions and private reasons off air. A separate show clock can time breaks.                                |
| Records and standings       | Check the standings audience separately. Use the released ranks and records, labelled by round. Omit records if no suitable release exists. A playoff pairing cannot reveal a held cut early. Wait for final publication before declaring a champion.                                                                                                                                                                                                 |
| Bracket                     | Derive paths from phase and `bracketSeat` using [the existing bracket logic](../../packages/backend/convex/model/singleElimination.ts). Preserve Byes and Walkovers. Show only released rounds and results. Keep unpublished seeds and random tiebreakers private.                                                                                                                                                                                    |
| Decks and archetypes        | Require public list access, release timing and [per-list eligibility](../../packages/backend/convex/model/publicResults.ts) even when the producer is an organizer. Recheck on replacement or withdrawal. Never use an opponent's temporary access. Omit deck-derived labels, counts and ranking hints when lists are restricted.                                                                                                                     |
| End of show                 | Completion stops tracking and visiting access. An organizer may take released final graphics until they end the show. Cancellation, disablement, archive or pending cleanup blanks sources. Retire keys on reset or deletion and include new rows in [batched cleanup](../../packages/backend/convex/model/deletion.ts).                                                                                                                              |

Return a validated union of small responses such as `blank`, `match` and
`result`. A match response needs only the approved event and round labels,
table, left and right display fields, life, game score, optional round
clock anchor and theme. Keep raw documents, control tokens, registration
IDs, private notes and card lists out of it. A display URL should be
replaceable without changing operator access. Test the same URL signed
out and signed in as an Owner.

For example, suppose Round 6 is live, the last standings release was
Round 4, and decklists open at completion. The match graphic can show
the released pairing, life and games. Omit player records on that graphic.
The standings scene can still show **Through Round 4**. Neither source gets
an archetype, even if the producer can see both lists in the organizer
workspace.

## What to ship and what to leave behind

### 1. Run a real table end to end

The [phase 1 implementation plan](manastream-phase-1.md) breaks this
release into seven steps with dependencies, acceptance tests and a venue
rehearsal.

Build a thin [Convex adapter](../../packages/backend/convex/README.md)
in `tournaments/broadcast.ts` and put access, selection, scoring observations
and source projection in `model/broadcast/`. Start with the source contract
and a synthetic replay. Then add the organizer's Broadcast tab, a dedicated
mobile web controller and a transparent browser-source route in
[the web app](../../apps/web/src/routes). The normal [root route](../../apps/web/src/routes/__root.tsx)
loads Clerk and initializes the user. Give the output a minimal anonymous
entry that skips those dependencies, account writes, navigation, error
screens and toasts. Keep the editor out of its bundle.

Ship one legible match design with configurable colors and logo, preview,
Take, Clear, orientation, life, wins, drawn games, a round clock and a
result graphic. Use the same renderer in preview and OBS. A producer
can run the controller from the desk if a phone dies. Keep the Expo
[Life Tracker](../../apps/native/src/lib/life-totals.ts) local and offline.
Its [grouped history](../../apps/native/src/lib/life-history.ts) is a useful
interaction model. A future explicit **Connect to feature table** mode
could share pure controls through the common packages. Never upload a
personal archive or infer camera orientation from a player's identity.

**First release test.** On a synthetic event, run two matches through the
same OBS URL with a producer and a second operator. Change the held draw,
swap camera sides at unequal life, undo, draw a game, replace the phone
mid-game, report and correct a score, then Rewind the next round. Reload
OBS and interrupt the network. Verify these outcomes before a live trial.

- Preview changes never flash on air. No stale tap, wrong seat, private
  field, login prompt or error text appears. A disabled source goes blank.
  A cold reload reconstructs the current graphic without an operator tab.
- The official results, standings, timer and notifications match a control
  run without coverage. Run audience and revocation tests through
  [specHelpers](../../packages/backend/convex/specHelpers.ts), including
  cross-event IDs, reissued grants, held releases and a revoked open source.
- Measure tap-to-visible time at the venue. Aim for 95% of acknowledged
  changes on screen within one second of the tap on a healthy connection.
  Record disconnects and rejected edits separately. Check a large synthetic
  field for stable reads per tap and verify that a clock tick costs no write.
  Treat these as rehearsal targets until measured on the venue network.

### 2. Make a full day easier to direct

Add concurrent feature assignments, a queue and a second preview, then
commentator lower thirds, a break clock, released standings and a bracket
that fits the actual field. Port one familiar ManaStream theme against
the new contract. Keep a typed registry for compatible layouts, palettes,
fonts and fallback assets. Test long names, unequal scores and transparent
backgrounds at the production resolution. Wait for repeat customization
requests before building a freeform layout editor.

Add a simple coverage history from actual Takes. Suggest matches with
explanations such as “both 4–0” or “neither player featured yet” when the
underlying facts are available. A starred pairing that never aired should
earn no airtime. An organizer can use a held-round shortlist privately.
A producer sees only released options and permitted reasons. A suggestion
never changes opponents, seats or a result.

### 3. Bring back Magic-specific analysis

Start with a standalone card search, printing picker and popout. Then add
released deck graphics, archetype suggestions, metagame summaries and
exports. Reuse Paper Pairings' [canonical card names](../decklist-legality.md#coverage)
and structured boards. Its legality catalog lacks the printing artwork a
broadcast needs. Adapt [ManaStream's image selection and caching](https://github.com/jayXYZ/manastream/blob/6f6002d762cb2a54c5fde70121964c39678508cb/convex/deckCards.ts)
behind a separate lookup by card and printing. Prepare assets before Take
and fall back to text if unavailable. Never put an external request in
the scoreboard or result path. Show the sample size and unknown decks
alongside any metagame percentages. Validate classification against the
formats actually covered before using it to rank matches.

### 4. Add integrations only when a show needs them

- **OBS automation.** A [separate bridge prototype at a95a329](https://github.com/jayXYZ/manastream/blob/a95a32929edf4a769ad01c4b9030d596f69cce66/packages/obs-bridge/README.md)
  connects an outbound local process to OBS. It is outside the reviewed
  main branch. Reuse the ideas of expiring commands, acknowledgments and
  connection status if manual scene changes become a bottleneck. Start with
  producer-triggered scene cues, keep credentials on the OBS machine and
  leave raw commands and stream start/stop out of the initial bridge.
- **Delay.** If the full composited feed is delayed together, graphics
  travel with the video. If only the camera feed is delayed, life taps
  and clocks can spoil the action even with manual Take. That setup needs
  timestamped, buffered graphics synchronized to the camera and a tested
  way to discard queued content. Confirm the venue signal path before
  relying on the first release. A delayed broadcast does not delay the
  event page. Anyone following Public Results can still see released scores.
- **External hosts.** If demand persists, keep an adapter on the ingest
  side with explicit source identity and freshness. Feed the same preview
  and rendering contracts. An import failure should only affect that
  external production. Skip legacy data migration, a generic provider
  interface and a public JSON API in the initial implementation.

## Evidence and limits

The temporary clone passed all 297 existing Vitest tests across 48 files.
The two additional synthetic checks above ran separately.

In Paper Pairings, 162 tests passed across ten focused backend suites
covering publication, public results and lists, standings review, event
staff, fixed tables, table status, bracket-first events, timers and
extensions. I checked those behaviors against [the competitive rules](../../CONTEXT.md).
The full `VITEST_MAX_WORKERS=2 pnpm check` also passed, including 2,901
workspace tests and 15 Node tests. This run used Node 26.13.1 and pnpm
11.9.0 on the working tree at `ae3f389`, including local web edits.
The focused tests are included in that total.

These checks cover existing behavior. I did not connect to a live Melee
event, exercise the bridge, stream through OBS or verify a deployment.

## Decisions before scheduling the first show

- **How many tables need to be ready at once?** If the crew follows two
  matches from the start, bring concurrent assignments into the first trial.
- **Where does delay enter the signal?** If cameras arrive late, test
  synchronized playback before showing live life totals.
- **When can decks be shown?** If the event expects a deck breakdown before
  public list release, agree on a separate publication policy first. A
  production grant alone should never unlock a private deck.
