import { venuePatch, type VenueSelection } from "./venues";
import { recordFact } from "./outbox";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { settleOrdersOnEntryExit } from "../payments/refunds";
import {
  currentUserOrNull,
  getActiveMembership,
  requireActiveMembership,
} from "./access";
import type { AuditActorRole } from "./auditLog";
import { conventionAuditPlayerRef, logConventionAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { conventionInviteGrantsAccess } from "./invites";
import {
  type RegistrationNameStamp,
  requireEnrollmentName,
} from "./nameStamps";
import {
  createGuestParticipant,
  ensureParticipantForUser,
  participantForUser,
} from "./participants";
import { latestOrderForRegistration } from "./payments";
import { mintUniquePublicCode } from "./publicCodes";
import {
  adjustConfirmedRegistrationCount,
  hasCapacityAvailable,
  registrationNameStamp,
  registrationForParticipant,
  rosterLifecycle,
} from "./registrations";
import {
  adjustTicketTypeConfirmedCount,
  createDefaultTicketType,
  isPaidTicketType,
  requireTicketTypeCapacityAvailable,
  requireTicketTypeOnSale,
} from "./ticketTypes";
import {
  cleanListingName,
  isPubliclyViewable,
  validStartDate,
} from "./tournaments";

// The convention entity module (CONTEXT.md "Convention"): a first-class
// umbrella event that holds child tournaments and sells its own
// registrations — badges. It mirrors model/tournaments.ts for the entity
// itself and owns everything badge- and hierarchy-shaped: the badge verbs
// (a badge has no competitive state, so the roster machinery does not
// apply), the child-event gate, and the attach/detach rules.

// Cancelled and pending badges count too. The confirmed counter alone
// cannot tell us whether this convention has an admission history.
export async function retainConventionHistory(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
) {
  if (convention.isTestEvent) return false;
  const badge = await ctx.db
    .query("conventionRegistrations")
    .withIndex("by_conventionId_and_participantId", (q) =>
      q.eq("conventionId", convention._id),
    )
    .first();
  if (badge) return true;
  return !!(await ctx.db
    .query("paymentOrders")
    .withIndex("by_conventionId_and_status", (q) =>
      q.eq("conventionId", convention._id),
    )
    .first());
}

// Badge capacity ceiling. Deliberately independent of
// MAX_TOURNAMENT_PLAYERS: that constant bounds per-tournament `.take()`s on
// competitive reads, while badge rosters are always paginated, so a
// convention can be much larger than any single event it hosts.
export const MAX_CONVENTION_ATTENDEES = 10_000;

export type ConventionAccess = {
  convention: Doc<"conventions">;
  user: Doc<"users">;
  membership: Doc<"organizationMemberships">;
};

export async function requireConvention(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
) {
  const convention = await ctx.db.get("conventions", conventionId);
  if (!convention) {
    throw new Error("Convention not found");
  }
  return convention;
}

export async function requireConventionOrganizerAccess(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
): Promise<ConventionAccess> {
  const convention = await requireConvention(ctx, conventionId);
  const { user, membership } = await requireActiveMembership(
    ctx,
    convention.organizationId,
  );
  return { convention, user, membership };
}

// "registration" is the convention's whole live run (ADR 0004 — there is
// no in_progress phase): publish opens it, complete/cancel end it. Whether
// a specific pass can be bought right now is its ticket type's sale window
// (model/ticketTypes.ts isTicketTypeOnSale), layered inside this.
export function isConventionRegistrationOpen(convention: Doc<"conventions">) {
  return convention.lifecycle === "registration";
}

// Whether the caller may see the convention at all — the public page's
// access rule, shared by every public read hanging off it (ticket types
// included, ADR 0004: a hidden convention exposes no types, prices, or
// availability). A non-public convention resolves only for the organizing
// team, badge holders — any badge row, so cancelling never swaps the page
// for "not found" — and, once published, anyone presenting its live invite
// code (CONTEXT.md "Invite Link"). `inviteCode` is required so each caller
// says whether its viewer could be carrying one.
export async function canViewConvention(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
  inviteCode: string | undefined,
) {
  if (isPubliclyViewable(convention)) {
    return true;
  }
  if (await conventionInviteGrantsAccess(ctx, convention, inviteCode)) {
    return true;
  }
  const user = await currentUserOrNull(ctx);
  if (!user) {
    return false;
  }
  return await conventionVisibleTo(ctx, convention, user._id, () =>
    badgeForUser(ctx, convention._id, user._id),
  );
}

// canViewConvention's rule for a viewer already in hand, for the reads that
// resolve the viewer's badge anyway: a public child event's page
// (getPublicTournament) and the child-event gate's refusal
// (resolveChildEventAdmission), neither of which may name a convention the
// viewer could not open. `badge` is the viewer's badge row or a lookup for
// it, read only when the rule gets that far.
export async function conventionVisibleTo(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
  userId: Id<"users"> | null,
  badge:
    | Doc<"conventionRegistrations">
    | null
    | (() => Promise<Doc<"conventionRegistrations"> | null>),
) {
  if (isPubliclyViewable(convention)) {
    return true;
  }
  if (userId === null) {
    return false;
  }
  if (
    (await getActiveMembership(ctx, convention.organizationId, userId)) !== null
  ) {
    return true;
  }
  if (convention.lifecycle === "setup") {
    return false;
  }
  return (typeof badge === "function" ? await badge() : badge) !== null;
}

// The self-serve door both badge flows share (registerSelfForConvention and
// beginBadgeCheckout): an open convention, and on a private one either its
// live invite code or an existing badge row, the standing re-admission for
// someone already let in. Ticket sale, capacity, and payment checks follow.
export async function requireBadgeSelfEntry(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
  existing: Doc<"conventionRegistrations"> | null,
  inviteCode: string | undefined,
) {
  if (
    !isConventionRegistrationOpen(convention) ||
    (convention.visibility === "private" &&
      existing === null &&
      !(await conventionInviteGrantsAccess(ctx, convention, inviteCode)))
  ) {
    throw userError("Convention registration is not open");
  }
}

export function requireConventionSetupEditable(convention: Doc<"conventions">) {
  if (convention.lifecycle !== "setup") {
    throw userError("Convention setup is locked after publication");
  }
}

// Setup fields (dates, capacity, the badge gate, ticket types) stay
// editable for the convention's whole live run — with no in_progress phase
// there is no "underway" cutoff — and lock only once it completes or
// cancels.
export function requireConventionEditable(convention: Doc<"conventions">) {
  if (
    convention.lifecycle !== "setup" &&
    convention.lifecycle !== "registration"
  ) {
    throw userError("Convention settings are locked once it is over");
  }
}

export function validConventionCapacity(value: number) {
  const capacity = Math.trunc(value);
  if (
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > MAX_CONVENTION_ATTENDEES
  ) {
    throw userError(
      `Badge capacity must be between 1 and ${MAX_CONVENTION_ATTENDEES}`,
    );
  }
  return capacity;
}

// A convention spans a range; the end must not precede the start. Both ends
// run through validStartDate's finiteness check (the same NaN/Infinity hole
// it documents).
export function validDateRange(startDate: number, endDate: number) {
  const start = validStartDate(startDate);
  const end = validStartDate(endDate);
  if (end < start) {
    throw userError("Convention end date must not be before its start date");
  }
  return { startDate: start, endDate: end };
}

export async function createConvention(
  ctx: MutationCtx,
  args: VenueSelection & {
    organizationId: Id<"organizations">;
    name: string;
    startDate: number;
    endDate: number;
    playerCapacity: number;
    isTestEvent: boolean;
    visibility?: Doc<"conventions">["visibility"];
  },
) {
  const { user } = await requireActiveMembership(ctx, args.organizationId);
  const now = Date.now();
  const publicCode = await mintUniquePublicCode(ctx, "conventions");
  const { startDate, endDate } = validDateRange(args.startDate, args.endDate);
  const conventionId = await ctx.db.insert("conventions", {
    name: cleanListingName(args.name, "Convention name"),
    publicCode,
    ...(await venuePatch(ctx, args.organizationId, args)),
    organizationId: args.organizationId,
    createdBy: user._id,
    visibility: args.visibility ?? "public",
    lifecycle: "setup",
    startDate,
    endDate,
    playerCapacity: validConventionCapacity(args.playerCapacity),
    isTestEvent: args.isTestEvent,
    badgeRequiredForChildEvents: false,
    availableTicketWindows: [],
    confirmedRegistrationCount: 0,
    updatedAt: now,
  });
  // Seeded free pass (ADR 0004): the free-registration flow works out of
  // the box; the organizer renames, prices, or replaces it.
  await createDefaultTicketType(ctx, conventionId, now);
  return conventionId;
}

export function requireBadgeCapacityAvailable(convention: Doc<"conventions">) {
  if (!hasCapacityAvailable(convention)) {
    throw userError("Convention badges are sold out");
  }
}

export async function badgeForParticipant(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
  participantId: Id<"participants">,
) {
  return await ctx.db
    .query("conventionRegistrations")
    .withIndex("by_conventionId_and_participantId", (q) =>
      q.eq("conventionId", conventionId).eq("participantId", participantId),
    )
    .unique();
}

// The account holder's badge for a convention, resolved through their
// participant identity (same shape as registrationForUser, ADR 0002).
export async function badgeForUser(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
  userId: Id<"users">,
) {
  const participant = await participantForUser(ctx, userId);
  if (!participant) {
    return null;
  }
  return await badgeForParticipant(ctx, conventionId, participant._id);
}

export async function requireBadge(
  ctx: QueryCtx,
  badgeId: Id<"conventionRegistrations">,
) {
  const badge = await ctx.db.get("conventionRegistrations", badgeId);
  if (!badge) {
    throw new Error("Badge registration not found");
  }
  return badge;
}

// The one badge writer. Badges have no competitive state, so unlike
// setRegistrationState there is no standings write-through to keep in step —
// this exists so every transition still funnels through one place.
export async function setBadgeEntryStatus(
  ctx: MutationCtx,
  badgeId: Id<"conventionRegistrations">,
  patch: {
    entryStatus: Doc<"conventionRegistrations">["entryStatus"];
    // Only a pending application still waiting for a decision.
    awaitingReview?: true;
    seatOrderId?: Id<"paymentOrders">;
    // A revived row may switch passes (upsertBadgeRow re-stamps it).
    ticketTypeId?: Id<"conventionTicketTypes">;
    playerName?: string;
    organizerLabel?: string;
    accountRealName?: string;
    updatedAt: number;
  },
  cancellationFact: "removed" | "withdrawn" | "checkout_closed" = "withdrawn",
) {
  const badge = await ctx.db.get("conventionRegistrations", badgeId);
  if (!badge) throw new Error("Badge registration not found");
  // A direct sale begun before review was turned on has no revision yet. Its
  // next change starts one, so a decision made on the checkout cannot land
  // on the badge its payment just confirmed. That holds once review has ever
  // been on: it may be off for the change and on again for the decision.
  const revised =
    badge.admissionRevision !== undefined ||
    (await ctx.db.get("conventions", badge.conventionId))
      ?.registrationRequiresApproval !== undefined;
  await ctx.db.patch("conventionRegistrations", badgeId, {
    ...patch,
    awaitingReview: patch.awaitingReview,
    seatOrderId: patch.seatOrderId,
    ...(revised ? { admissionRevision: crypto.randomUUID() } : {}),
  });
  if (patch.entryStatus === "pending") {
    if (patch.awaitingReview)
      await recordFact(ctx, badge.conventionId, {
        kind: "applied",
        registrationId: badgeId,
      });
  } else if (badge.entryStatus !== patch.entryStatus) {
    await recordFact(ctx, badge.conventionId, {
      kind:
        patch.entryStatus === "cancelled"
          ? cancellationFact
          : patch.entryStatus,
      registrationId: badgeId,
    });
  }
}

// Why an existing badge row blocks a fresh registration or checkout, or null
// when it doesn't (a cancelled row is the reusable state, mirroring
// tournament registrations).
export function badgeBlocksRegistration(
  badge: Pick<Doc<"conventionRegistrations">, "entryStatus" | "awaitingReview">,
): string | null {
  switch (badge.entryStatus) {
    case "confirmed":
      return "Already registered for this convention";
    case "pending":
      return badge.awaitingReview
        ? "Your badge request is waiting for the organizer"
        : "Your badge checkout is already in progress";
    case "waitlisted":
      return "You are on the waitlist for this convention";
    case "rejected":
      return "Your convention registration was declined";
    case "cancelled":
      return null;
    default:
      throw new Error(
        `Unhandled badge entry status: ${badge.entryStatus satisfies never}`,
      );
  }
}

// Files (or revives) the participant's badge row in the given status and
// ticket type, enforcing the one-badge-per-participant invariant through
// the uniqueness index. Shared by the free registration verb, the paid
// checkout begin and an application for review (`awaitingReview`); a revived
// row re-stamps the (possibly different) type.
export async function upsertBadgeRow(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    ticketType: Doc<"conventionTicketTypes">;
    user: Doc<"users">;
    entryStatus: "pending" | "confirmed";
    awaitingReview?: true;
  },
) {
  const now = Date.now();
  const participant = await ensureParticipantForUser(ctx, args.user._id);
  const existing = await badgeForParticipant(
    ctx,
    args.convention._id,
    participant._id,
  );
  if (existing) {
    const blockedBecause = badgeBlocksRegistration(existing);
    if (blockedBecause !== null) {
      throw userError(blockedBecause);
    }
    await setBadgeEntryStatus(ctx, existing._id, {
      ticketTypeId: args.ticketType._id,
      entryStatus: args.entryStatus,
      awaitingReview: args.awaitingReview,
      ...registrationNameStamp(args.user),
      updatedAt: now,
    });
    return (await ctx.db.get("conventionRegistrations", existing._id))!;
  }
  return await insertBadgeRow(ctx, {
    convention: args.convention,
    ticketType: args.ticketType,
    participantId: participant._id,
    entryStatus: args.entryStatus,
    awaitingReview: args.awaitingReview,
    nameStamp: registrationNameStamp(args.user),
    now,
  });
}

