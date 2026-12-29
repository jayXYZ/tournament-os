# Advanced convention passes

Proposal for the pass follow-ups in
[§4](../../TODO.md#4-event-hierarchy-and-conventions) that [ADR
0004](../adr/0004-composable-convention-ticket-types.md) deferred: several
passes per participant, pass upgrades, and refund deadlines per ticket type.
Nothing here is adopted policy or scheduled work.

**Recommendation: build none of them yet.** Ticket types already cover most
price lists, and the repository records no organizer request. If one arrives,
assess the three separately. A per-type deadline is the smallest change.
Multiple passes is the largest and changes what a Badge is.

## What works today

Checked against `main` at `24227329`.

- **One badge.** A participant has one row per convention, with one ticket
  type. A confirmed badge blocks a second registration or checkout. A pending
  checkout can switch to another paid type, which closes the old order. See the
  [badge rules](../../packages/backend/convex/model/conventions.ts) and [badge
  checkout](../../packages/backend/convex/payments/checkout.ts).
- **Two capacity limits.** A confirmed badge takes one place in the convention
  and one in its type. Checkout holds neither. The [payment
  webhook](../../packages/backend/convex/payments/webhooks.ts) rechecks both,
  then seats the buyer or refunds the charge.
- **One admission range per type.** Each type has at most one start and one
  end. The sale window limits when a purchase can begin. Sales end by default
  at the admission end, or the convention end if there is none, and can't be
  set to run later. A payment started in time can still seat the buyer after
  sales close.
- **Child events check at entry.** If the convention requires badges, a player
  registering needs a pass that covers the child's start. Organizer approval
  skips that check. A pass can also include a child event without its fee,
  whether the player registers or staff approve them. An included event is free
  even if it starts outside the pass's admission window, when the convention
  doesn't require badges or when staff approve the entry. Cancelling the badge
  keeps entries already made.
- **One refund deadline.** It is `refundDeadline ?? startDate`, inclusive, and
  can't be later than the convention start. Organizers can change it during the
  convention, and the change applies to badges already sold. A player's first
  refundable cancellation returns the full charge. Later ones at the same
  convention return the badge price without fees. See the [refund
  rules](../../packages/backend/convex/model/payments.ts).
- **One purchase per seat.** `seatOrderId` names the order that seated the
  badge. A player's cancellation can refund only that order. Organizer removal
  refunds every paid order still on the badge.

[Ticket
type](../../packages/backend/convex/conventionTicketTypes.convex.spec.ts),
[badge](../../packages/backend/convex/conventionBadges.convex.spec.ts) and
[payment](../../packages/backend/convex/conventionPayments.convex.spec.ts)
tests cover most of these rules. They have no case for an included event
outside the admission window, a payment that settles after sales close, or an
organizer removal that refunds several paid orders. The late payment, and the
free entry through staff approval, were checked in source only. A temporary
test, not committed, confirmed the rest and the workarounds below.

Two existing mismatches need an owner's decision, whatever happens here:

- ADR 0004 says organizers can add ticket types during the live convention.
  [`createTicketType`](../../packages/backend/convex/conventions/ticketTypes.ts)
  refuses after the start, and a test expects that. Until this is settled,
  assume any new pass must exist before the convention starts.
- A player whose pass misses an event's day is told to "upgrade your badge
  first". There is no upgrade action.

## When each option is needed

