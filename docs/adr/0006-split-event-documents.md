# What changes often is stored beside the event, not on it

Convex reruns a query when any document it read changes, and reruns a mutation
that raced another one for the same document. Nearly every query of an event
reads its `tournaments` or `conventions` document. That document also held the
confirmed count, the round clock, the waitlist's position and up to 20,000
characters of details. So each registration and each press of Pause reran every
open page of the event, lists loaded the details of every event they showed, and
of several players registering at once only one could commit.

The event document now holds settings and lifecycle. The rest has its own table:

- `seatCounts` has the seats taken in an event or by a ticket type
  (`model/seats.ts`).
- `tournamentClocks` has the round timer, the reminder clock and the revision
  that guards a reviewed step (`model/clock.ts`). Alerts read it only for a
  player who has been sent a reminder.
- `waitlists` has the ticket numbers and open offers of an automatic waitlist
  (`model/waitlistState.ts`).
- `eventDetails` has the Markdown, read where it is shown, edited or copied
  (`model/eventDetails.ts`).

## Counting seats

An ordinary sharded counter spreads its writes but has to be added up to answer
"is it full?", and that read would conflict with every write. Here each row has
a fixed share of the capacity and never counts past it. The shares add up to the
capacity, so a registration that finds room in one row can take it without
reading the others, and no combination of them can oversell.

- An event has one row for every 16 seats, up to 16 rows. Lists read all of
  them to show the count, so small events keep few.
- An on-demand event's line holds more players than one session takes, so its
  shares add up to that fixed limit and not to its capacity, which is the size of
  a session.
- A change of capacity changes the shares. It must go through `resizeSeats`.
- The last seats still conflict, because a nearly full event has room in few
  rows, and proving that none is left reads all of them.
- Late entry, closing registration and the organizer's own pages need the exact
  count and read every row.
- Joining an automatic waitlist still takes the next number from one document.
  Order is the point of it.

## Player codes

A player's profile number came from one counter, which every new account
overwrote. It is now a random nine-digit number, checked against the index like
an event's Public Code. Nobody can count through profiles any more either.
