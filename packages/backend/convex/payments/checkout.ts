import { currentOffer } from "../model/waitlist";
import { acceptPersonal, requirePersonal } from "../model/personalInvitations";
import { registrationAnswers } from "../registrationValues";
import { fileAnswers, requireIntake } from "../model/registrationFields";
import { v, type Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action,
  env,
  internalAction,
  internalMutation,
  type ActionCtx,
  type MutationCtx,
} from "../_generated/server";
import {
  badgeBlocksRegistration,
  badgeForUser,
  requireBadgeCapacityAvailable,
  requireBadgeSelfEntry,
  requireConvention,
  requireChildEventBadge,
  setBadgeEntryStatus,
  upsertBadgeRow,
} from "../model/conventions";
import { userError } from "../model/errors";
import { onDemandHours } from "@paper-pairings/shared/event-start";
import { requireOnDemandOpen } from "../model/onDemand";
import { ownerOrdersQuery } from "../model/paidEventOwner";
import { inviteCodeGrantsAccess } from "../model/invites";
import { enteredThroughLine, requireOnePlace } from "../model/lineEntries";
import {
  ensureParticipantForUser,
  participantForUser,
} from "../model/participants";
import { setRegistrationState } from "../model/participation";
import {
  createEntryOrder,
  isOpenOrderStatus,
  isPaidEvent,
  latestOrderForRegistration,
  openOrderForRegistration,
  orderTransferGroup,
  patchOrder,
} from "../model/payments";
import {
  isPaidTicketType,
  requireTicketTypeCapacityAvailable,
  requireTicketTypeForConvention,
  requireTicketTypeOnSale,
} from "../model/ticketTypes";
import { tiebreakRandom } from "../model/random";
import {
  cancelledFiling,
  registrationNameStamp,
  requireCapacityAvailable,
  admissionOpen,
  takingEntries,
} from "../model/registrations";
import {
  admissionContext,
  heldOrClaimedEntry,
  requireReviewedAdmission,
} from "../model/roster";
import { ensureCurrentUser } from "../model/users";
import { requireRevision } from "../model/waitlist";
import { enforceRateLimit } from "../rateLimits";
import { getStripeGateway, type StripeGateway } from "../stripe/client";
import {
  isStripeConfigured,
  requireStripeSecretKey,
  requireWebAppOrigin,
} from "../stripe/config";
import { closeOpenOrdersForRegistration } from "./refunds";
import { spreadSeats } from "../model/seats";
import { waitlistState } from "../model/waitlistState";

// Entry-fee Checkout, for both kinds of paid entry: a tournament's entry fee
// and a convention's badge fee. One public action per kind serves the paid
// flows (a direct registration/badge purchase, and — for tournaments —
// completing payment after an organizer approval). The begin mutation
// files/reuses the pending entry row and its order, the action mints a
// Stripe-hosted Checkout Session, and fulfillment happens exclusively in
// the webhook (payments/webhooks.ts) — the seat is never taken here.

// What finding an existing registration row means for a checkout attempt.
// Mirrors registerSelf's existingEntryBlocksRegistration, with the one paid
// difference: a pending row holding a live order is this player's own
// checkout in flight, which the begin mutation reuses rather than refuses.
function entryBlocksCheckout(
  entryStatus: Doc<"tournamentRegistrations">["entryStatus"],
): string | null {
  switch (entryStatus) {
    case "confirmed":
      return "Already registered";
    case "pending":
      return "Your registration is pending review";
    case "waitlisted":
      return "You are on the waitlist for this event";
    case "rejected":
      return "Your registration was declined";
    case "cancelled":
      return null;
    default:
      throw new Error(
        `Unhandled registration entry status: ${entryStatus satisfies never}`,
      );
  }
}

// What the entry begin hands the action: a checkout to mint a session for,
// or a claimed seat with nothing to pay.
type EntryCheckoutBegin =
  | ({ kind: "checkout"; tournamentPublicCode: string } & CheckoutBegin)
  | { kind: "registered"; registrationId: Id<"tournamentRegistrations"> };

// The payment terms the player saw: the opening time their card hold is
// for (opensAt), or null for a charge at checkout.
const expectedHoldDay = v.optional(v.union(v.number(), v.null()));