// A participant's first badge row. The caller has established that the
// participant holds none here.
async function insertBadgeRow(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    ticketType: Doc<"conventionTicketTypes">;
    participantId: Id<"participants">;
    entryStatus: "pending" | "confirmed";
    awaitingReview?: true;
    nameStamp: RegistrationNameStamp;
    organizerSettledFeeCents?: number;
    now: number;
  },
) {
  const badgeId = await ctx.db.insert("conventionRegistrations", {
    conventionId: args.convention._id,
    participantId: args.participantId,
    ticketTypeId: args.ticketType._id,
    entryStatus: args.entryStatus,
    ...(args.awaitingReview
      ? { awaitingReview: true, admissionRevision: crypto.randomUUID() }
      : {}),
    organizerSettledFeeCents: args.organizerSettledFeeCents,
    ...args.nameStamp,
    createdAt: args.now,
    updatedAt: args.now,
  });
  if (args.entryStatus === "confirmed" || args.awaitingReview)
    await recordFact(ctx, args.convention._id, {
      kind: args.awaitingReview ? "applied" : "confirmed",
      registrationId: badgeId,
    });
  return (await ctx.db.get("conventionRegistrations", badgeId))!;
}

// The free-registration verb: takes the badge directly for a free ticket
// type on sale. Paid types route through the checkout instead, and a
// convention that reviews applications through applyForBadge
// (model/badgeReview.ts) — the adapter decides before calling this.
export async function registerBadge(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    ticketType: Doc<"conventionTicketTypes">;
    user: Doc<"users">;
  },
) {
  if (isPaidTicketType(args.ticketType)) {
    throw userError("This ticket has a fee — pay through checkout");
  }
  requireTicketTypeOnSale(args.convention, args.ticketType);
  requireBadgeCapacityAvailable(args.convention);
  requireTicketTypeCapacityAvailable(args.ticketType);
  const badge = await upsertBadgeRow(ctx, {
    convention: args.convention,
    ticketType: args.ticketType,
    user: args.user,
    entryStatus: "confirmed",
  });
  await adjustConfirmedRegistrationCount(ctx, args.convention, 1);
  await adjustTicketTypeConfirmedCount(ctx, args.ticketType, 1);
  await logConventionAuditEvent(ctx, {
    conventionId: args.convention._id,
    actor: args.user,
    actorRole: "player",
    event: {
      type: "badge_registered",
      player: conventionAuditPlayerRef(badge),
    },
  });
  return badge;
}

