import { internal } from "../_generated/api";
import { ConvexError, v, type Infer } from "convex/values";
import { recordFact } from "./outbox";
import {
  computeOrderBreakdown,
  validateEntryFeeCents,
} from "@paper-pairings/shared/payment-fees";

import type { PaginationOptions, WithoutSystemFields } from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { feeConfigFromEnv } from "../stripe/config";
import type { AuditActorRole } from "./auditLog";
import { organizerPlayerName } from "./nameStamps";
import { userError } from "./errors";
import type { MoneyRowOwner } from "./paidEventOwner";
import {
  moneyRowOwnerColumns,
  parseMoneyRowEntry,
  parseMoneyRowOwner,
  ownerOrdersQuery,
  ownerPayoutsQuery,
  ownerRefundsForParticipantQuery,
  ownerRefundsQuery,
  ownerRefundsWithStripeIdQuery,
} from "./paidEventOwner";
import type { eventConventionDetails } from "./conventions";
import { intakeComplete } from "./registrationFields";
import { admissionOpen } from "./registrations";
import { hasSeats } from "./seats";
import { changeWaitlist, waitlistState } from "./waitlistState";
import { stripeAccountForOrganization } from "./stripeAccounts";

// Paid-event domain rules. Everything money-shaped hangs off order records
// rather than registration state (TODO.md §9: never overload registration
// status).
//
// Two kinds of event sell entries: tournaments (entry fees, priced by the
// document's entryFeeCents — its presence is what makes a tournament paid)
// and conventions (badge fees, priced per ticket type — ADR 0004,
// model/ticketTypes.ts). The documents deliberately share the
// lifecycle/capacity field names (see the conventions table in schema.ts),
// so most rules here are structural over either doc; where a database index
// or a price source must be chosen, the discriminated PaidEventRef picks
// it.

// The discriminated owner of a paid entry — the one seam type the payment
// engine branches on. `event` carries the full doc so structural rules
// (fees, capacity, refund window) read it directly.
export type PaidEventRef =
  | { kind: "tournament"; event: Doc<"tournaments"> }
  | { kind: "convention"; event: Doc<"conventions"> };

// Either kind of entry row an order can pay for.
export type AnyEntryRegistration =
  Doc<"tournamentRegistrations"> | Doc<"conventionRegistrations">;

export type AnyEntryRegistrationId =
  Id<"tournamentRegistrations"> | Id<"conventionRegistrations">;

// The PaidEventRef collapsed to its id-only owner shape, for the money-row
// stamps and the owner-indexed query adapters (model/paidEventOwner.ts).
export function paidEventMoneyRowOwner(ref: PaidEventRef): MoneyRowOwner {
  return ref.kind === "tournament"
    ? { kind: "tournament", tournamentId: ref.event._id }
    : { kind: "convention", conventionId: ref.event._id };
}

// The owner-pair columns stamped onto money rows: exactly one id set,
// matching the registrationId's table. Reads go back through the parsers in
// model/paidEventOwner.ts.
export function paidEventOwnerColumns(ref: PaidEventRef) {
  return moneyRowOwnerColumns(paidEventMoneyRowOwner(ref));
}

// Tournaments only — a convention's paid-ness lives on its ticket types
// (model/ticketTypes.ts isPaidTicketType).
export function isPaidEvent(event: { entryFeeCents?: number }) {
  return (event.entryFeeCents ?? 0) > 0;
}

export function requireValidEntryFee(entryFeeCents: number) {
  const message = validateEntryFeeCents(entryFeeCents);
  if (message) {
    throw userError(message);
  }
  return entryFeeCents;
}

export async function requireTournamentFee(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  entryFeeCents: number,
) {
  if (tournament.isTestEvent) {
    throw userError("Test events cannot charge an entry fee");
  }
  requireValidEntryFee(entryFeeCents);
  await requirePayoutsReadyOrganization(ctx, tournament.organizationId);
}

export function requireRefundDeadline(
  deadline: number,
  {
    startDate,
    onDemand,
  }: Partial<Pick<Doc<"tournaments">, "startDate" | "onDemand">>,
) {
  if (onDemand || startDate === undefined) {
    throw userError(
      "On-demand events charge nobody until play starts. Remove the refund deadline.",
    );
  }
  if (!Number.isFinite(new Date(deadline).getTime())) {
    throw userError("Enter a valid refund deadline");
  }
  if (deadline > startDate) {
    throw userError(
      "Refund deadline must be at or before the tournament start date",
    );
  }
}