export const beginEntryCheckout = internalMutation({
  args: {
    expectedOrderId: v.optional(v.union(v.id("paymentOrders"), v.null())),
    expectedCancelledFiling: v.optional(v.string()),
    previousOrderId: v.optional(v.id("paymentOrders")),
    tournamentId: v.id("tournaments"),
    inviteCode: v.optional(v.string()),
    answers: v.optional(registrationAnswers),
    personalInvitation: v.optional(v.string()),
    expectedRevision: v.optional(v.string()),
    expectedHoldDay,
  },
  handler: async (ctx, args): Promise<EntryCheckoutBegin> => {
    await enforceRateLimit(ctx, "createCheckout");
    spreadSeats(ctx);
    const { user, tournament, beforeClaim } = await admissionContext(
      ctx,
      args.tournamentId,
    );
    const invitation =
      args.personalInvitation !== undefined
        ? await requirePersonal(ctx, tournament, args.personalInvitation)
        : undefined;
    if (!isPaidEvent(tournament)) {
      throw userError("This event has no entry fee");
    }
    // The confirmed seat may have been claimed here or by an earlier
    // sign-in. Neither case needs a payment order or a gateway session.
    const existing = await heldOrClaimedEntry(ctx, {
      tournament,
      user,
      now: Date.now(),
    });
    if (existing?.claimedGuestSeat && existing.entryStatus === "confirmed") {
      return { kind: "registered", registrationId: existing._id };
    }
    let registration = existing;
    let order =
      existing === null
        ? null
        : await openOrderForRegistration(ctx, existing._id);

    // Same admission gates as registerSelf: registration is open, and a private
    // event admits a first-time payer through either invitation. An
    // existing row is the standing re-admission for a player already let in.
    // An order already open can still be paid once registration closes.
    if (
      !(order ? admissionOpen(tournament) : takingEntries(tournament)) ||
      (tournament.visibility === "private" &&
        existing === null &&
        args.personalInvitation === undefined &&
        !(await inviteCodeGrantsAccess(ctx, tournament, args.inviteCode)) &&
        !(await enteredThroughLine(ctx, tournament, user._id)))
    ) {
      throw userError("Tournament is not open for registration");
    }
    requireOnDemandOpen(tournament);
    // The opening time a card hold runs from, or none when the card is charged
    // at once. The last start can move without changing what a player agreed to.
    const holdDay = onDemandHours(tournament)?.opensAt;
    if (
      args.expectedHoldDay !== undefined &&
      args.expectedHoldDay !== (holdDay ?? null)
    )
      throw userError(
        "This event's start changed. Check when your card is charged, then try again.",
      );
    // A badge-gated child event admits paid self-registration only with a
    // confirmed convention badge, same as registerSelf.
    await requireChildEventBadge(ctx, tournament, user._id);
    await requireOnePlace(
      ctx,
      tournament,
      (await participantForUser(ctx, user._id))?._id,
    );

    // An app filing expects no open order (null). Never supersede a
    // concurrent web checkout, or turn a stale retry into a new filing.
    if (
      args.expectedOrderId !== undefined &&
      (order?._id ?? null) !== args.expectedOrderId
    ) {
      throw userError("Your order changed. Check the event before paying.");
    }
    // A web filing followed by a withdrawal also leaves no open order.
    // Ordinary direct entries may have no admission revision, so bind
    // every new app filing to the last order the player actually saw.
    if (args.expectedOrderId === null) {
      const previous = existing
        ? await latestOrderForRegistration(ctx, existing._id)
        : undefined;
      if (previous?._id !== args.previousOrderId)
        throw userError("Your order changed. Check the event before paying.");
      // Omission means the app saw no cancelled filing. A staff seat
      // can be enrolled, claimed and withdrawn without creating an order.
      if ((await cancelledFiling(existing)) !== args.expectedCancelledFiling)
        throw userError(
          "Registration changed. Review your current entry and try again.",
        );
    }
    await requireReviewedAdmission(
      tournament,
      beforeClaim,
      existing,
      args.expectedRevision,
      args.expectedCancelledFiling,
    );
    if (
      tournament.automaticWaitlist &&
      !(await currentOffer(ctx, tournament, order, Date.now()))
    )
      throw userError("Register first or check your payment offer.");
    if (!existing || existing.entryStatus === "cancelled") {
      if (tournament.inviteOnly && !invitation)
        throw userError("Use your personal invitation to register.");
      await acceptPersonal(ctx, invitation, user._id);
    }
    if (tournament.registrationRequiresApproval) {
      // Approval mode: the free application was filed by registerSelf and
      // approveEntry created the payable order. Without one, this player has
      // nothing to pay yet.
      if (!existing || existing.entryStatus === "cancelled") {
        throw userError(
          "This event requires organizer approval — request to register first",
        );
      }
      if (existing.entryStatus === "pending" && order === null) {
        throw userError("Your registration is pending organizer approval");
      }
      const blockedBecause =
        existing.entryStatus === "pending"
          ? null
          : entryBlocksCheckout(existing.entryStatus);
      if (blockedBecause !== null) {
        throw userError(blockedBecause);
      }
      // The approval counted the seats as they stood then; seats taken
      // since count too. A payment that landed on a full event could only
      // be refunded by the webhook (isEntrySeatable), so refuse it before
      // anything is paid — the decision direct mode makes below.
      await requireCapacityAvailable(ctx, tournament);
    } else {
      // Direct mode: file (or reuse) the pending row ourselves, exactly the
      // shape registerSelf gives an approval-mode application — no seat, no
      // participation status. A pending row with a live order is our own
      // earlier attempt; anything else refuses with the honest message.
      const blockedBecause =
        existing === null || (existing.entryStatus === "pending" && order)
          ? null
          : entryBlocksCheckout(existing.entryStatus);
      if (blockedBecause !== null) {
        throw userError(blockedBecause);
      }
      await requireCapacityAvailable(ctx, tournament);

      if (registration === null) {
        const now = Date.now();
        const participant = await ensureParticipantForUser(ctx, user._id);
        const registrationId = await ctx.db.insert("tournamentRegistrations", {
          tournamentId: args.tournamentId,
          participantId: participant._id,
          admissionRevision: invitation ? crypto.randomUUID() : undefined,
          tournamentStartDate: tournament.startDate,
          entryStatus: "pending",
          ...registrationNameStamp(user),
          createdAt: now,
          tiebreakRandom: tiebreakRandom(
            tournament.seed,
            String(user.publicCode),
          ),
          updatedAt: now,
        });
        registration = (await ctx.db.get(
          "tournamentRegistrations",
          registrationId,
        ))!;
      } else if (registration.entryStatus === "cancelled") {
        await setRegistrationState(ctx, registration._id, {
          entryStatus: "pending",
          awaitingReview: false,
          ...registrationNameStamp(user),
          ...(invitation && !registration.admissionRevision
            ? { admissionRevision: crypto.randomUUID() }
            : {}),
          // Paying their own way back in: an earlier enrollment's fee
          // exemption does not carry over (schema entryFeeExempt).
          entryFeeExempt: undefined,
          tournamentStartDate: tournament.startDate,
          updatedAt: Date.now(),
        });
        registration = (await ctx.db.get(
          "tournamentRegistrations",
          registration._id,
        ))!;
      }
    }

    if (!registration) {
      throw new Error("Registration not found");
    }
    if (!existing || existing.entryStatus === "cancelled") {
      await fileAnswers(
        ctx,
        tournament,
        registration._id,
        "player",
        args.answers,
      );
    } else {
      // A lost response may cause a replay with the original form. Reuse
      // the existing intake receipt even after erasure. Never refile it.
      requireIntake(tournament, registration);
    }
    order ??= await createEntryOrder(ctx, {
      owner: { kind: "tournament", event: tournament },
      registration,
      purpose: "registration",
    });

    // Set at each attempt: an order can wait unpaid while the event moves or
    // starts and is undone, which leaves it scheduled.
    const { checkoutAttempt, existingSessionId } = await bumpCheckoutAttempt(
      ctx,
      order,
      holdDay,
    );

    return {
      kind: "checkout",
      orderId: order._id,
      checkoutAttempt,
      transferGroup: orderTransferGroup(order._id),
      totalCents: order.amountBreakdown.totalCents,
      productName: `${tournament.name} — entry`,
      holdDay,
      tournamentPublicCode: tournament.publicCode,
      // A previous session to expire before minting the replacement, so two
      // live sessions can never both pay for one order.
      existingSessionId,
    };
  },
});

