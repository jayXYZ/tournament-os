import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  closeOpenOrdersForRegistration,
  settleOrdersOnEntryExit,
} from "../payments/refunds";
import type { BadgeFilter } from "../validators";
import { conventionAuditPlayerRef, logConventionAuditEvent } from "./auditLog";
import {
  isConventionRegistrationOpen,
  releaseBadgeSeat,
  requireBadgeCapacityAvailable,
  setBadgeEntryStatus,
  upsertBadgeRow,
} from "./conventions";
import { userError } from "./errors";
import { recordFact } from "./outbox";
import { isGuestParticipant } from "./participants";
import { createEntryOrder } from "./payments";
import {
  PENDING_REVIEW_COUNT_CAP,
  adjustConfirmedRegistrationCount,
  hasCapacityAvailable,
} from "./registrations";
import {
  adjustTicketTypeConfirmedCount,
  hasTicketTypeCapacity,
  isPaidTicketType,
  requireTicketType,
  requireTicketTypeCapacityAvailable,
  requireTicketTypeOnSale,
} from "./ticketTypes";

// Badge approval and waitlisting (CONTEXT.md "Badge"): a convention with
// registrationRequiresApproval takes applications, and an organizer approves,
// waitlists or rejects each one. These are the tournament review verbs of
// model/roster.ts without the parts a badge does not have: competitive
// state, registration fields, comps, and the automatic waitlist.
//
// An application is a pending badge with awaitingReview set. It never has a
// payable order, so nothing here reads payment state to find the queue. An
// approved paid badge is pending without the flag, with a post_approval
// order beside it, and only the Checkout webhook can confirm it.
//
// The ticket's sale window covers the whole way in: applying, approving and
// opening checkout. Capacity is checked at the same three points and never
// held, so the webhook checks it once more when a payment lands.

type Badge = Doc<"conventionRegistrations">;
type Convention = Doc<"conventions">;

type ReviewArgs = {
  convention: Convention;
  badge: Badge;
  actor: Doc<"users">;
};

// A direct sale offers no review actions. An application, waitlisted badge
// or rejection keeps them after review is turned off, or nobody could ever
// decide it.
function underReview(convention: Convention, badge: Badge) {
  return (
    convention.registrationRequiresApproval === true ||
    badge.awaitingReview === true ||
    badge.entryStatus === "waitlisted" ||
    badge.entryStatus === "rejected"
  );
}

function badgeApproveEffect(
  convention: Convention,
  badge: Badge,
): "pending" | "waitlisted" | "rejected" | null {
  if (!isConventionRegistrationOpen(convention)) return null;
  if (badge.entryStatus === "pending")
    return badge.awaitingReview ? "pending" : null;
  return badge.entryStatus === "waitlisted" || badge.entryStatus === "rejected"
    ? badge.entryStatus
    : null;
}

// A Guest's badge is the organizer's own admission, and there is nobody to
// decline or bar: a Guest cannot request again, and could not pay for an
// approval that reversed it. The organizer removes it instead.
function badgeRejectEffect(
  convention: Convention,
  badge: Badge,
  isGuest: boolean,
): "decline" | "remove" | "bar" | null {
  if (
    isGuest ||
    !isConventionRegistrationOpen(convention) ||
    !underReview(convention, badge)
  )
    return null;
  switch (badge.entryStatus) {
    case "pending":
    case "waitlisted":
      return "decline";
    case "confirmed":
      return "remove";
    case "cancelled":
      return "bar";
    case "rejected":
      return null;
  }
}

function badgeWaitlistEffect(
  convention: Convention,
  badge: Badge,
): "waitlist" | null {
  return isConventionRegistrationOpen(convention) &&
    badge.entryStatus === "pending" &&
    underReview(convention, badge)
    ? "waitlist"
    : null;
}

// The roster row's actions, from the same rules the verbs enforce. Approval
// is withheld while the convention or the ticket is full. The sale window is
// left to the verb, because a query must not read the clock.
export function badgeReviewActions(
  convention: Convention,
  ticketType: Doc<"conventionTicketTypes"> | null,
  badge: Badge,
  isGuest: boolean,
) {
  const approveEffect = badgeApproveEffect(convention, badge);
  const hasRoom =
    ticketType !== null &&
    hasCapacityAvailable(convention) &&
    hasTicketTypeCapacity(ticketType);
  return {
    approveEffect: hasRoom ? approveEffect : null,
    // Only capacity stands in the way, so the roster can say so.
    approveSoldOut: approveEffect !== null && !hasRoom,
    rejectEffect: badgeRejectEffect(convention, badge, isGuest),
    waitlistEffect: badgeWaitlistEffect(convention, badge),
  };
}

export function filteredBadges(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
  filter: BadgeFilter,
) {
  return ctx.db
    .query("conventionRegistrations")
    .withIndex("by_conventionId_and_entryStatus_and_awaitingReview", (q) => {
      const scoped = q.eq("conventionId", conventionId);
      return filter === "awaiting_review"
        ? scoped.eq("entryStatus", "pending").eq("awaitingReview", true)
        : scoped.eq("entryStatus", filter);
    });
}