// Charging players is only allowed once the organization can actually be
// paid out, so a paid event can never strand funds on the platform behind an
// unfinished onboarding.
export async function requirePayoutsReadyOrganization(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const account = await stripeAccountForOrganization(ctx, organizationId);
  if (!account?.payoutsReady) {
    throw userError(
      "Connect the organization's Stripe account before setting an entry fee",
    );
  }
  return account;
}

// Orders accumulate per registration (each expired/failed attempt leaves a
// terminal row behind, replaced by a fresh one); the rate limiter bounds the
// chain, this bounds the read.
export const MAX_ORDERS_PER_REGISTRATION = 64;

// The Stripe transfer_group tying an order's charge to its payout transfer.
// Derived, never stored — it is a pure function of the order id.
export function orderTransferGroup(orderId: Id<"paymentOrders">) {
  return `order:${orderId}`;
}

// The single definition of an "open" order: not yet paid and still able to
// take money. Every open/closed decision (reuse in begin, attach, webhook
// fulfillment, the close sweeps, the deletion guard) routes through these so
// a new status can never be classified inconsistently.
export const OPEN_ORDER_STATUSES = [
  "requires_payment",
  "awaiting_payment",
] as const satisfies ReadonlyArray<Doc<"paymentOrders">["status"]>;

export function isOpenOrderStatus(status: Doc<"paymentOrders">["status"]) {
  return (OPEN_ORDER_STATUSES as readonly string[]).includes(status);
}

export const retryBlock = v.optional(
  v.union(
    v.literal("full"),
    v.literal("closed"),
    v.literal("badge"),
    v.literal("review"),
  ),
);

// An open order can outlive the conditions that allowed it. These are
// display hints only. Checkout checks the current admission transactionally.
export async function paymentRetryBlock(
  ctx: QueryCtx,
  event: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
  order: Doc<"paymentOrders">,
  details: Awaited<ReturnType<typeof eventConventionDetails>> | null,
): Promise<Infer<typeof retryBlock>> {
  if (!admissionOpen(event)) return "closed";
  if (!(await hasSeats(ctx, event))) return "full";
  if (details?.badgeGate) return "badge";
  if (
    registration.entryStatus !== "pending" ||
    !intakeComplete(event, registration) ||
    (event.automaticWaitlist &&
      (!order.offerExpiresAt ||
        order.offerGeneration !==
          (await waitlistState(ctx, event)).offerGeneration))
  )
    return "review";
  return undefined;
}

export async function ordersForRegistration(
  ctx: QueryCtx,
  registrationId: AnyEntryRegistrationId,
) {
  return await ctx.db
    .query("paymentOrders")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    )
    .order("desc")
    .take(MAX_ORDERS_PER_REGISTRATION);
}

// The registration's newest order — what payment surfaces display. One
// indexed single-document read, cheap enough for per-row roster shaping.
export async function latestOrderForRegistration(
  ctx: QueryCtx,
  registrationId: AnyEntryRegistrationId,
) {
  return (
    await ctx.db
      .query("paymentOrders")
      .withIndex("by_registrationId", (q) =>
        q.eq("registrationId", registrationId),
      )
      .order("desc")
      .take(1)
  ).at(0);
}

// The one way to change an order after createEntryOrder: the patch, then
// the registration's mirrored payment status (schema.ts
// tournamentRegistrations.paymentStatus) brought back in step with the
// newest order. Routing every writer through here is what lets the roster
// filter on the mirror without ever joining the orders table. The patch is
// the whole writable row, not just status, so a writer never has to decide
// whether its change needs the sync — it always runs, and it is cheap: one
// indexed read and a write only when the mirror actually moved.
// payments.structure.convex.spec.ts pins the routing: no other module may
// write the orders table directly.
export async function patchOrder(
  ctx: MutationCtx,
  order: Doc<"paymentOrders">,
  patch: Partial<WithoutSystemFields<Doc<"paymentOrders">>>,
) {
  await ctx.db.patch("paymentOrders", order._id, patch);
  await syncRegistrationPaymentStatus(ctx, order);
  if (patch.status !== undefined || patch.hold !== undefined) {
    await syncOrganizationPaymentHold(ctx, parseMoneyRowOwner(order));
  }
  if (patch.status !== undefined) {
    if (
      order.tournamentId &&
      order.offerExpiresAt &&
      isOpenOrderStatus(order.status) &&
      !isOpenOrderStatus(patch.status)
    ) {
      const t = await ctx.db.get("tournaments", order.tournamentId);
      if (t?.automaticWaitlist) {
        await changeWaitlist(ctx, t._id, ({ openOffers }) => ({
          openOffers: Math.max(0, openOffers - 1),
        }));
        if (t.lifecycle === "upcoming")
          await ctx.scheduler.runAfter(
            0,
            internal.tournaments.registrations.advanceWaitlist,
            { tournamentId: t._id },
          );
      }
    }
  }
}

