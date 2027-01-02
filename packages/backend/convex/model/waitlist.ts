import { onDemandRegistration } from "@paper-pairings/shared/event-start";
import { mayActAlone } from "./access";
import { intakeComplete } from "./registrationFields";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { eventConventionDetails } from "./conventions";
import { userError } from "./errors";
import { recordFact } from "./outbox";
import { parseMoneyRowEntry } from "./paidEventOwner";
import { setRegistrationState } from "./participation";
import {
  createEntryOrder,
  isPaidEvent,
  isOpenOrderStatus,
  patchOrder,
} from "./payments";
import {
  adjustConfirmedRegistrationCount,
  registrationOpen,
  takingEntries,
} from "./registrations";
import { hasSeats } from "./seats";
import { changeWaitlist, waitlistState } from "./waitlistState";

type Tournament = Doc<"tournaments">;
type Registration = Doc<"tournamentRegistrations">;

export function requireRevision(
  registration: { admissionRevision?: string } | null,
  expected?: string,
) {
  if (registration?.admissionRevision !== expected)
    throw userError(
      "Registration changed. Review your current entry and try again.",
    );
}

export async function configureAdmission(
  ctx: MutationCtx,
  t: Tournament,
  args: { inviteOnly?: boolean; automaticWaitlist?: boolean },
) {
  const changed =
    (args.inviteOnly !== undefined && args.inviteOnly !== !!t.inviteOnly) ||
    (args.automaticWaitlist !== undefined &&
      args.automaticWaitlist !== !!t.automaticWaitlist);
  if (!changed) return {};
  const existing = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
      q.eq("tournamentId", t._id),
    )
    .first();
  if (existing)
    throw userError(
      "Set invitation and automatic waitlist rules before the first registration.",
    );
  return {
    inviteOnly: args.inviteOnly ?? t.inviteOnly,
    automaticWaitlist: args.automaticWaitlist ?? t.automaticWaitlist,
  };
}

// An open order can outlive its deadline or registration period until
// scheduled cleanup runs. Re-check before charging that offer.
export async function currentOffer(
  ctx: QueryCtx,
  t: Tournament,
  order: Doc<"paymentOrders"> | null,
  now: number,
) {
  return (
    order?.offerExpiresAt !== undefined &&
    order.offerExpiresAt > now &&
    order.offerGeneration === (await waitlistState(ctx, t)).offerGeneration
  );
}

// Offers pace admission, never increment the seat count. Only the payment
// webhook can convert a payable offer into a confirmed registration. A caller
// that has the exact count passes it.
export async function roomForOffer(
  ctx: QueryCtx,
  t: Tournament,
  taken?: number,
) {
  const { openOffers } = await waitlistState(ctx, t);
  if (taken !== undefined) return taken + openOffers < t.playerCapacity;
  return await hasSeats(ctx, t, openOffers + 1);
}
export async function nextWaiting(ctx: QueryCtx, t: Tournament) {
  const { closedThrough } = await waitlistState(ctx, t);
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_waitlistTicket", (q) =>
      q.eq("tournamentId", t._id).gt("waitlistTicket", closedThrough),
    )
    .first();
}
// Whether the next free seat belongs to a waiting player. The queue keeps its
// order but stops moving while registration is closed, so it doesn't hold seats
// back from staff then.
export async function queueMoving(ctx: QueryCtx, t: Tournament) {
  return (
    !!t.automaticWaitlist &&
    registrationOpen(t) &&
    (await nextWaiting(ctx, t)) !== null
  );
}
// As queueMoving, or the seats left are already offered for payment.
export async function queueBusy(ctx: QueryCtx, t: Tournament, taken?: number) {
  return (
    !!t.automaticWaitlist &&
    (!(await roomForOffer(ctx, t, taken)) || (await queueMoving(ctx, t)))
  );
}
// Whether a reviewed application can wait in line: the event is full, or others
// already wait, even in a paused queue.
export async function canQueue(ctx: QueryCtx, t: Tournament) {
  return (
    !!t.automaticWaitlist &&
    (!(await roomForOffer(ctx, t)) || (await nextWaiting(ctx, t)) !== null)
  );
}
export async function takeTicket(ctx: MutationCtx, t: Tournament) {
  const { lastTicket } = await changeWaitlist(ctx, t._id, (state) => ({
    lastTicket: state.lastTicket + 1,
  }));
  return lastTicket;
}
export async function requestPromotion(ctx: MutationCtx, t: Tournament) {
  if (t.automaticWaitlist && t.lifecycle === "upcoming")
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.registrations.advanceWaitlist,
      { tournamentId: t._id },
    );
}