// The tournament count's rules: zero once nothing can be decided, and one
// row past the cap means "99+".
export async function pendingBadgeReviewCount(
  ctx: QueryCtx,
  convention: Convention,
) {
  if (!isConventionRegistrationOpen(convention))
    return { count: 0, capped: false };
  const rows = await filteredBadges(
    ctx,
    convention._id,
    "awaiting_review",
  ).take(PENDING_REVIEW_COUNT_CAP + 1);
  return {
    count: Math.min(rows.length, PENDING_REVIEW_COUNT_CAP),
    capped: rows.length > PENDING_REVIEW_COUNT_CAP,
  };
}

// Files the player's application. It takes no seat and owes nothing.
export async function applyForBadge(
  ctx: MutationCtx,
  args: {
    convention: Convention;
    ticketType: Doc<"conventionTicketTypes">;
    user: Doc<"users">;
  },
) {
  requireTicketTypeOnSale(args.convention, args.ticketType);
  requireBadgeCapacityAvailable(args.convention);
  requireTicketTypeCapacityAvailable(args.ticketType);
  const badge = await upsertBadgeRow(ctx, {
    ...args,
    entryStatus: "pending",
    awaitingReview: true,
  });
  await logConventionAuditEvent(ctx, {
    conventionId: args.convention._id,
    actor: args.user,
    actorRole: "player",
    event: { type: "badge_requested", player: conventionAuditPlayerRef(badge) },
  });
  return badge;
}

// Approves an application, promotes a waitlisted badge or reverses a
// rejection. A free ticket confirms here; a paid one asks for payment.
export async function approveBadge(
  ctx: MutationCtx,
  { convention, badge, actor }: ReviewArgs,
) {
  const previousEntryStatus = badgeApproveEffect(convention, badge);
  if (previousEntryStatus === null) {
    throw userError("This badge cannot be approved in its current state");
  }
  const ticketType = await requireTicketType(ctx, badge.ticketTypeId);
  requireTicketTypeOnSale(convention, ticketType);
  requireBadgeCapacityAvailable(convention);
  requireTicketTypeCapacityAvailable(ticketType);

  const now = Date.now();
  const log = {
    conventionId: convention._id,
    actor,
    actorRole: "organizer" as const,
  };
  const player = conventionAuditPlayerRef(badge);
  await recordFact(ctx, convention._id, {
    kind: "approved",
    registrationId: badge._id,
  });
  await logConventionAuditEvent(ctx, {
    ...log,
    event: { type: "badge_approved", player, previousEntryStatus },
  });
  if (isPaidTicketType(ticketType)) {
    await setBadgeEntryStatus(ctx, badge._id, {
      entryStatus: "pending",
      updatedAt: now,
    });
    const order = await createEntryOrder(ctx, {
      owner: { kind: "convention", event: convention, ticketType },
      registration: badge,
      purpose: "post_approval",
    });
    await logConventionAuditEvent(ctx, {
      ...log,
      event: {
        type: "payment_requested",
        player,
        totalCents: order.amountBreakdown.totalCents,
      },
    });
    return;
  }
  await setBadgeEntryStatus(ctx, badge._id, {
    entryStatus: "confirmed",
    updatedAt: now,
  });
  await adjustConfirmedRegistrationCount(ctx, convention, 1, now);
  await adjustTicketTypeConfirmedCount(ctx, ticketType, 1, now);
}

// Declines an application, removes a confirmed badge or bars a cancelled one
// from coming back. The badge stays rejected until an organizer approves it.
// Like every organizer decision, it refunds whatever was paid in full.
export async function rejectBadge(
  ctx: MutationCtx,
  { convention, badge, actor }: ReviewArgs,
) {
  const { entryStatus: previousEntryStatus } = badge;
  const isGuest = await isGuestParticipant(ctx, badge.participantId);
  if (
    badgeRejectEffect(convention, badge, isGuest) === null ||
    previousEntryStatus === "rejected"
  ) {
    throw userError("This badge cannot be rejected in its current state");
  }
  const now = Date.now();
  await setBadgeEntryStatus(ctx, badge._id, {
    entryStatus: "rejected",
    updatedAt: now,
  });
  if (previousEntryStatus === "confirmed") {
    await releaseBadgeSeat(ctx, convention, badge, now);
  }
  await logConventionAuditEvent(ctx, {
    conventionId: convention._id,
    actor,
    actorRole: "organizer",
    event: {
      type: "badge_rejected",
      player: conventionAuditPlayerRef(badge),
      previousEntryStatus,
    },
  });
  await settleOrdersOnEntryExit(ctx, {
    owner: { kind: "convention", event: convention },
    registration: badge,
    actor,
    actorRole: "organizer",
  });
}

// Holds a pending badge without deciding it. An approved badge that has not
// been paid for can go back too, which closes its order: a payment that
// still lands is refunded, and a later approval opens a new order.
export async function waitlistBadge(
  ctx: MutationCtx,
  { convention, badge, actor }: ReviewArgs,
) {
  if (badgeWaitlistEffect(convention, badge) === null) {
    throw userError("This badge cannot be waitlisted in its current state");
  }
  await setBadgeEntryStatus(ctx, badge._id, {
    entryStatus: "waitlisted",
    updatedAt: Date.now(),
  });
  await logConventionAuditEvent(ctx, {
    conventionId: convention._id,
    actor,
    actorRole: "organizer",
    event: {
      type: "badge_waitlisted",
      player: conventionAuditPlayerRef(badge),
    },
  });
  await closeOpenOrdersForRegistration(ctx, badge._id);
}