// Takes an entry's orders and refunds with it to another event of its series
// (model/lineEntries.ts). Neither event has ended, so no payment hold changes.
export async function moveOrders(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
  tournamentId: Id<"tournaments">,
) {
  for (const order of await ordersForRegistration(ctx, registrationId)) {
    await ctx.db.patch("paymentOrders", order._id, { tournamentId });
    const refunds = await ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
      .take(MAX_REFUNDS_PER_ORDER);
    for (const refund of refunds)
      await ctx.db.patch("paymentRefunds", refund._id, {
        tournamentId,
        ...(refund.outstandingSeatRefundFor && {
          outstandingSeatRefundFor: tournamentId,
        }),
      });
  }
}

// Re-derives a tournament registration's mirrored payment status from its
// newest order, so a patch to an older order (a late dispute on a refunded
// charge, say) can never overwrite the state of the one that matters. Badge
// rows (conventionRegistrations) keep no mirror — their roster still joins
// per row — so a convention order is a no-op here.
export async function syncRegistrationPaymentStatus(
  ctx: MutationCtx,
  order: Pick<
    Doc<"paymentOrders">,
    "tournamentId" | "conventionId" | "registrationId"
  >,
) {
  const entry = parseMoneyRowEntry(order);
  if (entry.kind !== "tournament") {
    return;
  }
  await syncRegistrationPaymentStatusFor(ctx, entry.registrationId);
}

// The mirror keyed on the registration. Every order write runs it (above),
// and so does a registration crossing the confirmed boundary
// (model/participation.ts setRegistrationState), because what the mirror
// says depends on the entry's status too: a confirmed seat whose newest
// order closed unpaid owes nothing for it — the seat was taken another way
// (an organizer enrolling or restoring a cancelled entry whose checkout
// lapsed) — so the roster reads the row like any entry with no order rather
// than "Unpaid", and the Payment filter agrees. A failed order says the same
// unless it bought the seat: a card that couldn't be charged as an on-demand
// event started leaves the entry owing (payments/holds.ts).
export async function syncRegistrationPaymentStatusFor(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (!registration) {
    return;
  }
  const latest = await latestOrderForRegistration(ctx, registrationId);
  const mirrored =
    registration.entryStatus === "confirmed" &&
    (latest?.status === "canceled" ||
      latest?.status === "expired" ||
      (latest?.status === "failed" && registration.seatOrderId !== latest._id))
      ? undefined
      : latest?.status;
  if (registration.paymentStatus !== mirrored) {
    await ctx.db.patch("tournamentRegistrations", registrationId, {
      paymentStatus: mirrored,
    });
  }
}

// The registration's payable order, if one is live: at most one order per
// registration is ever in a non-terminal status (begin reuses it and every
// closer runs through one mutation).
export async function openOrderForRegistration(
  ctx: QueryCtx,
  registrationId: AnyEntryRegistrationId,
) {
  const orders = await ordersForRegistration(ctx, registrationId);
  return orders.find((order) => isOpenOrderStatus(order.status)) ?? null;
}

// Refund rows are bounded by orders (the rate limiter bounds those); this
// bounds the per-order refund read.
export const MAX_REFUNDS_PER_ORDER = 64;

// The order's refunds that are returning (or have returned) its own charge's
// money: failed rows returned nothing, and stray-charge rows returned a
// different charge's money. A pending row counts — the decision to return
// the money stands even while Stripe processes it — so callers use this to
// ask "is this order's money already spoken for?".
export async function refundsReturningForOrder(
  ctx: QueryCtx,
  orderId: Id<"paymentOrders">,
) {
  const refunds = await ctx.db
    .query("paymentRefunds")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .take(MAX_REFUNDS_PER_ORDER);
  return refunds.filter(
    (refund) =>
      refund.status !== "failed" && refund.stripeChargeId === undefined,
  );
}

