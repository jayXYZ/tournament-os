# Convention ticketing is composed from ticket-type rows, not a single fee

A convention no longer carries one `entryFeeCents`; it sells zero or more
rows of a new `conventionTicketTypes` table, and every badge records which
type it is (`conventionRegistrations.ticketTypeId`). A ticket type composes
four orthogonal fields — price (`priceCents`, 0 = free), an optional
per-type capacity (`capacity`/`confirmedCount`, inside the convention's
global `playerCapacity`), an optional admission window
(`admissionStartDate`/`admissionEndDate`, absent = the whole convention;
a day pass is a one-day window), and comped child events
(`includedTournamentIds`) — so "one ticket price" is one type, "day passes
plus a weekend pass" is three types differing only in admission window, and
"VIP" is a type with a higher price and included events. Deliberately no
entitlement rules engine: composition is fields on a row, and new pass
shapes should be new fields, not a DSL. `createConvention` seeds one free
"General admission" type so the free-convention flow works out of the box.
This is pre-production; `entryFeeCents` is dropped and the database reset
rather than migrated.

The convention lifecycle loses its "in_progress" phase — it was borrowed
tournament shape with no job of its own here. Conventions get their own
validator (`setup | registration | completed | cancelled`, no longer
aliasing the tournament one), where "registration" now means the whole live
run: publish opens it, the organizer's explicit complete (still the payout
trigger) or cancel ends it, and `startConvention` and its close-orders
sweep are deleted (`completeConvention` already closes open orders before
paying out). The `"registration"` literal is deliberately kept so the
payment engine's structural reads (`isEntrySeatable`, the capacity guards)
are untouched. Two knock-ons are accepted: the player-cancel refund default
anchors to the start date rather than the lifecycle
(`refundDeadline ?? startDate` — with registration spanning the live con,
"refundable while cancellable" would let an attendee self-refund
mid-convention), and "pre-start editable" setup fields (dates, capacity,
badge gate) stay editable for the whole run.

Selling is governed by a sale window, not lifecycle or an archived flag:
each type has an optional `saleStartDate`/`saleEndDate`, and a type is
purchasable only while the convention's lifecycle is "registration" AND now
is inside the window — which, with the lifecycle change above, is what
makes door sales possible (mid-con purchases were the deliberate gap ADR
0003 noted). The effective sale end defaults to the admission end
(`saleEndDate ?? admissionEndDate ?? convention.endDate`), and an explicit
`saleEndDate` may never exceed that bound — you must not be able to buy a
day pass for a day already over. Stopping a sale is setting `saleEndDate`
into the past; hard-deleting a type is allowed only while no order
references it. Ticket types have no visibility of their own — they are
public exactly when their convention is (`isConventionPubliclyViewable`),
so a private or unpublished convention exposes no types, prices, or
availability through any public read. (Since amended: a published private
convention shows them to a visitor carrying its live
[invite link](../convention-invites.md), who may also buy a first badge.)

Money changes stay at the seam, because the order's snapshotted
`amountBreakdown` already insulates refunds, payouts, and sweeps from
pricing: `createEntryOrder` takes the resolved price from its caller
(tournaments still pass `event.entryFeeCents`; badge checkout passes the
chosen type's `priceCents`) and stamps `ticketTypeId` onto the order —
set exactly when `conventionId` is set. The fee freeze moves per type: a
type's price locks once any order references it (same rationale as the
event-level freeze — no order status is safe to reprice around), while new
types can be added during setup or registration, including the live convention.
Completion or cancellation locks editing. The webhook's
seat decision and the badge exit adjust the type's `confirmedCount`
alongside the convention counter, and the existing `seat_unavailable`
refund covers a type selling out mid-checkout. One badge per participant
remains the invariant — a Saturday+Sunday attendee buys the weekend pass —
and a checkout begun for a different type than the open order's closes that
order and expires its session through the existing supersede machinery
rather than repricing a live snapshot.

Entitlements ride the existing badge gate. A confirmed badge whose type
includes a child tournament registers for it free (no order, audited as a
comped entry), and cancelling the badge never revokes registrations already
made — the same admission-gate-not-standing-entitlement rule as ADR 0003.
When `badgeRequiredForChildEvents` is set, the gate additionally requires
the badge's admission window to cover the child event's start date.
Deferred, deliberately: owning multiple passes at once, upgrades (day →
VIP; the workaround is cancel-refund and rebuy), and per-type refund
deadlines (`refundDeadline` stays on the convention).

Decided 2026-08-29.

Child events are no longer included in a type. See the
[amendment](#amendment-no-included-events).

**Amended 2026-12-29.** A convention can require approval for badges
(`registrationRequiresApproval`, off by default). The sale window then
governs requesting, approving and opening Checkout, so an approval cannot
sell a pass whose sale has ended. Neither a request nor an unpaid approval
reserves capacity; the webhook's seat decision is unchanged. One badge per
participant still holds, and an approval covers only the ticket type that was
requested. Badges have a manual waitlist, without the tournaments' automatic
promotion and timed offers. See the
[badge approval guide](../convention-badge-approval.md).

## Amendment: Guest badges

Decided 2026-12-29.

An organizer can add a named Guest to a convention on one ticket type, with
the name-only "Add guest" semantics of
[ADR 0002](0002-participant-identity-and-guest-claim.md): each submission
creates a Guest with one confirmed badge, and nothing is matched by name.
Email enrollment is not offered, because the Claim moves tournament
registrations only and an email-keyed badge would need its own claim rule.

- **The ticket's rules hold.** The sale window and both capacities apply to
  the organizer as they do to a buyer. To admit someone on a closed ticket,
  the organizer reopens its sale. The convention's visibility does not
  apply.
- **The fee is recorded, not billed.** A paid type creates no order, since a
  Guest has no account to pay from. The caller sends the price it showed and
  a mismatch is refused. The badge and its audit event keep that price as
  `organizerSettledFeeCents`. The app does not track collection.
- **The price freeze is unchanged.** It protects order breakdowns. A Guest
  badge has none, and its recorded fee does not follow later price edits.
- **Approval does not apply.** Adding a Guest is already the organizer's
  decision, so the badge is confirmed even where badges need approval. A
  Guest has no account to pay an approved order or to request again, so a
  Guest badge can be removed but not rejected.

## Amendment: no included events

Decided 2026-12-30.

A ticket type no longer comps child events. `includedTournamentIds` is gone,
and a badge only ever decides admission. "VIP" is now a type with its own
price, capacity and dates.

Free entry through a pass touched every way into a paid event: registration,
Checkout, approval, reinstatement and waitlist promotion, plus a pass edited
while an entry already owed payment. Few organizers would use it. Each new kind
of event would have had to define it again, starting with events that repeat.

Staff can still admit someone to a paid event free. They enroll the player
from the event's **Registrations**, and any fee is settled outside the app.