| Request                                           | Use today                                                            | What would justify building                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Saturday and Sunday                               | Sell a two-day type                                                  | Nothing yet                                                                                                             |
| Friday and Sunday, without Saturday               | No exact fit. One range would include Saturday                       | An organizer who sells separate days and must exclude the gap: **multiple passes**                                      |
| Saturday holder decides to stay for Sunday        | On Saturday, cancel for no refund, then buy Sunday                   | Door staff expect this often: **upgrade** to a dearer two-day type, or **multiple passes** if Sunday must be sold alone |
| Day pass to VIP before the refund deadline        | Cancel for a refund, then buy VIP                                    | Losing the day pass when VIP sells out is unacceptable: **upgrade**                                                     |
| Day pass to VIP after the deadline                | Organizer removes the badge with a full refund, then player buys VIP | Staff can't handle the volume, or can't risk the gap between the steps: **upgrade**                                     |
| VIP refunds close early because gifts are ordered | Set the earlier deadline for the whole convention                    | Other types must stay refundable for longer: **per-type deadline**                                                      |
| Sunday pass refundable on Saturday                | Organizer removes the badge with a full refund                       | The organizer wants self-service refunds during the convention: **per-type deadline**                                   |
| A parent buys for two children                    | Not supported                                                        | A different feature. These options cover one participant's passes, not group purchase                                   |

The cancel-and-rebuy workarounds have costs. The old badge goes before the new
purchase starts, so the player can lose both. A full refund costs the organizer
the old processing fee, $1.57 on a $40 pass. If the player cancelled it, it
also uses their one full refund. Cancelling a $90 VIP pass later, but still by
the deadline, returns $90.00 instead of $97.64.

In the Saturday-to-Sunday case the Saturday order stays paid, but the row now
says Sunday and Saturday's count drops. If staff later remove that badge, both
days are refunded.

## Option A: per-type refund deadline

Add an optional deadline to the ticket type. The effective deadline would be
the type's own, then the convention's, then the convention start. Read the type
from the badge being cancelled.

There are two different requests here:

1. **No later than the convention start.** Keep the current limit. A type's
   deadline could still be earlier or later than the convention's own. This
   fits ADR 0004's rule against self-service refunds during the convention.
2. **During the convention, for a pass that starts later.** Limit it to the
   pass's admission start. This reverses that rule and needs an ADR change.
   Today a player can enter child events, refund the pass before the convention
   starts and keep the entries. This would let a Sunday holder do the same on
   Saturday.

Start with the first. Build the second only if an organizer accepts extending
that risk into the live convention.

- **Capacity and sales.** No new rules. A cancellation releases both places as
  it does now. A sale can continue after the deadline, so the page must say
  that a purchase made then is non-refundable.
- **Existing buyers.** Once a type has an order, refuse any edit to the type
  that makes its effective deadline earlier, including adding or clearing its
  own deadline. Allow a later one. Types without their own deadline would still
  follow changes to the convention's.
- **Concurrency.** Keep the current cancellation check. It compares the order
  and quoted outcome using server time, and refuses if either changed.
- **Repeat cancellations.** Keep counting them across the convention, not per
  type.

Example, using the convention start of Friday 10:00. VIP refunds close two
weeks earlier and Weekend has no deadline of its own. One week before the
start, cancelling VIP returns nothing and cancelling Weekend returns the full
charge.

**Accept when tests show:**

- The page, checkout choices, cancellation quote and settlement use the same
  deadline for each type, including at the exact millisecond and 1 ms later.
- A type without a deadline behaves as it does today.
- Moving the convention start before a type's deadline is refused and names the
  type.
- An edit to a sold type that makes its effective deadline earlier is refused.
- Moving a deadline that has passed into the future changes the quote from no
  refund to a refund. The old confirmation is refused and the badge stays.
- Organizer removal and convention cancellation still refund in full after the
  deadline.

## Option B: pass upgrade

Let a confirmed holder move to another type without giving up the current pass
first. Limit this to a higher-priced type at the same convention. Moving to a
cheaper or free type is out of scope.

There are three ways to handle the money. The amounts use the default fees, a
$40 day pass and a $90 VIP pass.

| Approach                             | Player pays                                               | Organizer receives                        | Consequence                                                        |
| ------------------------------------ | --------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| Staff change the type                | $43.57 already paid                                       | $40.00                                    | No new charge. Any difference is waived or settled outside the app |
| Charge the $50 difference            | $43.57 + $54.38 = $97.95                                  | $90.00                                    | One pass has two orders                                            |
| Charge $90, then refund the $40 pass | $97.64 after a $43.57 refund. $141.21 is charged at first | $88.43, after absorbing the old $1.57 fee | One order still pays for one pass                                  |