// Reviews and settlement must agree even when a prior purchase remains
// paid on a reused registration and the newest order has expired.
export async function refundableOrdersOnExit(
  ctx: QueryCtx,
  registration: AnyEntryRegistration,
  actorRole: AuditActorRole,
) {
  // Callers pass the registration as it stood before releasing the seat.
  // A player only confirmed the current seat purchase. Organizer removal
  // still covers all outstanding payments on the registration.
  const orders =
    actorRole === "player"
      ? [await seatOrder(ctx, registration)]
      : await ordersForRegistration(ctx, registration._id);
  const refundable: Doc<"paymentOrders">[] = [];
  for (const order of orders) {
    if (order?.status !== "paid") {
      continue;
    }
    // An order stays "paid" until its refund settles, so a second exit on
    // the same registration (a player cancel followed by an organizer bar)
    // must not queue another refund against money already coming back.
    if ((await refundsReturningForOrder(ctx, order._id)).length > 0) {
      continue;
    }
    refundable.push(order);
  }
  return refundable;
}

// The purchase that can restore a registration: an order in "paid"
// status with no refund queued or settled against its charge. restoreEntry
// routes on this — a cancelled row whose money left (or is leaving) must go
// back through payment rather than retake a seat.
export async function restorablePaidOrder(
  ctx: QueryCtx,
  registrationId: AnyEntryRegistrationId,
) {
  const orders = await ordersForRegistration(ctx, registrationId);
  for (const order of orders) {
    if (order.status !== "paid") {
      continue;
    }
    if ((await refundsReturningForOrder(ctx, order._id)).length === 0) {
      return order;
    }
  }
  return null;
}

// The last moment a player cancellation still earns the automatic refund.
// A tournament's default window is "until the event starts" — cancellation
// itself only exists during the registration lifecycle — so it has a cutoff
// only when the organizer sets one. Conventions anchor the default to their
// start date (refundDeadline ?? startDate, ADR 0004) — with "registration"
// spanning the whole live run, "refundable while cancellable" would let an
// attendee self-refund mid-convention.
function refundCutoff(owner: PaidEventRef) {
  return owner.kind === "convention"
    ? (owner.event.refundDeadline ?? owner.event.startDate)
    : owner.event.refundDeadline;
}

export function paidEntryRefundWindowOpen(owner: PaidEventRef, now: number) {
  const cutoff = refundCutoff(owner);
  return cutoff === undefined || now <= cutoff;
}

// The repeat-drop rule's memory: has this participant already taken an
// automatic full refund for their own cancellation of this event? Failed
// refunds don't count (the player never got the money); pending ones do
// (the decision stands even while Stripe processes it).
export async function hasPriorPlayerCancelFullRefund(
  ctx: QueryCtx,
  ref: PaidEventRef,
  participantId: Id<"participants">,
) {
  const refunds = await ownerRefundsForParticipantQuery(
    ctx,
    paidEventMoneyRowOwner(ref),
    participantId,
  ).take(64);
  return refunds.some(
    (refund) =>
      refund.reason === "player_cancel" &&
      refund.kind === "full" &&
      refund.status !== "failed",
  );
}

export const cancellationOutcome = v.union(
  // The card was only held, so nothing was charged and nothing is kept.
  v.literal("hold_released"),
  v.literal("full_refund"),
  v.literal("entry_only_refund"),
  v.literal("no_refund"),
);
export const expectedCancellation = v.optional(
  v.object({
    orderId: v.id("paymentOrders"),
    outcome: cancellationOutcome,
  }),
);

// Paid and free admissions reuse the same registration. A prior charge
// may still be paid, even when the current admission cost nothing.
export async function seatOrder(
  ctx: QueryCtx,
  registration: AnyEntryRegistration,
) {
  if (!registration.seatOrderId) return null;
  const order = await ctx.db.get("paymentOrders", registration.seatOrderId);
  if (!order || order.registrationId !== registration._id)
    throw new Error("Seat order and registration disagree");
  return order;
}