// The persisted attempt token, shared by both begins. It scopes the Stripe
// idempotency key (two begins always mint distinct sessions — a shared
// wall-clock key could hand two concurrent actions the same session, letting
// the attach loser expire the session the winner just gave its player) and
// is the attach compare-and-set: any newer begin invalidates this attempt's
// attach.
//
// Detaching the superseded session here — before the action expires it —
// keeps the expiry webhook from reading the supersede as an abandonment:
// with the session gone and the order back in requires_payment, the
// checkout.session.expired handler no-ops instead of closing the order and
// cancelling the entry under the replacement attempt's feet. A payment that
// still completes on the detached session finds the order open and seats
// normally until the replacement attaches; after that it is a stray charge
// and refunds (payments/webhooks.ts).
//
// Detaching must not forget: the session moves to supersededSessionId
// (carrying forward one an earlier begin parked there) rather than
// vanishing, so a retry after a failed supersede proof still has to prove
// the same session dead before minting — otherwise a "complete" session
// whose webhook hasn't landed could be paid over twice.
async function bumpCheckoutAttempt(
  ctx: MutationCtx,
  order: Doc<"paymentOrders">,
  holdDay?: number,
) {
  const checkoutAttempt = (order.checkoutAttempt ?? 0) + 1;
  const existingSessionId =
    order.stripeCheckoutSessionId ?? order.supersededSessionId ?? null;
  await patchOrder(ctx, order, {
    checkoutAttempt,
    hold: holdDay === undefined ? undefined : "requested",
    holdDay,
    stripeCheckoutSessionId: undefined,
    supersededSessionId: existingSessionId ?? undefined,
    ...(order.status === "awaiting_payment"
      ? { status: "requires_payment" as const }
      : {}),
    updatedAt: Date.now(),
  });
  return { checkoutAttempt, existingSessionId };
}