If staff only need occasional goodwill changes, build the first. For paid
self-service, the third is the better starting point. It keeps one price and
one refund path per pass. Charging the difference would need cancellation to
settle two orders as one decision. Today a player's cancellation would refund
only the order in `seatOrderId` and leave the other paid. Passing both to the
current refund loop would return the first in full and then treat the second as
a repeat cancellation.

For the charge-and-refund approach:

- **Capacity.** The upgrade needs a place in the new type but not another place
  in the convention. It must work when the convention is full. The old type
  keeps its place until payment succeeds.
- **Windows.** The new type must be on sale when checkout begins. The old
  type's sale window doesn't matter. The new admission window applies once the
  upgrade completes.
- **Child events.** Existing entries stay. An event fee already paid is not
  refunded when the new pass includes that event, so say this before payment.
- **Settlement.** One webhook transaction rechecks the new type, changes both
  type counts, updates the ticket type and `seatOrderId`, and queues the old
  order's refund. Today the webhook seats only pending badges, so it would
  refund an upgrade payment.
- **Free passes.** A holder upgrading from a free pass has no seat order, so
  there is nothing to refund. An older paid order may remain on the same badge.
  Leave it alone.
- **Refund meaning.** Give the old order's refund its own reason. Using
  `player_cancel` would make a later cancellation count as a repeat. The old
  order gets a full refund even after its deadline, because it is an exchange.
- **Failed refunds.** The payout currently pays out an order whose refund
  definitely failed. An exchange must block the payout until the old charge is
  returned. The tracking for refunds owed to unseated buyers
  (`outstandingSeatRefundFor`) is a model for this.
- **Roster.** It shows the newest order's status. During an upgrade it should
  keep showing the payment for the current pass.

**Accept a staff change when tests show:**

- Both type counts change once, a full type is refused, and the attendee count
  stays the same.
- It creates no order or refund. A later removal refunds the original charge.

**Accept charge-and-refund when tests show:**

- Abandoned, expired and failed payments leave the original pass, counts,
  roster payment status and child access unchanged.
- With one VIP place and two upgrade payments, in either order, one succeeds.
  The other player keeps the day pass and gets the new charge back.
- An upgrade succeeds at a full convention without changing its attendee count.
- Cancelling or being removed during checkout ends the badge. A late payment is
  refunded and does not restore it.
- If an upgrade completes after a cancellation quote, the old confirmation is
  refused.
- After an upgrade, the player's first refundable cancellation still returns
  the full VIP charge.
- Repeated webhooks change the counts once and queue one refund, or none for an
  upgrade from a free pass.