// A confirmed seat belongs to its recorded purchase. Otherwise the latest
// order is the player's checkout history, including a withdrawn admission.
export function playerEntryOrder(
  ctx: QueryCtx,
  registration: AnyEntryRegistration,
) {
  return registration.entryStatus === "confirmed"
    ? seatOrder(ctx, registration)
    : latestOrderForRegistration(ctx, registration._id);
}

// The query's clock is advisory. Re-evaluate against the transaction clock
// used for settlement, before changing the seat, counts or audit trail.
// Omitting a quote asserts that there is no paid order (including when
// checkout finishes while a player is withdrawing a pending application).
export async function requireCancellationQuote(
  ctx: MutationCtx,
  owner: PaidEventRef,
  registration: AnyEntryRegistration,
  expected: Infer<typeof expectedCancellation>,
) {
  const order = await seatOrder(ctx, registration);
  const outcome =
    order &&
    (await paidEntryCancelOutcome(
      ctx,
      owner,
      order,
      registration.participantId,
      Date.now(),
    ));
  // Return the authoritative terms only for the exact purchase the
  // player reviewed. A skewed clock could otherwise repeat the stale
  // quote on every retry. A changed purchase needs a fresh subscription.
  if (order && outcome && expected?.orderId === order._id) {
    if (expected.outcome !== outcome)
      throw new ConvexError({ kind: "CancellationChanged", outcome });
    return;
  }
  if (outcome || expected) {
    throw userError(
      "Payment or refund terms changed. Please review the updated cancellation before trying again.",
    );
  }
}

// What cancelling the entry right now would do to its paid order — the same
// rules settleOrdersOnEntryExit applies (payments/refunds.ts), computed
// server-side so a cancel button's warning can never drift from what
// confirming it does. Null for an order not currently holding money.
// `now` comes from the caller. A mutation passes Date.now(). The public
// queries return both sides of the deadline (paidEntryCancelOutcomes).
export async function paidEntryCancelOutcome(
  ctx: QueryCtx,
  owner: PaidEventRef,
  order: Doc<"paymentOrders">,
  participantId: Id<"participants">,
  now: number,
): Promise<Infer<typeof cancellationOutcome> | null> {
  if (order.status === "authorized") {
    return "hold_released";
  }
  if (order.status !== "paid") {
    return null;
  }
  if (!paidEntryRefundWindowOpen(owner, now)) {
    return "no_refund";
  }
  return (await hasPriorPlayerCancelFullRefund(ctx, owner, participantId))
    ? "entry_only_refund"
    : "full_refund";
}

export const cancellationOutcomes = v.object({
  before: cancellationOutcome,
  after: cancellationOutcome,
  cutoff: v.optional(v.number()),
});

// The outcome up to and including the refund cutoff, and after it. A query is
// not rerun merely because time advances, so the client picks the side from
// its own clock (@paper-pairings/shared/cancel-outcome).
export async function paidEntryCancelOutcomes(
  ctx: QueryCtx,
  owner: PaidEventRef,
  order: Doc<"paymentOrders">,
  participantId: Id<"participants">,
): Promise<Infer<typeof cancellationOutcomes> | null> {
  const at = (now: number) =>
    paidEntryCancelOutcome(ctx, owner, order, participantId, now);
  const before = await at(-Infinity);
  if (!before) return null;
  const cutoff = refundCutoff(owner);
  if (cutoff === undefined) return { before, after: before };
  return { before, after: (await at(Infinity)) ?? before, cutoff };
}

// The registration's order holding a card for its seat, if any.
export async function heldOrderForRegistration(
  ctx: QueryCtx,
  registrationId: AnyEntryRegistrationId,
) {
  const orders = await ordersForRegistration(ctx, registrationId);
  return orders.find((order) => order.status === "authorized") ?? null;
}

// Whether Stripe still holds any of the event's cards, including ones whose
// release is on the way.
export async function hasOpenCardHold(ctx: QueryCtx, owner: MoneyRowOwner) {
  return (
    owner.kind === "tournament" &&
    (await ctx.db
      .query("paymentOrders")
      .withIndex("by_tournamentId_and_hold", (q) =>
        q.eq("tournamentId", owner.tournamentId).eq("hold", "held"),
      )
      .first()) !== null
  );
}

// Moving an on-demand event would keep cards held for longer than players
// agreed to, or past what their banks allow.
export async function requireNoCardHolds(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  if (await hasOpenCardHold(ctx, { kind: "tournament", tournamentId }))
    throw userError(
      "Players' cards are on hold from this event's opening time, so it can't change. Cancel the event to release them, then make a copy with the new hours.",
    );
}

