# ManaStream phase 1 · One feature table in Paper Pairings

Implementation plan · 21 December 2026 · Proposed against `ae3f389`

[Architecture review](manastream-rewrite.md) · [Build order](#build-order) ·
[Command rules](#command-rules) · [Verification](#verification) ·
[First show](#first-show)

**The release is ready when a producer and a table operator can cover two
successive matches through one OBS browser source, lose a phone mid-game
and finish the round without changing a single official result through
the broadcast controls.** A solo organizer must also be able to do it.

This plan covers graphics and controls. OBS handles cameras, sound, scenes,
encoding and distribution. The camera feed must arrive in sync with the
operator, or delay must be applied to the complete composition. If cameras
are delayed independently, keep live totals off air until synchronized
playback has been tested.

## Scope for the first show

- One explicitly enabled production per **public competitive tournament**,
  one controlled match at a time, one private Preview and one public output.
  A producer may prepare the next pairing while the previous graphic stays up.
- An organizer can mark a candidate during a held draw and use existing
  table moves. Only a released, eligible two-player match can reach a phone
  or OBS. Automatic publication still works.
- One transparent design with accent colors, optional organization logo,
  event and round labels, table, player names or anonymous labels, life,
  games won, games drawn, Round time and a separate result graphic.
- Mobile web controls for life, undo, game changes, correction and orientation.
  The producer can take over from the desk. The existing personal
  [Expo Life Tracker](../../apps/native/src/lib/life-totals.ts) stays offline.
- Defer records, decklists, recommendations, brackets, standings scenes,
  commentary, card search, multiple active tables, OBS commands, external
  hosts and any new video transport. No change to the [event pilot](../../TODO.md#before-the-pilot).

**Worked example.** The organizer marks Table 14 in a held draw and swaps
it with the camera table using Pairings. The move invalidates the earlier
selection. The organizer reviews the new Table 1 and publishes. The producer
confirms the two players, the operator identifies camera left, and **Take**
puts the graphic on air. At 17–9 life the camera flips. After a swap, the
same player still has 17. A reported 2–1 stops tracking. The producer takes
the result when ready, then clears the screen. The next match starts at
20–20 without replacing the URL.

## Build order

Each row is a reviewable change. Keep access off by default until the
complete flow passes. After step 3, the table controls and official result
integration can proceed independently. Build the screens against fixtures
in the meantime.

| Step | Depends on | Deliverable                                                  | Exit check                                                             |
| ---- | ---------- | ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| 1    | —          | OBS entry, public response shapes and synthetic playback     | A cold source works with Clerk blocked and no account.                 |
| 2    | 1          | Production, source key, permissions and fail-closed reads    | Enable, rotate and disable while an anonymous client stays subscribed. |
| 3    | 2          | Held candidate, released assignment, Preview, Take and Clear | Two producers cannot overwrite each other's selection.                 |
| 4    | 3          | One writer, observed game state, undo and recovery           | A late input cannot change a new game, pairing or operator's state.    |
| 5    | 3          | Clock, result projection and tournament lifecycle            | Corrections and Rewind retire stale graphics.                          |
| 6    | 4, 5       | Complete web controls, shared renderer and phone handoff     | Run two matches in separate browser contexts on one URL.               |
| 7    | 6          | Regression suite, operator guide and venue rehearsal         | Record a go or hold decision on the intended build and equipment.      |

### 1. Prove the OBS entry and freeze the public contract

The [Start middleware](../../apps/web/src/start.ts) invokes Clerk, the
[root layout](../../apps/web/src/routes/__root.tsx) initializes accounts,
and [the router](../../apps/web/src/router.tsx) can render application errors.
Use a small static HTML entry in the **same web deployment**. Prove the
delivery path first so the rest of the work has a stable target.

- [ ] Add `apps/web/obs/index.html` and a dedicated Vite entry. Build it
      into the already ignored `apps/web/public/build/obs/` before the
      main web build, with a script for local development and Playwright.
      Disable copying the parent public directory into this build. Use the
      web app's Convex URL and relative asset paths. Exercise clean builds,
      local static serving, the performance build and the hosted web target.
- [ ] Use `/build/obs/index.html#<sourceKey>` as the proposed browser URL.
      The fragment keeps the key out of the initial web request. Test that
      an OBS refresh preserves it. Mount an anonymous Convex client and
      exactly one source subscription. No Clerk, cookies for authorization,
      account setup, router, Sentry breadcrumbs, toasts, or editor imports.
      Keep the page transparent before JavaScript and on render failure.
- [ ] Define the following discriminated union in backend return validators.
      Use static fixtures in the renderer test harness until the query
      lands in step 2. Then derive web props from the generated API. Put
      the renderer in `apps/web/src/components/broadcast/graphic/`. Pass only these
      props and a local clock. Use the same component for Preview and OBS.

| Kind     | Entire allowed payload beyond the kind                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `blank`  | Nothing. Use for missing, malformed, disabled, unauthorized and stale selections.                                                            |
| `test`   | A built-in synthetic pattern with sample names, life and clock. No event fields.                                                             |
| `match`  | Approved event and round labels, table, best-of, left and right name, life and wins, shared draws, optional round clock and theme.           |
| `result` | Same approved labels, table, oriented names and theme. Played score and draws, or a neutral “Match complete” for an award. No life or clock. |

- [ ] Render synthetic fixtures at 1920 × 1080 and 1280 × 720. Include
      equal names, withheld names, long Unicode text, negative life, three
      digits, overtime, missing art and a cold blank frame. Test the actual
      public response keys recursively. No player documents, internal IDs, notes,
      operator details, raw deck data, hidden labels or source keys.

### 2. Establish the data and access boundaries

Follow the [backend layout](../../packages/backend/convex/README.md). Put
validated queries and mutations in `tournaments/broadcast.ts` and logic in
`model/broadcast/{access,production,assignments,observations,projection}.ts`.
Use ordinary model helpers so access checks and writes share a transaction.
Add these tables to [the schema](../../packages/backend/convex/schema.ts).
Names below are proposed. Existing tournament rows continue to own all
competition data.

| Table                  | Fields and indexes to start with                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `broadcastProductions` | Tournament ID, enabled state, production generation, organization archive generation, private candidate, draft choice, draft revision, controlled assignment ID and control revision. Unique lookup by tournament ID.                                                                                                              |
| `broadcastSources`     | Tournament and production IDs, unique opaque key, program revision and live choice. Index by key and by tournament ID. One active source per production. Deleting it retires the key.                                                                                                                                              |
| `broadcastAssignments` | Tournament, production, round, match and exact two seat row IDs, production generation, reviewed draw and release versions, appearance permissions, writer grant and generation, observed game state, observation revision, last accepted command and bounded undo. Index by production and match, plus tournament ID for cleanup. |

- [ ] Enforce one production and one active source with indexed reads and
      inserts in the same mutation. Key every join to the same tournament.
      Mint a random 32-character key with the existing [code helper](../../packages/backend/convex/model/codes.ts)
      and a collision check. Restrict URL retrieval to the producer console.
      Keep keys out of audit events, telemetry, screenshots and test traces.
- [ ] Implement `enable`, `rotateSource`, `disable`, `console` and `source`.
      Enable starts blank. Rotation retires the old key and starts the new
      source blank. Disable ends control, invalidates drafts and retires
      the source. Use the source row ID as its generation in producer
      commands. Re-enabling increments the production generation, so
      cycling the switch cannot restore old grants or clearances.
- [ ] Require an active organization, no pending cleanup, a public event
      past setup, a competitive format and [public pairing access](../../packages/backend/convex/model/publication.ts)
      via `resultsAudience(tournament, false)`. Exclude cancellation. Require
      explicit enablement before any output, including a test pattern.
      Apply these conditions to every projection and Take. A signed-in
      Owner gets the same source response as an anonymous browser. Never
      call a viewer-aware helper that upgrades access from a session.
- [ ] Keep configuration and emergency shutdown reachable to authorized
      organizers even when output is ineligible. Apply the existing
      [rate-limit policy](../rate-limiting.md) to provisioning and key
      creation. Leave emergency Clear and revocation usable during bursts.

| Actor                                         | Authority                                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Owner or Admin                                | Enable, disable, rotate the source and grant or revoke one table controller. Also has producer controls.                                 |
| Active organization member acting as producer | Mark a candidate, review appearances, stage, Take, Clear, correct orientation and take over at the desk. No new competition permissions. |
| Visiting Coverage helper                      | Existing [read-only board](../event-staff.md) stays unchanged. Only a separate grant can activate controls for one released assignment.  |
| Other visitors, players and source viewers    | No production controls. A source key can only read the public graphic.                                                                   |

Use [organizer access](../../packages/backend/convex/model/tournaments.ts)
and the existing Owner/Admin role check. For visiting operators, attach
the grant to a specific `eventStaff` row with role `coverage`. Reuse the
[staff identity, competitor and lifecycle checks](../../packages/backend/convex/model/eventStaff.ts).
Resolve the caller server-side on each read and write. Never use a staff
link as authentication. Revocation and reissuing the same role create
different identities. A helper confirmed as an entrant loses control.

### 3. Bind a reviewed match to Preview and program

- [ ] Add **Mark for coverage** to the organizer's Pairings row when
      enabled. Keep one private candidate. Record the round ID, match ID,
      both seat IDs, table and `pairingRevision`. Reuse the existing
      [change-table dialog](../../apps/web/src/components/organizer-workspace/tournament-manager/pairings/change-table-dialog.tsx)
      and its review of both occupants. A mark never moves a player or
      publishes a draw. On edits, require another review. Keep held details
      out of visiting staff queries, URLs and the public source.
- [ ] Implement `markCandidate`, `stageMatch`, `reviewAppearance`,
      `stageGraphic`, `take` and `clear`. A released table can be staged
      without a mark. Use an indexed table lookup for the current round.
      Verify the exact event, phase, round, match and [two distinct seats](../../packages/backend/convex/model/tournaments.ts).
      Reject byes, walkovers, missing seats, Ghost Matches, held tables
      and finished matches for new tracking. Reuse an existing valid
      assignment on return. A redraw starts a new assignment. Record
      `pairingsPublishedAt`, `pairingRevision`, `tableStatusRevision`
      and the event rewind counter alongside the IDs. Compare to the
      selected rows directly. Never fall back to the latest round.
- [ ] Confirm each player's willingness to appear separately from whether
      to show their name. Require both clearances before control or Take.
      Use the [pairing name stamp and public redaction](../../packages/backend/convex/model/publicResults.ts).
      Supply “Player A” and “Player B” when withheld, missing or ambiguous.
      Bind those labels to the seats. Withdrawing permission invalidates
      the live choice, pending preview and writer on connected clients. A new
      clearance requires a fresh Take.
- [ ] Keep Preview and program as separate values. Each choice contains
      its kind, assignment reference when applicable, camera-left seat
      and approved theme. Pin the appearance revision and, for results,
      the exact result revision. Copy the reviewed choice on Take. Derive
      current permitted observations and clock at read time. A synthetic
      test pattern uses the same Preview and Take path. Staging
      changes to the same match must leave live orientation, colors and
      labels alone. Never expose the draft object through `source`.

### 4. Track observed games and recover control

- [ ] Implement `grantOperator`, `revokeOperator`, `claimController`,
      `takeOver`, `controller` and `observe`. One controlled assignment
      per production. Assigning the next match ends the old writer's
      access, even while its last graphic remains on air. Previewing alone
      never transfers control. The producer may operate directly without
      creating a visiting role.
- [ ] Bind each successful claim to the authorized actor and one browser
      session. Give that client a fresh writer token only on claim. A
      second tab is read-only until an explicit handoff. Takeover retains
      acknowledged life and games, increments the writer generation and
      invalidates all prior tokens. Revocation leaves the last acknowledged
      graphic in place for desk recovery. Withdrawal of appearance or
      event access takes precedence and blanks it.
- [ ] Model life by seat, starting at 20. Accept signed integer deltas,
      including changes to zero and below. Use explicit **Game won** and
      **Drawn game** actions. Reuse [match structure](../../packages/shared/src/match-structure.ts)
      for best-of-1, 3 and 5 and drawn-game limits. An observed 0–0 start
      is valid. A drawn game is distinct from a drawn match. Reaching the
      required wins preserves the last life totals and stops further
      play input until correction. Never infer a result from life,
      time or observed wins.
- [ ] Store up to 20 grouped changes with their before-values, including
      game boundaries. Undo restores the last group. A reviewed desk
      correction can set both totals and game counts after a missed game.
      Advance the revision on every accepted edit. Advance the game
      generation on every boundary, correction or boundary undo, even
      when the visible game number goes backwards.

### 5. Follow the clock, results and event lifecycle

- [ ] Project only a running deadline or paused remainder for the selected
      round. Tick on the client with [shared timer math](../../packages/shared/src/timer-utils.ts).
      Recompute on wake. Handle pause, adjustment, restart, overtime and
      clear. Hide the clock if absent, finished or pointing at another
      round. Show **Round time** without individual extensions or reasons.
- [ ] On the first official result, stop observation writes. Leave the
      last observed score visible with no clock. Show discrepancies only
      on the desk. Let the producer stage and take the public result.
      Match games to the stored seats, including drawn games. Follow
      `currentResultRevisionId` for player reports, staff changes and
      awards. Never call [the result writers](../../packages/backend/convex/model/matchResults.ts)
      from a broadcast operation.
- [ ] Use this transition table in both the backend tests and the crew
      guide. Check current state on every read and write. A stale selection
      resolves to blank even before any cleanup runs.

| Trigger                                                           | Required behavior                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another table or round becomes current                            | No automatic switch. A released result remains available for recap. Never borrow the new clock.                                                                                                                            |
| Official score corrected                                          | A draft or live result pinned to the old revision becomes invalid. Blank the stale result and require review and Take.                                                                                                     |
| Table marked empty and later reopened                             | Retire tracking and blank its graphic. Bind to `tableStatusRevision` so reopening cannot silently restore it. Never publish the flag or note.                                                                              |
| Rewind                                                            | Bind to `standingsRewindRevision` in [progression](../../packages/backend/convex/model/progression.ts). Invalidate prior assignments and commands, including reused round IDs. A timer reset alone must preserve tracking. |
| Completion                                                        | End tracking and visiting access. Allow organizer-controlled released results until shutdown. Never declare a champion from this graphic.                                                                                  |
| Cancellation, audience loss or visibility change away from public | Blank output. Retire the active source when the event is hidden. Restoring visibility must never put it back on air automatically.                                                                                         |
| Archive, reset, delete or clone                                   | Reject reads and writes while archived or pending cleanup. Prevent payment-related restoration from reviving a source. Drain operational data on reset and deletion. Copies start disabled.                                |

- [ ] In [visibility changes](../../packages/backend/convex/tournaments/lifecycle.ts)
      and audience edits in `updateTournamentSetup`, retire the source
      in the same transaction if public access is lost. Track a broadcast
      generation on the organization, incremented by [archive](../../packages/backend/convex/organizations.ts)
      and checked against the production. Avoid scanning organization
      history. Add the three tables to
      [batched deletion](../../packages/backend/convex/model/deletion.ts)
      under its shared budget. Test multiple passes and reset followed
      by deletion. No legacy imports or backfills.
- [ ] Follow the [audit convention](../refactors/10-audit-event-coupling.md).
      In the owning mutation record enable, disable, rotation, grants,
      revocations, producer takeover, clearance changes, desk corrections,
      Take and Clear with actor, time and relevant round/table. No duplicate
      entries on refusals or retries. Keep life taps and private preview
      edits out of the journal. Update the event validator, Activity text,
      [audit policy](../audit-policy.md) and [rate-limit policy](../rate-limiting.md).

### 6. Assemble the three screens

- [ ] **Producer.** Add `admin.tournaments.$tournamentId.broadcast.tsx`,
      a Broadcast item in [the subnav](../../apps/web/src/components/organizer-workspace/tournament-manager/tournament-manager-subnav.tsx)
      and the competition-route guard in [the parent route](../../apps/web/src/routes/admin.tournaments.$tournamentId.tsx).
      Use `useManagedTournament()` for the actual ID. The URL contains
      the public code. Registration-only links return to Overview.
      Keep tournament progression actions visually separate from Take.
- [ ] Place **Preview** and **On air** side by side on a desktop. Show
      source setup, eligible table picker, operator and camera orientation,
      clearance, result discrepancies and stale-state explanations outside
      the graphic. Provide persistent Clear and a deliberate desk takeover.
      Show the server's selected output as program state. Without a bridge
      the desk cannot assert that OBS is actually streaming.
- [ ] **Phone.** Open `/broadcast/controller/$link` from the existing
      [staff board](../../apps/web/src/components/event-staff-board.tsx)
      only when granted. Use a standalone signed-in route
      `broadcast.controller.$link.tsx` with the existing staff link.
      Keep organizer data off the phone. Show the event, round and table,
      confirm camera left, then provide two large tap regions, undo,
      game actions, pending changes and a clear revoked or disconnected
      state. Keep controls usable at 320 CSS pixels, in landscape and
      with keyboard and screen reader input. Keep the phone's seat
      mapping independent of OBS orientation. The operator proposes
      orientation and the producer confirms it through Preview and Take.
- [ ] **OBS.** Render a single transparent composition with stable text
      positions and locally available fonts. Use a small set of tested
      color pairs and the existing [organization profile image](../../packages/backend/convex/organizations.ts)
      when explicitly selected. Bind the reviewed image to the choice.
      If unavailable or replaced, omit it until reviewed. No arbitrary
      remote image URLs or new upload flow. Asset failure must never hide
      the score or leave a broken image on screen.

### 7. Rehearse and document the release

- [ ] Complete the verification matrix below and the physical rehearsal.
      Record commit, deployment, OBS version, canvas size, devices, signal
      delay, network, observed timings, failures and a go or hold decision
      in [delivery status](../delivery-status.md).
- [ ] With implementation, update [competitive vocabulary](../../CONTEXT.md),
      [visiting staff](../event-staff.md), [registration-only behavior](../registration-only.md),
      [performance checks](../performance.md) and the README reference.
      Add `docs/broadcast.md` with setup, rotation, player withdrawal,
      takeover, disconnect and emergency hide instructions. Update
      [the roadmap](../../TODO.md) on merge. Keep deployment evidence separate.

## Command rules

### Reads

Keep the subscriptions separate. Use the generated API under
`api.tournaments.broadcast` and validate both arguments and return values.

| Query        | Inputs                                                         | Response and scope                                                                                                                                                                    |
| ------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `console`    | Tournament ID                                                  | Producer permissions, setup, private candidate, reviewed draft, selected program, control status, conflicts and expected revisions. Reuse the Pairings page for full-field selection. |
| `controller` | Staff link or authenticated desk context and a reconnect nonce | Only the assigned table, seat labels, orientation, observed counters, current writer status, revision and last acknowledgement. No other tables, URL key or reusable writer token.    |
| `source`     | Source key and a reconnect nonce                               | One public graphic. Resolve the program, assignment, exact match and two seats through indexed reads. Never return a console error, standings, full draw or draft.                    |

### Writes

Every mutation verifies current identity, event scope and permission
before returning even a duplicate acknowledgement. Pass typed IDs and
expected versions. Return the new revision on success. For review
conflicts, refresh the relevant preview or assignment and explain what
changed. Never silently retry with new versions.

| Request               | Check in the transaction                                                                                           | Commit together                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage or edit preview | Expected draft revision, current pairing and eligibility for that choice                                           | Draft and incremented draft revision. No program write.                                                                                                                       |
| Take                  | Draft and program revisions, source generation, pairing, clearance, orientation and any result revision            | Copy the reviewed choice to program, advance program revision and log once. Live life changes alone do not invalidate Take.                                                   |
| Clear                 | Current producer and target source generation. Permit an emergency clear even if the preview is stale.             | Set program blank and advance program revision even if already blank, defeating an in-flight Take.                                                                            |
| Change writer         | Expected control revision and still-eligible assignment, actor and grant                                           | Replace writer, advance control revision, invalidate old sessions and preserve acknowledged observations.                                                                     |
| Observe or undo       | Exact assignment, writer token and generation, game generation, expected observation revision, seat and command ID | Apply one typed operation, update undo and acknowledgement, advance revision. A game change records the win or draw and resets both life totals for the next game atomically. |

**Example race.** Preview B is draft 9 while A is live at program 12.
Clear advances program to 13. A delayed Take expecting 12 fails, even
if draft 9 is unchanged. If Take wins the race, Clear still blanks that
source. A delayed Clear for a retired source cannot blank its replacement.

**Ordering.** Keep one command in flight per controller. Remember the
last accepted command ID, normalized payload and acknowledgement with
the assignment. Return that acknowledgement for an identical repeat
from the same current writer. Refuse changed payloads and all older
revisions. An earlier game's delayed life delta must fail even after undo.
Use immutable seat IDs for input. A camera-side swap changes the view,
never the score. Expire pending side confirmations after a swap.

**Transport.** Use Convex subscriptions for reads. Follow the bounded,
authenticated HTTP approach in [player writes](../../packages/tournament-core/src/player-writes.ts)
for time-sensitive commands, including Take. Avoid replay on reconnect.
Show taps immediately as pending, combine rapid same-seat taps briefly
and send deltas without waiting for the entire undo window. Require an
acknowledgement before a game boundary. On timeout, session change or
disconnect, stop sending, quarantine unsent taps and re-read the grant,
assignment and last acknowledgement. Discard stale intent. Offer a
reviewed correction when totals differ. An in-flight write may have
committed even when its response was lost.

**OBS recovery.** Start blank. Blank immediately on an invalid response.
After two seconds of detected socket loss, fade to transparent and stop
the clock. Require a fresh subscription result after reconnect or browser
wake before drawing again. Use a new observation nonce on reconnect so
a cached frame cannot count as a fresh response. Test with a rotated
key and a disconnected source. Detection can lag a real outage. A local
OBS hide shortcut is the final emergency control.

## Verification

Start the backend specs with [specHelpers](../../packages/backend/convex/specHelpers.ts),
including `seedTournamentWithPlayers`, `currentRound`, `matchForPlayer`
and `playOutCurrentRound`. Exercise public functions under distinct
identities. Each numbered step ships with its tests.

| Proposed test                       | Required assertions                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `broadcastAccess.convex.spec.ts`    | Owner vs Staff, Coverage with and without a grant, judge, scorekeeper, confirmed competitor, outsider, signed-out, cross-event and convention sibling IDs. Revoke and reissue a role while a command is pending.                                                                                                                                     |
| `broadcastSource.convex.spec.ts`    | Blank for refused cases. Recursively assert the exact payload for every kind, both signed in and out. Seed a private “60 Mountain” deck, email-shaped name, extension reason and staff note. None may reach the response. Extend [return-contract tests](../../packages/backend/convex/returnContracts.convex.spec.ts) without exempting the source. |
| `broadcastDirection.convex.spec.ts` | Held edit, fixed-table conflict, automatic publication, two simultaneous Takes, Clear racing Take, key rotation, withdrawing permission and restaging the same match. No preview fields appear before Take.                                                                                                                                          |
| `broadcastTracking.convex.spec.ts`  | Hold a delta from game one, finish the game, deliver it after reset and assert both players remain at 20. Also cover duplicate IDs, undo across games, drawn games, best-of variants, unequal life after swap, lost acknowledgement and old phone after takeover.                                                                                    |
| `broadcastLifecycle.convex.spec.ts` | Clock changes, official reports, awards, corrections, Ghost Match and reopen, Rewind with reused IDs, completion, cancellation, visibility off and on, archived organization restoration, clone and multi-batch reset/delete.                                                                                                                        |
| Web `src/**/*.test.tsx`             | Test Preview and program isolation, identity changes, connection recovery, pending taps, fast input, keyboard controls, fallback assets and clock ticks with fake time. Use broadcast in the filenames for focused runs.                                                                                                                             |
| `broadcast.spec.ts` under web E2E   | Producer, helper and anonymous OBS in isolated contexts. Disconnect each independently, revoke during the gap and reload. Verify the same URL across two matches. Exercise signing out and switching accounts. Keep sensitive traces off.                                                                                                            |

For the browser rehearsal, reuse the [two-staff sign-in pattern](../../apps/web/e2e/organizer-two-staff.spec.ts)
with a separate helper account outside the organization. Use the event
staff code flow to grant Coverage, then explicitly grant control. Do not
promote the helper to organization membership to make the test pass.

**No competition side effects.** Run the same seeded event with coverage
disabled and enabled. Apply identical organizer actions, including table
moves. Compare pairings, match revisions, timer state, standings and
notification intents after normalizing IDs and timestamps. Permit only
the expected extra broadcast rows and audit events. Check reads per life
change with small and large fields. The source reads its assignment and
two indexed seats, never the entire round. Local clock ticks write nothing.

**Implementation checks.** Run these from the workspace root as relevant
slices land. The last command targets the proposed spec and needs the
[matching dev setup](../../apps/web/e2e/README.md).

```sh
pnpm --filter @paper-pairings/backend test broadcast
pnpm --filter @paper-pairings/web test broadcast
VITEST_MAX_WORKERS=2 pnpm check
pnpm check:performance
pnpm test:e2e broadcast
```

Add the static source to the build checks explicitly. Fetch its generated
HTML and assets, confirm the client bundle excludes Clerk and editor code,
and run a browser test with account services blocked. Existing SSR route
checks alone cannot validate a separately served HTML file.

## First show

1. **Prepare an isolated event.** Use synthetic players on a dedicated
   development deployment. The existing [test creator](../../packages/backend/convex/tournaments/testing.ts)
   starts unlisted. First verify refusal, then explicitly set the isolated
   fixture public. Keep real unlisted events out of this test.
2. **Run the worked example.** Use a production build, the crew's phones
   and a real OBS browser source. Check transparency at both resolutions,
   switch scenes, hide and reactivate the source, close the desk tab and
   reload OBS. Verify the graphic reconstructs from authorized server state.
3. **Force failures.** Replace a phone during a game. Interrupt OBS,
   Clear while offline and reconnect. Correct a result while it is on
   screen. Rewind the next round and review the reopened table. Rotate
   the URL and confirm the old source remains blank.
4. **Measure.** Film the phone and OBS preview in the same shot. Sample
   at least 100 acknowledged life changes under venue conditions. Target
   at least 95% visible within one second of the tap. Record lost, refused
   and duplicate inputs separately. Check the signal stays synchronized.
5. **Make the call.** Hold live use for any private-field exposure,
   unintended official change, stale score surviving recovery, wrong
   player, unreliable Clear, missed latency target or unsynchronized
   camera feed. Fix and repeat the failing scenario on the target build.
6. **Stop safely.** Hide the browser source locally first. Clear the
   program, disable the production and verify the previous URL is blank.
   During a network outage keep it hidden locally until disablement is
   acknowledged. Continue tournament operations and switch to the prepared
   plain camera scene. No tournament rollback or database reset is needed.