// The badge-fee begin: files/reuses the pending badge row and its order for
// the chosen ticket type. Simpler than the tournament begin — badges have
// no automatic waitlist. The invite is checked here, once: the pending row
// this files re-admits the payer, so rotating the link mid-checkout strands
// neither the payment nor a retry. When the convention reviews applications
// this only pays an order that already exists: the approval's, or a direct
// checkout begun before review was turned on.
export const beginBadgeCheckout = internalMutation({
  args: {
    conventionId: v.id("conventions"),
    ticketTypeId: v.id("conventionTicketTypes"),
    inviteCode: v.optional(v.string()),
    // The badge the player was looking at, if it has ever been reviewed.
    expectedRevision: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "createCheckout");
    spreadSeats(ctx);
    const user = await ensureCurrentUser(ctx);
    const convention = await requireConvention(ctx, args.conventionId);
    // Before the ticket: its errors would describe a hidden one.
    const existing = await badgeForUser(ctx, args.conventionId, user._id);
    await requireBadgeSelfEntry(ctx, convention, existing, args.inviteCode);
    const ticketType = await requireTicketTypeForConvention(
      ctx,
      convention,
      args.ticketTypeId,
    );
    if (!isPaidTicketType(ticketType)) {
      throw userError("This ticket is free — register directly");
    }
    // "Complete payment" left open from an earlier approval must not replace
    // the current one's checkout, or start a new badge after a withdrawal.
    requireRevision(existing, args.expectedRevision);
    // The sale window gates beginning a purchase only; the webhook's seat
    // decision deliberately re-checks lifecycle and capacity but not this
    // (model/ticketTypes.ts isTicketTypeOnSale).
    requireTicketTypeOnSale(convention, ticketType);

    let order =
      existing === null
        ? null
        : await openOrderForRegistration(ctx, existing._id);
    // A pending row with a live order is our own earlier attempt; anything
    // else refuses with the honest message.
    const blockedBecause =
      existing === null || (existing.entryStatus === "pending" && order)
        ? null
        : badgeBlocksRegistration(existing);
    if (blockedBecause !== null) {
      throw userError(blockedBecause);
    }
    if (convention.registrationRequiresApproval) {
      if (!order) {
        throw userError(
          "This convention reviews badges — request one before paying",
        );
      }
      // The organizer approved one ticket. Another needs its own review.
      if (order.ticketTypeId !== ticketType._id) {
        throw userError(
          "Your badge is for a different ticket — withdraw it and request the other one to change",
        );
      }
    }
    await requireBadgeCapacityAvailable(ctx, convention);
    await requireTicketTypeCapacityAvailable(ctx, ticketType);

    // A live order for a DIFFERENT pass is never repriced — its breakdown
    // is a frozen snapshot of the old type. Close it (its session expires
    // through the usual sweep; a payment landing anyway refunds as a late
    // success) and mint a fresh order for the requested type.
    if (order && order.ticketTypeId !== ticketType._id) {
      await closeOpenOrdersForRegistration(ctx, existing!._id);
      order = null;
    }

    const badge =
      existing !== null && existing.entryStatus === "pending"
        ? existing
        : await upsertBadgeRow(ctx, {
            convention,
            ticketType,
            user,
            entryStatus: "pending",
          });
    // A reused pending row switching passes re-stamps the type.
    if (badge.ticketTypeId !== ticketType._id) {
      await setBadgeEntryStatus(ctx, badge._id, {
        entryStatus: "pending",
        ticketTypeId: ticketType._id,
        updatedAt: Date.now(),
      });
    }

    order ??= await createEntryOrder(ctx, {
      owner: { kind: "convention", event: convention, ticketType },
      registration: badge,
      purpose: "registration",
    });

    const { checkoutAttempt, existingSessionId } = await bumpCheckoutAttempt(
      ctx,
      order,
    );

    return {
      orderId: order._id,
      checkoutAttempt,
      transferGroup: orderTransferGroup(order._id),
      totalCents: order.amountBreakdown.totalCents,
      productName: `${convention.name} — ${ticketType.name}`,
      conventionPublicCode: convention.publicCode,
      existingSessionId,
    };
  },
});