// The refund statuses that are "not settled yet": the money's whereabouts
// are undecided, so nothing that assumes a final answer (a payout, a hard
// delete) may proceed. A row whose outcome is unknown (needs_attention)
// outranks a plain pending one so the caller's message can be actionable —
// a pending row only needs time, a parked one needs a status check. Both the
// payout sweep and the delete guard read this one probe, so the two can
// never disagree on what "unsettled" means.
export async function firstUnsettledRefundStatus(
  ctx: QueryCtx,
  owner: MoneyRowOwner,
): Promise<"needs_attention" | "pending" | null> {
  for (const status of ["needs_attention", "pending"] as const) {
    if (await ownerRefundsQuery(ctx, owner, status).first()) {
      return status;
    }
  }
  return null;
}

// Closed paid events are the only ones that can outlive the lifecycle
// guard. Recompute from indexed source rows in the transition transaction,
// including the gap before a scheduled sweep creates its first row. A
// completed event pays out, while a cancellation owes even the remainder
// of a partial refund. A dispute or an unrelated stray-charge refund can
// arrive after either path has settled.
async function hasUnsettledPayments(
  ctx: QueryCtx,
  owner: MoneyRowOwner,
  lifecycle: "completed" | "cancelled",
) {
  // A configured price alone does not mean there is anything to pay out.
  const payout = await ownerPayoutsQuery(ctx, owner).unique();
  if (payout?.status !== "completed") {
    if (
      (payout?.totalEntryCents ?? 0) > 0 ||
      (await ownerOrdersQuery(ctx, owner, "paid").first())
    ) {
      return true;
    }
    if (
      lifecycle === "cancelled" &&
      (await ownerOrdersQuery(ctx, owner, "partially_refunded").first())
    ) {
      return true;
    }
  }
  for (const status of [...OPEN_ORDER_STATUSES, "disputed"] as const) {
    if (await ownerOrdersQuery(ctx, owner, status).first()) {
      return true;
    }
  }
  if (
    (await hasOpenCardHold(ctx, owner)) ||
    (await firstUnsettledRefundStatus(ctx, owner))
  ) {
    return true;
  }
  const eventId =
    owner.kind === "tournament" ? owner.tournamentId : owner.conventionId;
  return (
    (await ctx.db
      .query("paymentRefunds")
      .withIndex("by_outstandingSeatRefundFor", (q) =>
        q.eq("outstandingSeatRefundFor", eventId),
      )
      .first()) !== null
  );
}

export async function eventPaymentHold(
  ctx: QueryCtx,
  eventId: Id<"tournaments"> | Id<"conventions">,
) {
  return await ctx.db
    .query("organizationPaymentHolds")
    .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
    .unique();
}

export async function syncOrganizationPaymentHold(
  ctx: MutationCtx,
  owner: MoneyRowOwner,
) {
  const eventId =
    owner.kind === "tournament" ? owner.tournamentId : owner.conventionId;
  const event =
    owner.kind === "tournament"
      ? await ctx.db.get("tournaments", owner.tournamentId)
      : await ctx.db.get("conventions", owner.conventionId);
  if (
    !event ||
    (event.lifecycle !== "completed" && event.lifecycle !== "cancelled")
  ) {
    return;
  }
  const hold = await eventPaymentHold(ctx, eventId);
  if (!(await hasUnsettledPayments(ctx, owner, event.lifecycle))) {
    if (hold) {
      await ctx.db.delete("organizationPaymentHolds", hold._id);
    }
    return;
  }
  if (!hold) {
    const { organizationId } = event;
    await ctx.db.insert("organizationPaymentHolds", {
      organizationId,
      eventId,
    });
    // A late webhook must restore the normal owner recovery path, including
    // the active-organization check on refund checks and payout retries.
    const organization = await ctx.db.get("organizations", organizationId);
    if (organization?.status === "archived") {
      await ctx.db.patch("organizations", organizationId, {
        status: "active",
        updatedAt: Date.now(),
      });
    }
  }
}

// The most unsettled refunds one page of the organizer's payout card
// reads (each row costs a registration lookup besides itself); the card
// pages past it.
export const REFUNDS_NEEDING_ATTENTION_PAGE = 64;