// "Add guest" for a badge (CONTEXT.md "Enrollment"): the organizer admits a
// person by name alone. A fresh Guest every time, as for a tournament entry:
// a name identifies nobody, so there is nothing to deduplicate on or claim.
// The convention's visibility does not apply to an organizer verb, but the
// ticket's sale window and both capacities do. A Guest has no account to
// bill, so a paid ticket creates no order; its price is recorded as the
// organizer's to settle. Adding someone is the organizer's own decision, so a
// convention that approves badges confirms it too. `expectedFeeCents` is the
// price the organizer was shown, so a concurrent price edit cannot change the
// fee they agreed to.
export async function addGuestBadge(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    ticketType: Doc<"conventionTicketTypes">;
    actor: Doc<"users">;
    displayName: string;
    expectedFeeCents: number;
  },
) {
  const { convention, ticketType, actor } = args;
  const displayName = requireEnrollmentName(args.displayName);
  const now = Date.now();
  if (!isConventionRegistrationOpen(convention)) {
    throw userError("Convention registration is not open");
  }
  requireTicketTypeOnSale(convention, ticketType, now);
  requireBadgeCapacityAvailable(convention);
  requireTicketTypeCapacityAvailable(ticketType);
  if (args.expectedFeeCents !== ticketType.priceCents) {
    throw userError(
      `The price of ${ticketType.name} changed. Review the fee and try again.`,
    );
  }
  const organizerSettledFeeCents = isPaidTicketType(ticketType)
    ? ticketType.priceCents
    : undefined;
  const badge = await insertBadgeRow(ctx, {
    convention,
    ticketType,
    participantId: await createGuestParticipant(ctx, { displayName }),
    entryStatus: "confirmed",
    nameStamp: registrationNameStamp({ name: displayName }),
    organizerSettledFeeCents,
    now,
  });
  await adjustConfirmedRegistrationCount(ctx, convention, 1, now);
  await adjustTicketTypeConfirmedCount(ctx, ticketType, 1, now);
  await logConventionAuditEvent(ctx, {
    conventionId: convention._id,
    actor,
    actorRole: "organizer",
    event: {
      type: "badge_enrolled",
      player: conventionAuditPlayerRef(badge),
      ticketTypeName: ticketType.name,
      organizerSettledFeeCents,
    },
  });
  return badge;
}