- A failed refund of the old charge blocks payout and appears in [payment
  exceptions](../payments.md#payment-exceptions). Convention cancellation
  returns each charge once.
- A dispute on the old charge before settlement never produces a second return
  of that money.

## Option C: multiple passes per participant

Let one attendee hold several confirmed passes. Only build this if separate
days or add-ons must be sold and refunded independently. A two-day type is
simpler for everyone else.

Use one `conventionRegistrations` row per pass, unique by convention,
participant and ticket type. Each row keeps its own order, refund and status,
so the payment code can keep treating one row as one purchase. The alternative
is a parent badge with child passes. It describes the attendee better, but
orders and refunds would need to point at a new kind of record. Settle this in
an ADR before changing the schema. Today a cancelled row is reused for whatever
type is bought next. Here it could be reused only for its own type.

- **Capacity.** Convention capacity counts people. The first confirmed pass
  takes a place and the last cancellation releases it. Type capacity counts
  passes. Someone already attending can add a pass at a full convention.
- **Windows.** Each pass keeps its own sale and admission windows. A gap
  between them stays a gap.
- **Child events.** Any confirmed pass can cover the start. Require one pass to
  both cover the event and include its fee when badges are required. Otherwise
  a Friday pass that includes a Sunday event would become free Sunday entry
  through an unrelated Sunday pass.
- **Refunds.** The player cancels one named pass. Organizer removal must say
  whether it removes one pass or the attendee. The current repeat rule would
  return fees on only the first of two cancelled passes. Decide whether
  cancelling both together counts once.
- **Concurrency.** Two first purchases by one person must add one attendee.
  Checking all of that person's rows in the webhook transaction makes Convex
  retry one of two conflicting writes.
- **Other readers.** The current lookup throws if it finds two rows. Child
  registration, checkout, approval and waitlist promotion depend on it. So do
  the child and convention pages, private convention access, invitation
  previews, notification settings and payment return. The roster doesn't, and
  would list the attendee once per pass.

Example: a convention has one place left. Ana buys Friday and takes it. Ana can
still buy Sunday, while Ben can't buy either. If Ana cancels Friday, the place
stays taken. Cancelling Sunday releases it.

**Accept when tests show:**

- The example above holds. Ana's Friday and Sunday payments add one attendee in
  either order.
- If Ana and Ben both pay for the last place, the first payment to settle gets
  it and the other is refunded.
- A second purchase of the same type is refused while the first is active.
- Friday and Sunday passes admit their holder to gated events on those days and
  refuse Saturday.
- Cancelling one pass refunds only its order and leaves the other pass, its
  child access and private convention access intact.
- For a player eligible to register, child approval and waitlist promotion give
  the same fee result as self-registration.
- The roster groups passes by attendee, and attendee totals count people.
- Payout creates one row per paid pass order. Each positive net amount is sent
  once, and a row reduced to zero by absorbed fees is skipped.

## Decisions and evidence needed

Get these from a named convention organizer before choosing an option:

1. The real price list, showing which pass existing ticket types can't express.
2. Counts from a recent event: day-pass holders who added a day, upgrades,
   exchanges and refund requests, before and during the event. The app has no
   count of refused attempts because a refused change isn't recorded.
3. How door staff check admission. The app has no badge check-in. Admission
   dates control entry to child events that require a badge, and the admission
   end limits sales. Changing the convention dates is refused if a pass would
   fall outside them.
4. For A, the deadline for each type, whether it is known before sales open,
   and whether refunds may continue after the convention starts.
5. For B, whether the organizer accepts the lost processing fee and players
   accept a temporary double charge.
6. For A and B together, whether an exchange may restore a refund. A holder
   past the day-pass deadline could upgrade to a VIP pass with a later one,
   then cancel it for a full refund.
7. For C, whether capacity means people or passes, whether passes can overlap,
   and how repeat cancellations should count.

Rehearse the workaround with that price list first. If staff can run it, stop.

## Dependencies and order

- Real badge sales stay closed until the [payment release
  checks](../../TODO.md#parallel-release-work) pass. None of these options
  opens them.
- A, B and C don't depend on each other. If more than one is justified, build A
  first and C last. With A and B, the pass follows the new type's deadline
  after an upgrade or a staff change. With B and C, the player must choose
  which pass to upgrade and can't upgrade to a type they already hold. A
  cancelled row for the new type may already exist, so the ADR must say which
  row survives.
- Accepted changes to refund timing, exchanges or the one-badge rule need an
  ADR and updates to [CONTEXT.md](../../CONTEXT.md) and
  [payments](../payments.md).
- `convex-test` runs transactions one at a time. Test both payment orders
  there, then repeat the last-place cases with two clients on an isolated
  deployment.
- The database can be reset, so no migration is planned.

## Not included

- Badge approval, waitlists, guest badges and convention invite links. These
  are separate open items in §4. This proposal assumes none of them exist.
- Buying for someone else, transferring or reselling a pass, and group orders.
- Downgrades, partial-day refunds, discount codes and general pricing rules.
- Badge check-in, scanning or proof that a pass was used.
- Revoking child event entries, or refunding their fees, when a pass changes.
- Any application, schema, policy or release-status change in this proposal.