// One page of the owner's refunds the payout waits on and a status check
// can move, shaped for the organizer's payout card. The card keeps two
// lists, one per status, and pages each on its own: the parked rows
// (needs_attention, outcome unknown), and the rows Stripe holds a refund
// for that is still processing (pending with a Stripe id) — a check
// un-parks a row into that state, and if the final webhook never arrives
// the check is the only way to settle it, so it must stay reachable
// however many parked rows sit beside it. A pending row the executor is
// still working on (no Stripe id) is left to the executor and its guard —
// and never read here: the processing rows come off an index range on the
// Stripe id, so a cancellation sweep's backlog of queued refunds costs
// this query nothing. Rows leave their list as they settle, so a page
// re-reads shorter rather than shifting.
export async function refundsNeedingAttentionPage(
  ctx: QueryCtx,
  owner: MoneyRowOwner,
  status: "needs_attention" | "pending",
  paginationOpts: PaginationOptions,
) {
  const rows =
    status === "needs_attention"
      ? ownerRefundsQuery(ctx, owner, status)
      : ownerRefundsWithStripeIdQuery(ctx, owner, status);
  const { page, ...cursors } = await rows.paginate(paginationOpts);
  const refunds = [];
  for (const refund of page) {
    const entry = parseMoneyRowEntry(refund);
    const registration =
      entry.kind === "tournament"
        ? await ctx.db.get("tournamentRegistrations", entry.registrationId)
        : await ctx.db.get("conventionRegistrations", entry.registrationId);
    refunds.push({
      refundId: refund._id,
      status,
      playerName: organizerPlayerName(registration) ?? null,
      amountCents: refund.amountCents,
      attemptCount: refund.attemptCount,
      lastError: refund.lastError ?? null,
      updatedAt: refund.updatedAt,
    });
  }
  return { ...cursors, page: refunds };
}

// Use the same settlement rules as archive. A live convention can be
// deleted directly, before a hold exists. Treat that as cancellation:
// retained fees must be returned and stray charges must be settled.
export async function requireEventPaymentsSettled(
  ctx: QueryCtx,
  ref: PaidEventRef,
) {
  const owner = paidEventMoneyRowOwner(ref);
  const lifecycle =
    ref.event.lifecycle === "completed" ? "completed" : "cancelled";
  if (
    !(await eventPaymentHold(ctx, ref.event._id)) &&
    !(await hasUnsettledPayments(ctx, owner, lifecycle))
  ) {
    return;
  }

  if ((await firstUnsettledRefundStatus(ctx, owner)) === "needs_attention") {
    throw userError(
      `This ${ref.kind} has a refund that needs attention. An owner or admin can check its status in payout settings or contact the platform operator before deleting.`,
    );
  }
  if (
    ref.event.lifecycle === "completed" ||
    ref.event.lifecycle === "cancelled"
  ) {
    throw userError(
      `Please let payments settle before deleting this ${ref.kind}. An owner or admin can review refunds and payouts in event settings.`,
    );
  }
  throw userError(
    `This ${ref.kind} still holds player payments — cancel it (refunding ` +
      "players) or complete it (paying out) and let payments settle before " +
      "deleting",
  );
}

// The fee freeze (tournaments): once ANY order exists — terminal ones
// included — the entry fee is locked. Repricing would desync stored
// breakdowns from the configured fee, and even an expired or canceled order
// can still turn into money (an async payment completing late), so no order
// status is safe to reprice around. Convention pricing freezes per ticket
// type instead (model/ticketTypes.ts requireTicketTypePriceEditable).
export async function requireEntryFeeEditable(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  const order = await ctx.db
    .query("paymentOrders")
    .withIndex("by_tournamentId_and_status_and_offerGeneration", (q) =>
      q.eq("tournamentId", tournament._id),
    )
    .first();
  if (order) {
    throw userError(
      "Entry fee settings are locked once a payment exists for this event",
    );
  }
  // A line's orders leave it with their players. Its fee and its waiting
  // sessions' have to match while any of them can still take a replacement.
  const feeding =
    tournament.formingFrom !== undefined ||
    (tournament.onDemand !== undefined &&
      (await ctx.db
        .query("tournaments")
        .withIndex("by_formingFrom", (q) => q.eq("formingFrom", tournament._id))
        .first()) !== null);
  if (feeding)
    throw userError(
      "Entry fee settings are locked while a session is waiting to start.",
    );
}

