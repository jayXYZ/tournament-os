# Players join an on-demand event's line, and sessions start from it

Agreed design, checked against `bc6f665c8` and now built. The rules are in
[`CONTEXT.md`](../../CONTEXT.md#containers) and the card holds in the
[payments guide](../payments.md#card-holds-for-on-demand-events). This page keeps the
reasons and the known gaps.

## Why

Players currently join one specific session of an [On-demand Event](../../CONTEXT.md#containers).
That has two problems:

- **A race during payment.** Checkout doesn't reserve a seat. If twelve players
  pay for an eight-player draft, four lose their card hold, read “Payment not
  completed”, and have to find the next session and pay again.
- **No-shows can't be replaced.** A full event starts at once unless check-in is
  on. With check-in on, one missing player holds up the other seven while new
  players join the next session.

Scheduled events, and series of scheduled sessions, don't change.

## How it works

Eight-player sessions are used as the example throughout. The size is the event's
player capacity, which the organizer sets.

1. **Join.** A player joins the line. On a paid event this takes a Card Hold.
   Their place is set when the entry is confirmed, not when Checkout opens.
2. **Create.** When eight players are waiting, the first eight get seats in a new
   session, such as “Friday Draft #3”. Each has five minutes to check in.
3. **Replace.** A player who misses their deadline, leaves, or is skipped by staff
   loses the seat, and their hold is released. The next player in line takes it,
   with five minutes of their own. Anyone who lost a seat can rejoin at the back.
4. **Start.** Once all eight have checked in, the session starts and their cards
   are charged.
5. **Close.** At the last start, the line stops taking players and creating
   sessions. Everyone still waiting is released without being charged.

With check-in off, a session starts as soon as it is created, and no-shows aren't
replaced.

### Seats and order

A seat belongs to its player from the moment the session is created. Checking in
faster gains nothing, and missing the deadline is the only way to lose the seat to
someone else.

When a player joins or a seat opens, the line gives out seats in this order:

1. Empty seats in sessions that haven't started, oldest session first.
2. A new session, once enough players are waiting to fill one.

| Waiting | Sessions checking in | What happens                                                |
| ------: | -------------------- | ----------------------------------------------------------- |
|       7 | None                 | The page shows “7 of 8”.                                    |
|      12 | None                 | The first eight get a session. Four wait.                   |
|       4 | #3, one seat empty   | The first of the four takes the seat. Three wait.           |
|       0 | #3, one seat empty   | #3 keeps its seven. The next player to join takes the seat. |

Staff can start a session short with at least two checked-in players. They can also
create one before the line fills.

### The last start

A session created before the last start is an ordinary session afterward. Its
players keep their full check-in time and it can still take replacements from
those already waiting. The line releases the rest once no session needs them.

### Playing again

A player has one place at a time, either in line or in a session that hasn't
started. They can't join while active in an unfinished session of the same series.
Dropping or being eliminated frees them at once, so a player who loses round one can
drop and rejoin while that session is still playing. Dropping during an unfinished
match is still a Concession. Once they're out, or the session is over, its player
view links back to the line with **Find another session**.

Reinstating a player, or rewinding the round that eliminated them, can make them
active again while they wait in line. Giving out seats therefore skips anyone active
in another session, and they keep their place. If they already have a seat in
another session, staff drop them from one.

## Design

**The line is the waiting tournament that already exists.** It keeps its hours,
settings, phases, Public Code and convention. It accepts more entries than one
session holds, never plays, and moves groups of players into new sessions. Signup,
approval, registration questions, decklists, staff enrollment, badge checks and
discovery keep working against it. A separate queue table would need its own version
of each.

`onDemand` then identifies a line. Its sessions are ordinary tournaments with a
`seriesId` and no `onDemand`, so the existing roster, attendance and round tools work
on them as soon as they are created.

### Schema

| Table                     | Change                                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tournaments`             | `checkInMinutes`, default 5. `checkInEnabled` defaults to on for a line. `formingFrom` names a session's line until it starts.                                                                                      |
| `tournamentRegistrations` | `confirmedAt`, which orders the line, and `checkInBy`. `attendance` records check-in, now by the player as well as by staff. `missedCheckIn` names the session a player lost their seat in, until they enter again. |
| `eventSeries`             | `lineId`. `repeats` stays. Off means the line closes once its session starts.                                                                                                                                       |
| `deliveries`              | A `check_in` push that belongs to a registration and has no round.                                                                                                                                                  |

Reset the database rather than migrating it.

### Moving players

One job gives out seats. Every trigger schedules it: a join, a departure, a skip, an
expired deadline or a settings change. It recalculates from current state, so
duplicate and late runs are harmless. Creating a session and seating its players is
one mutation, and so is each round of replacements. Starting the session is a separate
one, so a start that fails never undoes the seats.

Closing a line cancels the tournament that holds it, whether the organizer does it, the
last start passes, or its session starts with Keep running off. Its lifecycle then reads
`cancelled`, which the apps should show as “Closed”. Sessions it already created carry
on. If staff cancel a session before it starts, its players are released rather than
returned to the line.

Seating moves the registration to the session with its payment orders and their
refunds, decklist and its original, answers and enrollment email. Changing
`tournamentId` keeps every registration and order ID, so a Stripe webhook that
arrives later still finds its order. `tiebreakRandom` is recalculated from the
session's seed.

A player who loses a seat before the start has their row moved back to the line as
cancelled. Rejoining reuses it. This matters in a quiet venue, where the player who
just missed check-in can be the next one in line for the same session. Once play
starts, rows stay in the session, and joining again creates a fresh entry and order.

Starting clears `formingFrom`. Undoing the start doesn't restore it, so that session
takes no more replacements and never restarts by itself.

A Player Meeting or a fixed table conflict leaves the start to the organizer, as
now. An entry Awaiting Player Details isn't given a seat until it has a name. While
the organization is suspended nobody is seated, and check-in deadlines restart when it
is reinstated. A line past its last start still closes, so no card stays held.

### Card holds

`holdGoal` in `payments/holds.ts` currently captures an authorized order once its
event stops waiting. A line stops waiting when it closes, so that rule would charge
everyone left in it. Replace it with:

| The order belongs to                         | Goal    |
| -------------------------------------------- | ------- |
| A line that still has use for its players    | Keep    |
| A closed or cancelled line                   | Release |
| A forming session                            | Keep    |
| A session that started, even if since undone | Capture |
| A cancelled session                          | Release |

A Checkout that completes after the line stops taking players is released. A session
starting no longer closes unfinished checkouts, because those players are joining
the line.

### What goes away

- `openNextSession`, `requestNextSession`, `openSession` and the rules about which
  session had the last room
- The rules that start a waiting event itself, or keep it past its last start
- Automatic Waitlist on on-demand events, since the line replaces it

## What people see

- **Player.** The series page becomes the signup page, and the line's own event link
  shows the same one. It shows the count toward the next session, the player's place, and
  the sessions in play. A player with a seat sees their session, a countdown and
  **Check in**. Payment return says they are in line, and that the card is charged
  when their session starts.
- **Organizer.** The line lists who is waiting, and offers **Create session now** and
  **Close line**. Each session opens in the usual tournament manager, where the
  roster adds time left to check in, **Skip** and the replacement history. Staff can
  check a player in or undo it.
- **Lists.** Public lists show the series once, as now. A closed line never appears
  as a finished tournament in results or player history.
- **Alerts.** Getting a seat sends a push to the native app. On the web it raises a
  toast on any page while the site is open, which stays until the player checks in
  or loses the seat. A player with the site closed gets nothing, and the page should
  say so.
- **Missed check-in.** The line's page and the session's say which session it was and,
  on a paid event, that the card wasn't charged. It stays until the player enters again.

## Delivery

The web alert host is separate work and can merge first. Stack the rest and merge
it together, because the backend change breaks the current clients.

1. **Web alerts.** One toast host for the whole site, covering the alerts that exist
   today. The seat alert becomes another source for it.
2. **Backend.** Schema, the seating job, moving players, self check-in, holds, rejoin
   rules and removal of the old path. Rewrite the `onDemand`, `series` and
   `paymentsHolds` specs.
3. **Web.** Series page, payment return, organizer line view, creation settings and
   the seat alert.
4. **Native.** Join screen, payment return, check-in and the `check_in` push.
5. **Docs.** Update On-demand Event, Series and Card Hold in `CONTEXT.md`, add
   **Line**, and update the payments guide.

### Tests that matter most

- Twenty-four payments land together on an eight-player line: three full sessions, no
  released holds, no lost or duplicated places.
- The eighth player to check in does so at the deadline. They keep the seat or lose
  it, and never both, whichever write lands first.
- A player misses check-in, rejoins, and takes the empty seat in the same session.
- A hold is charged once when its session starts, and never for a no-show, someone who
  left, or anyone waiting at close.
- A capture, release or Checkout webhook arrives just before and just after its order
  moves.
- A session created a minute before the last start still gets its full check-in time
  and a replacement.
- A player drops in round one and rejoins while that session plays. A Rewind then
  makes them active again, and they aren't given a seat.
- Decklists, answers and refunds follow the player in both directions.
- A Stripe test-mode run, since the specs use a mocked gateway.

One mutation moves a whole session's players, so an on-demand event's player capacity
is capped at 64. On the dev deployment, seating 64 players with no payments took 1.3 seconds
and starting their session 0.07. Every join also
updates the line's count, the contention described in
[registration bursts](../registration-bursts.md).

### Known gaps

- A guest added by email only, and the account with that address, can each hold a place.
- Importing the same CSV of name-only guests again adds those already moved to a session.
- A line's decklist deadline isn't copied to its sessions. Their lists close when play
  starts.

## Settled

- Seats belong to players from the moment the session is created.
- The check-in window is five minutes unless the organizer changes it.
- Organizers can turn check-in off, which starts sessions as soon as they fill.
- Players can check themselves in.
- A no-show can rejoin at the back of the line.
- Checked-in players are kept when nobody is left to replace a no-show.
- A player can rejoin once they have dropped or been eliminated.
- Seats are given strictly in order, with no grouping of friends or balancing.
- A session created before the last start is treated like any other.
- Decklists are collected while in line. As now, a missing list goes to staff and
  doesn't block play.