export async function closeWaiting(ctx: MutationCtx, t: Tournament) {
  if (!t.automaticWaitlist) return;
  await changeWaitlist(ctx, t._id, ({ lastTicket, offerGeneration }) => ({
    closedThrough: lastTicket,
    offerGeneration: offerGeneration + 1,
  }));
  await requestPromotion(ctx, t);
}

async function expireWaiting(ctx: MutationCtx, row: Registration) {
  await setRegistrationState(ctx, row._id, {
    entryStatus: "cancelled",
    cancellationFact: "removed",
  });
  await logAuditEvent(ctx, {
    tournamentId: row.tournamentId,
    actorRole: "system",
    event: { type: "registration_cancelled", player: auditPlayerRef(row) },
  });
}

// One small transaction per ticket. Never pass a candidate to the next job:
// an intervening cancellation, payment, rewind or settings edit may change it.
export async function advanceWaitlist(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const t = await ctx.db.get("tournaments", tournamentId);
  if (!t?.automaticWaitlist || t.pendingCleanup) return;
  const row = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_waitlistTicket", (q) =>
      q.eq("tournamentId", t._id).gt("waitlistTicket", 0),
    )
    .first();
  if (!row) return;
  if (row.waitlistTicket! <= (await waitlistState(ctx, t)).closedThrough) {
    await expireWaiting(ctx, row);
  } else {
    if (
      // Paused until registration opens again.
      !takingEntries(t) ||
      // An on-demand event's seats are taken within its hours.
      onDemandRegistration(t, Date.now()) !== "open" ||
      !(await roomForOffer(ctx, t)) ||
      !(await mayActAlone(ctx, t))
    )
      return;
    const participant = await ctx.db.get("participants", row.participantId);
    const user =
      participant?.userId && (await ctx.db.get("users", participant.userId));
    if (
      !user ||
      !intakeComplete(t, row) ||
      (await eventConventionDetails(ctx, t, user, "admission")).badgeGate !==
        null
    ) {
      await expireWaiting(ctx, row);
    } else {
      const player = auditPlayerRef(row);
      await recordFact(ctx, t._id, {
        kind: "approved",
        registrationId: row._id,
      });
      await logAuditEvent(ctx, {
        tournamentId,
        actorRole: "system",
        event: {
          type: "registration_approved",
          player,
          previousEntryStatus: "waitlisted",
        },
      });
      if (isPaidEvent(t) && !row.entryFeeExempt) {
        await setRegistrationState(ctx, row._id, {
          entryStatus: "pending",
          awaitingReview: false,
        });
        await offerPayment(ctx, t, row);
      } else {
        await setRegistrationState(ctx, row._id, {
          entryStatus: "confirmed",
          participationStatus: "active",
          tournamentStartDate: t.startDate,
        });
        await adjustConfirmedRegistrationCount(ctx, t, 1);
      }
    }
  }
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.registrations.advanceWaitlist,
    { tournamentId },
  );
}

export async function offerPayment(
  ctx: MutationCtx,
  t: Tournament,
  row: Registration,
) {
  const order = await createEntryOrder(ctx, {
    owner: { kind: "tournament", event: t },
    registration: row,
    purpose: t.registrationRequiresApproval ? "post_approval" : "registration",
  });
  await logAuditEvent(ctx, {
    tournamentId: t._id,
    actorRole: "system",
    event: {
      type: "payment_requested",
      player: auditPlayerRef(row),
      totalCents: order.amountBreakdown.totalCents,
    },
  });
}

export async function expireOffer(ctx: MutationCtx, id: Id<"paymentOrders">) {
  const order = await ctx.db.get("paymentOrders", id);
  if (
    !order?.tournamentId ||
    !order.offerExpiresAt ||
    order.offerExpiresAt > Date.now() ||
    !isOpenOrderStatus(order.status)
  )
    return;
  const entry = parseMoneyRowEntry(order);
  const row =
    entry.kind === "tournament"
      ? await ctx.db.get("tournamentRegistrations", entry.registrationId)
      : null;
  await patchOrder(ctx, order, { status: "expired", updatedAt: Date.now() });
  if (order.stripeCheckoutSessionId)
    await ctx.scheduler.runAfter(
      0,
      internal.payments.checkout.expireAbandonedSession,
      { sessionId: order.stripeCheckoutSessionId },
    );
  if (row && row.entryStatus === "pending" && !row.awaitingReview) {
    await setRegistrationState(ctx, row._id, {
      entryStatus: "cancelled",
      cancellationFact: "checkout_closed",
    });
    await logAuditEvent(ctx, {
      tournamentId: row.tournamentId,
      actorRole: "system",
      event: { type: "registration_cancelled", player: auditPlayerRef(row) },
    });
  }
}