// Returns a confirmed badge's seat to both capacities it counted against.
export async function releaseBadgeSeat(
  ctx: MutationCtx,
  convention: Doc<"conventions">,
  badge: Doc<"conventionRegistrations">,
  now: number,
) {
  await adjustConfirmedRegistrationCount(ctx, convention, -1, now);
  const ticketType = await ctx.db.get(
    "conventionTicketTypes",
    badge.ticketTypeId,
  );
  if (ticketType) {
    await adjustTicketTypeConfirmedCount(ctx, ticketType, -1, now);
  }
}

// A badge exit shared by the player's own cancellation and the organizer's
// removal: the entry lands in "cancelled" (the reusable state), a confirmed
// badge releases its capacity, and money follows the entry out — open orders
// close and a paid one refunds by whose decision the exit was
// (payments/refunds.ts).
async function exitBadge(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    badge: Doc<"conventionRegistrations">;
    actor: Doc<"users">;
    actorRole: Exclude<AuditActorRole, "system">;
    auditType: "badge_cancelled" | "badge_removed";
  },
) {
  const now = Date.now();
  const heldSeat = args.badge.entryStatus === "confirmed";
  await setBadgeEntryStatus(
    ctx,
    args.badge._id,
    {
      entryStatus: "cancelled",
      updatedAt: now,
    },
    args.auditType === "badge_removed" ? "removed" : "withdrawn",
  );
  if (heldSeat) {
    await releaseBadgeSeat(ctx, args.convention, args.badge, now);
  }
  await logConventionAuditEvent(ctx, {
    conventionId: args.convention._id,
    actor: args.actor,
    actorRole: args.actorRole,
    event: {
      type: args.auditType,
      player: conventionAuditPlayerRef(args.badge),
    },
  });
  await settleOrdersOnEntryExit(ctx, {
    owner: { kind: "convention", event: args.convention },
    registration: args.badge,
    actor: args.actor,
    actorRole: args.actorRole,
  });
}