// Compare-and-swap on the attempt token: the attach succeeds only if no
// newer beginEntryCheckout ran since this attempt's begin. Returns false
// when the caller lost — a concurrent checkout began a newer attempt, or a
// webhook closed the order mid-flight — and the caller must then expire the
// session it minted, so an unattached session is never left payable (a
// payment on it would arrive at the webhook unrecognized).
export const attachCheckoutSession = internalMutation({
  args: {
    orderId: v.id("paymentOrders"),
    stripeCheckoutSessionId: v.string(),
    checkoutAttempt: v.number(),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get("paymentOrders", args.orderId);
    if (!order) {
      throw new Error("Order not found");
    }
    // A webhook may have closed the order between session creation and this
    // write (expiry of the prior session, a cancellation): never reopen it.
    if (!isOpenOrderStatus(order.status)) {
      return false;
    }
    const t =
      order.tournamentId &&
      (await ctx.db.get("tournaments", order.tournamentId));
    const convention =
      order.conventionId &&
      (await ctx.db.get("conventions", order.conventionId));
    if (t?.suspended || convention?.suspended) return false;
    // The event moved, or started and was undone, since this attempt began.
    if (t && order.holdDay !== onDemandHours(t)?.opensAt) return false;
    if (order.offerExpiresAt && order.tournamentId) {
      if (
        !t ||
        !admissionOpen(t) ||
        (await waitlistState(ctx, t)).offerGeneration !==
          order.offerGeneration ||
        order.offerExpiresAt <= Date.now()
      )
        return false;
    }
    // A rival begin superseded this attempt; its attach owns the order now.
    if (order.checkoutAttempt !== args.checkoutAttempt) {
      return false;
    }
    await patchOrder(ctx, order, {
      stripeCheckoutSessionId: args.stripeCheckoutSessionId,
      // The replacement only minted because the superseded session was
      // proven dead (expired, never paid), so the memory of it can go.
      supersededSessionId: undefined,
      status: "awaiting_payment",
      updatedAt: Date.now(),
    });
    return true;
  },
});

// Fire-and-forget session expiry for orders closed by a withdrawal or
// rejection, so an abandoned Checkout page can never still take money.
export const expireAbandonedSession = internalAction({
  args: { sessionId: v.string() },
  handler: async (_ctx, args) => {
    const gateway = getStripeGateway(requireStripeSecretKey());
    try {
      await gateway.expireCheckoutSession({ sessionId: args.sessionId });
    } catch {
      // Already completed or expired — the webhook owns either outcome.
    }
    return null;
  },
});

