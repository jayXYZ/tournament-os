# Backend spec fixtures — conventions

Refactor 09 is done; this page records the conventions it left behind. The
handoff prompt it replaces is in git history.

## Scenarios go through the public seam

`packages/backend/convex/specHelpers.ts` is the one shared fixture module, and
its scenarios build state with the mutations real clients call, so a fixture
cannot drift from write policy:

- `seedTournamentWithPlayers` creates the tournament, publishes it through the
  lifecycle mutation, and seats the field with `registerPlayers`. Capacity
  grows to fit the field.
- `registerPlayers` has players `1..N` (`playerIdentity` numbers) each call
  `registerSelf` under their own identity. Accounts, participants, name
  stamps, the confirmed count, and `player_registered` audit events all come
  from production writes, so audit-journal expectations include the seeded
  registrations. Seat a field after publication: registrations exist only
  once an event is open.
- `playOutCurrentRound` is the only definition. It sweeps every open
  two-player match at the phase's best-of, leaves byes and results already on
  the board, completes the round, and returns `{ round, pairKeys }` for
  rematch assertions. It never publishes pairings itself: the organizer
  records against held pairings and `completeRound` publishes them as part of
  the record, so the publication audit seam sees only lifecycle writes.

## `rawSeed` is the labeled escape hatch

`rawSeed(t, reason, seed)` runs a raw write and refuses a blank reason. Use it
only for state the public seam cannot produce, and say which invariant the
write sidesteps. Never use it to repair a counter or stamp the scenario is
meant to exercise. The shared scenarios keep one: `registerPlayers` pins
`tiebreakRandom` after registration (ascending, descending, or a per-player
function such as a seeded generator), because `registerSelf` hashes the
tournament seed with the player's code.

`seedOrganizer` still writes the organizer, organization, and membership rows
directly. By default it takes the organizer's code from the production
allocator, so accounts that `upsertMe` or `registerSelf` create later never
share it.

## Choosing a fixture

Use the [registration mutations](../../packages/backend/convex/tournaments/registrations.ts)
for guest scenarios. Call `addGuest` for a name, `enrollPlayer` for an email
or `admitLatePlayer` during the late-entry window. Prefer the public path
when revisiting inline seeds. Reserve `rawSeed` for cases such as a seat
in a setup-stage event or a deliberately oversized fixture, and explain
why the scenario needs it.