// The player withdraws their own badge. Allowed for the convention's whole
// live run ("registration", ADR 0004) — the automatic refund is what the
// window governs (refundDeadline ?? startDate, paidEntryRefundWindowOpen),
// so a mid-con cancellation frees the seat but returns nothing. A pending or
// waitlisted badge withdraws the same way without ever having held a seat.
export async function cancelBadge(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    badge: Doc<"conventionRegistrations">;
    actor: Doc<"users">;
  },
) {
  if (!isConventionRegistrationOpen(args.convention)) {
    throw userError("Convention registration is not open");
  }
  if (
    args.badge.entryStatus !== "confirmed" &&
    args.badge.entryStatus !== "pending" &&
    args.badge.entryStatus !== "waitlisted"
  ) {
    throw userError("No active convention registration found");
  }
  await exitBadge(ctx, {
    ...args,
    actorRole: "player",
    auditType: "badge_cancelled",
  });
}

// The organizer removes a badge holder. Allowed until the convention
// completes; always refunds in full with the organizer absorbing the
// processing fee (the same organizer-decision rule as tournament removals).
export async function removeBadge(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    badge: Doc<"conventionRegistrations">;
    actor: Doc<"users">;
  },
) {
  if (
    args.convention.lifecycle === "completed" ||
    args.convention.lifecycle === "cancelled"
  ) {
    throw userError("Convention is already over");
  }
  if (args.badge.awaitingReview) {
    throw userError("Approve, waitlist or reject this request instead");
  }
  if (
    args.badge.entryStatus !== "confirmed" &&
    args.badge.entryStatus !== "pending"
  ) {
    throw userError("No active convention registration found");
  }
  await exitBadge(ctx, {
    ...args,
    actorRole: "organizer",
    auditType: "badge_removed",
  });
}