// Closes the checkouts open when an on-demand event changed its opening time.
// Expiring the session settles the order (payments/webhooks.ts), and the player
// starts again on the new terms. A held card that completes first takes no
// seat. Checkouts opened since the change already carry the new one.
export const expireStaleCheckouts = internalMutation({
  args: {
    tournamentId: v.id("tournaments"),
    // A retry that failed leaves its last session open on an unpaid order. The
    // order's hold may be the retry's by now, so all of these close.
    parked: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { tournamentId, parked = false, cursor }) => {
    const tournament = await ctx.db.get("tournaments", tournamentId);
    if (!tournament) return null;
    const holdDay = onDemandHours(tournament)?.opensAt;
    const { page, isDone, continueCursor } = await ownerOrdersQuery(
      ctx,
      { kind: "tournament", tournamentId },
      parked ? "requires_payment" : "awaiting_payment",
    ).paginate({ numItems: 64, cursor: cursor ?? null });
    for (const order of page) {
      const sessionId = parked
        ? order.supersededSessionId
        : order.holdDay !== holdDay && order.stripeCheckoutSessionId;
      if (sessionId)
        await ctx.scheduler.runAfter(
          0,
          internal.payments.checkout.expireAbandonedSession,
          { sessionId },
        );
    }
    if (!isDone || !parked)
      await ctx.scheduler.runAfter(
        0,
        internal.payments.checkout.expireStaleCheckouts,
        isDone
          ? { tournamentId, parked: true }
          : { tournamentId, parked, cursor: continueCursor },
      );
    return null;
  },
});

type CheckoutBegin = {
  orderId: Id<"paymentOrders">;
  checkoutAttempt: number;
  transferGroup: string;
  totalCents: number;
  productName: string;
  // Hold the card and charge it when the event starts. Its opening time.
  holdDay?: number;
  existingSessionId: string | null;
};

