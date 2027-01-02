# Registration is stored apart from the tournament lifecycle

A tournament's lifecycle used to have a `registration` stage, so "players can
sign up" and "play hasn't started" were the same fact. A draft event broke that:
seating its first draft had to fix the field while the event was still in
`registration`, so a `draftStarted` flag and a `rosterLifecycle` helper
overrode the lifecycle wherever it mattered. Organizers also had no way to
publish an event before taking players, or to stop sign-ups before the start.

The lifecycle is now `setup`, `upcoming`, `in_progress`, `completed` and
`cancelled`. Whether players can enter by themselves is a separate stored value,
`registration`, which is `open` or `closed` and can be `open` only while the
event is `upcoming`. `model/registrationState.ts` owns every change to it.

Starting play means seating the first draft or, without one, pairing round one.
Both go through `beginPlay` in `model/progression.ts`. `in_progress` with no
round yet is therefore an ordinary state, and whether a draft happened is read
from the phase's own draft record. Undoing that start returns the event to
`upcoming` with registration closed. Nothing reopens it but the organizer:
players left because of the start, and reopening by itself would let others take
their place before staff had looked.

A scheduled opening is a closed event with an optional `registrationOpensAt`,
not a third state. Readers that only need to know whether players can enter
never look at the time. The job carries the time it was scheduled for and does
nothing if the stored one has changed, so no job is ever cancelled.

A scheduled closing is `registrationClosesAt`, with a job of the same kind. It is
a setting an organizer makes at creation rather than a state, so closing early
leaves it in place and copies carry it. Only opening registration again after it
has passed clears it. The job does what closing by hand does and no more: one
meaning of "closed" was worth more than a stricter cut-off for payments already
underway. A late job would let players in after the time they were shown, so the
mutations that admit them also compare the clock (`takingEntries`).

Two checks follow from the split. `admissionOpen` asks whether anyone can still
be given a seat, which staff and payments already underway need.
`registrationOpen` also asks whether players can enter by themselves. Closing
registration pauses what the second one guards (sign-up, the automatic waitlist,
Personal Invitations) and ends nothing. Starting play ends them for good.

Conventions keep their own lifecycle, where `registration` still means the whole
live run ([ADR 0004](0004-composable-convention-ticket-types.md)).

This is pre-production, so the database is reset rather than migrated.

## Considered options

- **Keep `registration` as a stage and add a "closed" one.** Every check for
  "not started yet" would then have to name both, and a scheduled opening would
  need a third.
- **Derive open or closed from times alone.** A query can't react to a time
  passing, so lists and the waitlist would still need a job at that moment.
- **Reopen registration on undo if it was open before.** Organizers who undo a
  start are usually fixing the field, which is when a new sign-up hurts most.