// Whether a pass comps the child event (ADR 0004): its
// includedTournamentIds names the event, and the event still belongs to
// the pass's convention (a detach leaves stale ids behind; re-checking
// membership keeps them inert). Comped players enter a paid event free —
// no order is ever created for them.
function ticketTypeCompsChildEvent(
  tournament: Doc<"tournaments">,
  ticketType: Doc<"conventionTicketTypes"> | null,
) {
  return (
    ticketType !== null &&
    ticketType.conventionId === tournament.conventionId &&
    ticketType.includedTournamentIds.includes(tournament._id)
  );
}

// Whether a pass's admission window admits the event's day — an unset bound
// is open-ended on that side.
function ticketTypeAdmitsChildEventDate(
  tournament: Doc<"tournaments">,
  ticketType: Doc<"conventionTicketTypes">,
) {
  return (
    (ticketType.admissionStartDate === undefined ||
      tournament.startDate >= ticketType.admissionStartDate) &&
    (ticketType.admissionEndDate === undefined ||
      tournament.startDate <= ticketType.admissionEndDate)
  );
}

// The badge gate and the pass comp for a child event, resolved together
// (CONTEXT.md "Badge", ADR 0004). When the owning convention requires
// badges, self-serve entry needs a confirmed badge whose pass admits the
// event's day (a day pass does not gate into an event outside its
// admission window) — an admission gate only: cancelling a badge never
// revokes child registrations already made, and organizer verbs (approve,
// guest enroll) bypass it by simply not calling this. The comp verdict
// rides along because both answers come from the same convention → badge →
// ticket type chain — resolving them together keeps the two self-serve
// entry points (registerSelf, beginEntryCheckout) from re-fetching the
// chain per question, or checking gate and comp against different rows.
export async function resolveChildEventAdmission(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  userId: Id<"users">,
): Promise<{ compedByBadge: boolean }> {
  if (tournament.conventionId === undefined) {
    return { compedByBadge: false };
  }
  const convention = await ctx.db.get("conventions", tournament.conventionId);
  if (!convention) {
    return { compedByBadge: false };
  }
  const badge = await badgeForUser(ctx, convention._id, userId);
  const admission = await badgeChildEventAdmission(ctx, tournament, badge);
  const gate = childEventBadgeGate(
    convention,
    badge,
    admission.coversThisEvent,
  );
  if (gate !== null) {
    // A public child event can belong to a convention the viewer may not
    // open (private, or not yet published): the refusal must not name it,
    // as the event's page does not (getPublicTournament).
    const name = (await conventionVisibleTo(ctx, convention, userId, badge))
      ? convention.name
      : null;
    if (gate === "missing") {
      throw userError(
        name === null
          ? "This event requires a convention badge — register for the convention first"
          : `This event requires a ${name} badge — register for the convention first`,
      );
    }
    // "wrong_day" is only ever reported against a pass in hand. A pass name
    // can identify its convention, so a hidden parent's stays out too. There
    // is no badge upgrade to point at (ADR 0004).
    throw userError(
      name === null
        ? "Your convention badge does not cover this event's date. Contact the organizer for help."
        : `Your ${name} badge (${admission.ticketType!.name}) does not cover this event's date. Review the convention or contact the organizer.`,
    );
  }
  return { compedByBadge: admission.compsThisEvent };
}

// The one gate rule: why a badge-gated child event refuses the viewer's
// self-serve entry — no confirmed badge, or a pass that does not admit the
// event's day — or null when the convention requires no badge or the
// viewer's admits the event. resolveChildEventAdmission throws on it, and
// getPublicTournament ships it as the page's warning, so the two can never
// disagree. Independent of whether the viewer may see the convention, so a
// hidden parent still gates its public child on the page without being
// named. `badge` is the viewer's badge row; `coversThisEvent` is
// badgeChildEventAdmission's verdict on it.
export function childEventBadgeGate(
  convention: Pick<Doc<"conventions">, "badgeRequiredForChildEvents">,
  badge: Pick<Doc<"conventionRegistrations">, "entryStatus"> | null,
  coversThisEvent: boolean,
): "missing" | "wrong_day" | null {
  if (!convention.badgeRequiredForChildEvents) {
    return null;
  }
  if (badge?.entryStatus !== "confirmed") {
    return "missing";
  }
  return coversThisEvent ? null : "wrong_day";
}