// The PaidEventRef extended with each kind's price source — ADR 0004's
// pricing seam. A tournament prices from its own entryFeeCents; a
// convention order charges for a chosen ticket type, so the type travels
// inside the convention arm and can never accompany a tournament.
export type EntryOrderPricing =
  | { kind: "tournament"; event: Doc<"tournaments"> }
  | {
      kind: "convention";
      event: Doc<"conventions">;
      ticketType: Doc<"conventionTicketTypes">;
    };

// Inserts a fresh payable order for the registration, snapshotting the
// breakdown from the owner's price source — a tournament's entryFeeCents,
// or the chosen ticket type's priceCents. A convention order is stamped
// with its ticket type's id (the per-type freeze and delete guard read the
// stamp). The payer must be the registration's linked account — paid entry
// is self-serve only, so a Guest registration cannot take an order.
export async function createEntryOrder(
  ctx: MutationCtx,
  args: {
    owner: EntryOrderPricing;
    registration: AnyEntryRegistration;
    purpose: Doc<"paymentOrders">["purpose"];
  },
) {
  let entryFeeCents: number;
  let ticketTypeId: Id<"conventionTicketTypes"> | undefined;
  if (args.owner.kind === "convention") {
    if (args.owner.ticketType.conventionId !== args.owner.event._id) {
      throw new Error("Order ticket type belongs to a different convention");
    }
    entryFeeCents = args.owner.ticketType.priceCents;
    ticketTypeId = args.owner.ticketType._id;
  } else {
    entryFeeCents = args.owner.event.entryFeeCents ?? 0;
    ticketTypeId = undefined;
  }
  // The money-row invariant (model/paidEventOwner.ts): registrationId always
  // names a row of the owner pair's own table and event. This insert is where
  // the invariant is established, so it is enforced here — a registration
  // from the wrong table or a different event must never take an order.
  const registrationEventId =
    "tournamentId" in args.registration
      ? args.registration.tournamentId
      : args.registration.conventionId;
  if (registrationEventId !== args.owner.event._id) {
    throw new Error("Order owner and registration disagree");
  }
  if (entryFeeCents <= 0) {
    throw userError("This event has no entry fee");
  }
  const participant = await ctx.db.get(
    "participants",
    args.registration.participantId,
  );
  if (!participant?.userId) {
    throw new Error("Guest entries cannot pay an entry fee");
  }
  const now = Date.now();
  const waitlist =
    args.owner.kind === "tournament" && args.owner.event.automaticWaitlist
      ? args.owner.event
      : null;
  const offerExpiresAt = waitlist ? now + 24 * 60 * 60 * 1000 : undefined;
  const orderId = await ctx.db.insert("paymentOrders", {
    offerExpiresAt,
    offerGeneration: waitlist
      ? (await waitlistState(ctx, waitlist)).offerGeneration
      : undefined,
    ...paidEventOwnerColumns(args.owner),
    organizationId: args.owner.event.organizationId,
    registrationId: args.registration._id,
    participantId: args.registration.participantId,
    ticketTypeId,
    userId: participant.userId,
    purpose: args.purpose,
    amountBreakdown: computeOrderBreakdown(entryFeeCents, feeConfigFromEnv()),
    status: "requires_payment",
    updatedAt: now,
  });
  if (waitlist && offerExpiresAt) {
    await changeWaitlist(ctx, waitlist._id, ({ openOffers }) => ({
      openOffers: openOffers + 1,
    }));
    await ctx.scheduler.runAt(
      offerExpiresAt,
      internal.tournaments.registrations.expireOffer,
      { orderId },
    );
  }
  await recordFact(ctx, registrationEventId, {
    kind: "payment_requested",
    registrationId: args.registration._id,
    orderId,
  });
  const order = (await ctx.db.get("paymentOrders", orderId))!;
  await syncRegistrationPaymentStatus(ctx, order);
  return order;
}

// The payable order approval requests on a paid event: reuses the
// registration's live order or inserts a post_approval one.
export async function ensurePostApprovalOrder(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    registration: Doc<"tournamentRegistrations">;
  },
) {
  const existing = await openOrderForRegistration(ctx, args.registration._id);
  if (existing) {
    return existing;
  }
  return await createEntryOrder(ctx, {
    owner: { kind: "tournament", event: args.tournament },
    registration: args.registration,
    purpose: "post_approval",
  });
}