// The action half both checkouts share: prove any previous session dead,
// mint the replacement, and attach it under the attempt token's
// compare-and-swap.
async function mintAndAttachSession(
  ctx: ActionCtx,
  gateway: StripeGateway,
  begin: CheckoutBegin,
  eventUrl: string,
  appReturnId?: string,
): Promise<{ url: string }> {
  if (begin.existingSessionId) {
    // The old session must be provably dead before a replacement is
    // minted: a payment completing on it after the order moves on would
    // reach the webhook unrecognized and be discarded. Expiring an open
    // session guarantees Stripe never takes money on it; when it cannot be
    // expired, only an already-expired session is safe to replace — a
    // completed one has a payment racing the webhook.
    let superseded = false;
    try {
      await gateway.expireCheckoutSession({
        sessionId: begin.existingSessionId,
      });
      superseded = true;
    } catch {
      const status = await gateway.retrieveCheckoutSessionStatus({
        sessionId: begin.existingSessionId,
      });
      superseded = status === "expired";
    }
    if (!superseded) {
      throw userError(
        "Your previous checkout is still being processed — please wait a moment and refresh",
      );
    }
  }

  const { sessionId, url } = await gateway.createCheckoutSession({
    orderId: begin.orderId,
    productName: begin.productName,
    totalCents: begin.totalCents,
    holdDay: begin.holdDay,
    transferGroup: begin.transferGroup,
    successUrl: appReturnId
      ? `${eventUrl}/payment?returnTo=app&attempt=${appReturnId}`
      : `${eventUrl}/payment?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: appReturnId
      ? `${eventUrl}/payment?returnTo=app&attempt=${appReturnId}&cancelled=true`
      : eventUrl,
    // Keyed by the persisted attempt token: SDK-level retries of this one
    // request replay as the same session, while distinct begins always
    // mint distinct sessions. Concurrent attempts are resolved by the
    // attach compare-and-swap below.
    idempotencyKey: `checkout:${begin.orderId}:${begin.checkoutAttempt}`,
  });

  const attached: boolean = await ctx.runMutation(
    internal.payments.checkout.attachCheckoutSession,
    {
      orderId: begin.orderId,
      stripeCheckoutSessionId: sessionId,
      checkoutAttempt: begin.checkoutAttempt,
    },
  );
  if (!attached) {
    // Lost the attach race, or the order closed mid-flight. This session's
    // URL was never returned to anyone, so expiring it strands no payer.
    try {
      await gateway.expireCheckoutSession({ sessionId });
    } catch {
      // Nothing left to protect; the webhook owns any late event.
    }
    throw userError(
      "Checkout could not be opened. Refresh the event and try again.",
    );
  }

  return { url };
}

// What a paid entry's checkout comes to: the Stripe-hosted Checkout URL the
// client redirects to, or confirmation of an already claimed seat.
// The live registration query shows the seat. This response needs no ID.
const entryCheckoutOutcome = v.union(
  v.object({
    kind: v.literal("checkout"),
    url: v.string(),
    appReturnId: v.optional(v.string()),
    appOrderId: v.optional(v.id("paymentOrders")),
  }),
  v.object({ kind: v.literal("registered") }),
);
export type EntryCheckoutOutcome = Infer<typeof entryCheckoutOutcome>;

// Public entry point for both paid tournament flows.
export const createEntryCheckout = action({
  args: {
    returnTo: v.optional(v.literal("app")),
    expectedSubject: v.optional(v.string()),
    expectedOrderId: v.optional(v.id("paymentOrders")),
    expectedCancelledFiling: v.optional(v.string()),
    previousOrderId: v.optional(v.id("paymentOrders")),
    tournamentId: v.id("tournaments"),
    inviteCode: v.optional(v.string()),
    answers: v.optional(registrationAnswers),
    personalInvitation: v.optional(v.string()),
    expectedRevision: v.optional(v.string()),
    expectedHoldDay,
  },
  returns: entryCheckoutOutcome,
  handler: async (ctx, args): Promise<EntryCheckoutOutcome> => {
    const secretKey = requireStripeSecretKey();
    const origin = requireWebAppOrigin();
    if (
      (args.returnTo === "app" || args.expectedSubject !== undefined) &&
      (!args.expectedSubject ||
        (await ctx.auth.getUserIdentity())?.subject !== args.expectedSubject)
    ) {
      throw userError("Your account changed. Reopen the event.");
    }
    if (args.returnTo === "app") {
      if (
        env.NATIVE_ENTRY_CHECKOUT !== "sandbox" ||
        !isStripeConfigured() ||
        !/^(sk|rk)_test_/.test(secretKey)
      ) {
        throw userError("App checkout is disabled. Pay on the web.");
      }
      const url = new URL(origin);
      if (
        url.origin !== origin ||
        (url.protocol !== "https:" &&
          !(
            url.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(url.hostname)
          ))
      ) {
        throw new Error(
          "Invalid web origin for app checkout. Use a canonical HTTPS origin or local development origin.",
        );
      }
    }
    const gateway = getStripeGateway(secretKey);

    const begin: EntryCheckoutBegin = await ctx.runMutation(
      internal.payments.checkout.beginEntryCheckout,
      {
        expectedOrderId:
          args.returnTo === "app"
            ? (args.expectedOrderId ?? null)
            : args.expectedOrderId,
        previousOrderId: args.previousOrderId,
        expectedCancelledFiling: args.expectedCancelledFiling,
        tournamentId: args.tournamentId,
        inviteCode: args.inviteCode,
        personalInvitation: args.personalInvitation,
        expectedRevision: args.expectedRevision,
        expectedHoldDay: args.expectedHoldDay,
        answers: args.answers,
      },
    );
    if (begin.kind === "registered") {
      return { kind: "registered" };
    }

    const eventUrl = `${origin}/tournaments/${begin.tournamentPublicCode}`;
    // Public correlation only. A late return must not dismiss a newer
    // browser for this event. Never put a Stripe or player identifier here.
    const appReturnId =
      args.returnTo === "app" ? crypto.randomUUID() : undefined;
    const { url } = await mintAndAttachSession(
      ctx,
      gateway,
      begin,
      eventUrl,
      appReturnId,
    );
    if (appReturnId)
      return { kind: "checkout", url, appReturnId, appOrderId: begin.orderId };
    return { kind: "checkout", url };
  },
});

// The badge-fee twin: the public entry point for a convention badge
// purchase of one ticket type.
export const createBadgeCheckout = action({
  args: {
    conventionId: v.id("conventions"),
    ticketTypeId: v.id("conventionTicketTypes"),
    inviteCode: v.optional(v.string()),
    // The badge the player was looking at, if it has ever been reviewed.
    expectedRevision: v.optional(v.string()),
  },
  returns: v.object({ url: v.string() }),
  handler: async (ctx, args): Promise<{ url: string }> => {
    const secretKey = requireStripeSecretKey();
    const origin = requireWebAppOrigin();
    const gateway = getStripeGateway(secretKey);

    const begin: CheckoutBegin & { conventionPublicCode: string } =
      await ctx.runMutation(internal.payments.checkout.beginBadgeCheckout, {
        conventionId: args.conventionId,
        ticketTypeId: args.ticketTypeId,
        inviteCode: args.inviteCode,
        expectedRevision: args.expectedRevision,
      });

    const eventUrl = `${origin}/conventions/${begin.conventionPublicCode}`;
    return await mintAndAttachSession(ctx, gateway, begin, eventUrl);
  },
});