// The comp and date-cover verdicts from a badge row already in hand, with
// the pass they were read from (the gate's refusal names it). Both answers
// come from the same ticket-type row, and getPublicTournament resolves the
// viewer's badge for display anyway, so it must not re-walk user →
// participant → badge to get them.
export async function badgeChildEventAdmission(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  badge: Doc<"conventionRegistrations"> | null,
): Promise<{
  compsThisEvent: boolean;
  coversThisEvent: boolean;
  ticketType: Doc<"conventionTicketTypes"> | null;
}> {
  if (badge?.entryStatus !== "confirmed") {
    return { compsThisEvent: false, coversThisEvent: false, ticketType: null };
  }
  const ticketType = await ctx.db.get(
    "conventionTicketTypes",
    badge.ticketTypeId,
  );
  return {
    compsThisEvent: ticketTypeCompsChildEvent(tournament, ticketType),
    // A confirmed badge whose ticket-type row is gone is not refused for its
    // day: there is no admission window left to fall outside of.
    coversThisEvent:
      ticketType === null ||
      ticketTypeAdmitsChildEventDate(tournament, ticketType),
    ticketType,
  };
}

async function activeEntry(
  ctx: QueryCtx,
  entry: Doc<"tournamentRegistrations">,
  tournament: Doc<"tournaments">,
) {
  if (
    entry.waitlistTicket !== undefined &&
    entry.waitlistTicket <= (tournament.closedThrough ?? 0)
  )
    return false;
  if (entry.entryStatus === "confirmed")
    return entry.participationStatus === "active";
  if (rosterLifecycle(tournament) !== "registration") return false;
  if (entry.entryStatus !== "pending")
    return entry.entryStatus === "waitlisted";
  // Starting retires automatic offers immediately. After a rewind the
  // pending row can outlive its offer until the close-order sweep runs.
  // No earlier generation exists before the first queue closure.
  if (
    tournament.automaticWaitlist &&
    tournament.offerGeneration &&
    !entry.awaitingReview
  ) {
    const order = await latestOrderForRegistration(ctx, entry._id);
    return order?.offerGeneration === tournament.offerGeneration;
  }
  return true;
}

// Called only inside an authorized event view with a visible parent. Never
// expose a sibling, its visibility, or even the size of the convention.
async function scheduleWarning(
  ctx: QueryCtx,
  target: Doc<"tournaments">,
  participantId: Id<"participants">,
): Promise<"same_start" | "both_live" | "incomplete" | undefined> {
  if (
    target.pendingCleanup ||
    (target.lifecycle !== "registration" && target.lifecycle !== "in_progress")
  )
    return;

  const mine = await registrationForParticipant(ctx, target._id, participantId);
  // An open event can be joined for the first time or rejoined after
  // cancellation. Once play starts only an active seat can conflict.
  if (!mine || mine.entryStatus === "cancelled") {
    if (rosterLifecycle(target) !== "registration") return;
  } else if (!(await activeEntry(ctx, mine, target))) return;

  // Start near the target for large accounts. Read BOTH sides: batch
  // rescheduling can leave the indexed start on either side of the truth.
  const limit = 64;
  const upcoming = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_tournamentEnded_and_tournamentStartDate",
      (q) =>
        q
          .eq("participantId", participantId)
          .eq("tournamentEnded", undefined)
          .gte("tournamentStartDate", target.startDate),
    )
    .take(limit + 1);
  const earlier =
    upcoming.length > limit
      ? []
      : await ctx.db
          .query("tournamentRegistrations")
          .withIndex(
            "by_participantId_and_tournamentEnded_and_tournamentStartDate",
            (q) =>
              q
                .eq("participantId", participantId)
                .eq("tournamentEnded", undefined)
                .lt("tournamentStartDate", target.startDate),
          )
          .order("desc")
          .take(limit + 1 - upcoming.length);
  const entries = [...upcoming, ...earlier];
  const matches = await Promise.all(
    entries.slice(0, limit).map(async (entry) => {
      if (
        entry.tournamentId === target._id ||
        entry.entryStatus === "cancelled" ||
        entry.entryStatus === "rejected"
      )
        return;
      const other = await ctx.db.get("tournaments", entry.tournamentId);
      if (
        !other ||
        other.format === "registration only" ||
        other.pendingCleanup ||
        other.conventionId !== target.conventionId ||
        (other.lifecycle !== "registration" &&
          other.lifecycle !== "in_progress") ||
        !(await activeEntry(ctx, entry, other))
      )
        return;
      if (
        rosterLifecycle(target) === "in_progress" &&
        rosterLifecycle(other) === "in_progress"
      )
        return "both_live";
      if (other.startDate === target.startDate) return "same_start";
    }),
  );
  if (matches.includes("both_live")) return "both_live";
  if (matches.includes("same_start")) return "same_start";
  return entries.length > limit ? "incomplete" : undefined;
}

// Shared by the event page and personal invitation preview invalidation.
// The badge warning applies even if a private convention must stay unnamed.
// Registration and checkout enforce eligibility again at submission.
export async function eventConventionDetails(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  viewer: Doc<"users"> | null,
  purpose: "viewer" | "admission",
) {
  if (tournament.format === "registration only")
    return { convention: null, badgeGate: null };
  const parent =
    tournament.conventionId &&
    (await ctx.db.get("conventions", tournament.conventionId));
  if (!parent) return { convention: null, badgeGate: null };
  const user = viewer ?? (await currentUserOrNull(ctx));
  const participant = user && (await participantForUser(ctx, user._id));
  const badge = participant
    ? await badgeForParticipant(ctx, parent._id, participant._id)
    : null;
  const admission = await badgeChildEventAdmission(ctx, tournament, badge);
  // Waitlist promotion checks only the ticket gate. Never read or return
  // the candidate's personal schedule during a background admission.
  const visible =
    purpose === "viewer" &&
    (await conventionVisibleTo(ctx, parent, user?._id ?? null, badge));
  return {
    convention: visible
      ? {
          name: parent.name,
          publicCode: parent.publicCode,
          myBadgeCompsThisEvent: admission.compsThisEvent,
          scheduleWarning: participant
            ? await scheduleWarning(ctx, tournament, participant._id)
            : undefined,
        }
      : null,
    badgeGate: childEventBadgeGate(parent, badge, admission.coversThisEvent),
  };
}

// The participant shape of the comp check, for the approval verbs
// (model/roster.ts) that decide entries by participant rather than user.
export async function participantBadgeCompsChildEvent(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  participantId: Id<"participants">,
) {
  if (tournament.conventionId === undefined) {
    return false;
  }
  const badge = await badgeForParticipant(
    ctx,
    tournament.conventionId,
    participantId,
  );
  return (await badgeChildEventAdmission(ctx, tournament, badge))
    .compsThisEvent;
}

// Attach/detach rules. Both directions require organizer access to the
// convention (the adapter resolves it) and act only on children still in
// setup or registration: an event that has started or finished keeps
// whatever association it had, so history is never silently rewritten
// (TODO.md §4). Same-organization is structural — a convention can only
// ever hold its own organization's events.
export async function attachTournamentToConvention(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    tournament: Doc<"tournaments">;
    actor: Doc<"users">;
  },
) {
  if (args.tournament.organizationId !== args.convention.organizationId) {
    throw new Error("Tournament belongs to a different organization");
  }
  if (args.tournament.format === "registration only")
    throw userError("Registration-only events must stay standalone.");
  if (
    args.convention.lifecycle === "completed" ||
    args.convention.lifecycle === "cancelled"
  ) {
    throw userError("Convention is already over");
  }
  if (args.tournament.conventionId === args.convention._id) {
    return;
  }
  if (args.tournament.conventionId !== undefined) {
    throw userError("Tournament is already part of another convention");
  }
  if (
    args.tournament.lifecycle !== "setup" &&
    args.tournament.lifecycle !== "registration"
  ) {
    throw userError("Only events that have not started can join a convention");
  }
  // One convention, one clock. updateTournamentSetup and
  // updateConventionSetup keep the pair equal from here on.
  if (args.tournament.timeZone !== args.convention.timeZone) {
    throw userError(
      `Convention events use the convention's time zone, ${args.convention.timeZone}.`,
    );
  }
  await ctx.db.patch("tournaments", args.tournament._id, {
    conventionId: args.convention._id,
    updatedAt: Date.now(),
  });
  await logConventionAuditEvent(ctx, {
    conventionId: args.convention._id,
    actor: args.actor,
    actorRole: "organizer",
    event: {
      type: "tournament_attached",
      tournamentId: args.tournament._id,
      tournamentName: args.tournament.name,
    },
  });
}

export async function detachTournamentFromConvention(
  ctx: MutationCtx,
  args: {
    convention: Doc<"conventions">;
    tournament: Doc<"tournaments">;
    actor: Doc<"users">;
  },
) {
  if (args.tournament.conventionId !== args.convention._id) {
    throw userError("Tournament is not part of this convention");
  }
  if (
    args.tournament.lifecycle !== "setup" &&
    args.tournament.lifecycle !== "registration"
  ) {
    throw userError("Events that have started keep their convention history");
  }
  await ctx.db.patch("tournaments", args.tournament._id, {
    conventionId: undefined,
    updatedAt: Date.now(),
  });
  await logConventionAuditEvent(ctx, {
    conventionId: args.convention._id,
    actor: args.actor,
    actorRole: "organizer",
    event: {
      type: "tournament_detached",
      tournamentId: args.tournament._id,
      tournamentName: args.tournament.name,
    },
  });
}
