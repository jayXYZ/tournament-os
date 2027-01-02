import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { currentUserOrNull, requireCurrentUser } from "../model/access";
import {
  applyForBadge,
  badgeReviewActions,
  filteredBadges,
} from "../model/badgeReview";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "../model/batching";
import {
  addGuestBadge as addGuestBadgeVerb,
  badgeForUser,
  cancelBadge,
  registerBadge,
  removeBadge as removeBadgeVerb,
  requireBadge,
  requireBadgeSelfEntry,
  requireConvention,
  requireConventionOrganizerAccess,
} from "../model/conventions";
import { userError } from "../model/errors";
import { ORGANIZER_LIST_PAGE_SIZE, clampPageSize } from "../model/pagination";
import {
  expectedCancellation,
  requireCancellationQuote,
  playerEntryOrder,
} from "../model/payments";
import { isGuestParticipant } from "../model/participants";
import { registrationOrganizerLabel } from "../model/registrations";
import {
  isPaidTicketType,
  requireTicketTypeForConvention,
} from "../model/ticketTypes";
import { ensureCurrentUser } from "../model/users";
import { requireRevision } from "../model/waitlist";
import { enforceRateLimit } from "../rateLimits";
import { project, storedDoc } from "../model/views";
import {
  badgeFilterValidator,
  paymentOrderStatusValidator,
} from "../validators";
import { hasSeats, spreadSeats } from "../model/seats";

const managedBadge = storedDoc("conventionRegistrations").pick(
  "_id",
  "_creationTime",
  "conventionId",
  "participantId",
  "ticketTypeId",
  "entryStatus",
  "awaitingReview",
  "admissionRevision",
  "playerName",
  "organizerLabel",
  "organizerSettledFeeCents",
  "createdAt",
  "updatedAt",
);
const myBadge = managedBadge.pick(
  "_id",
  "conventionId",
  "ticketTypeId",
  "entryStatus",
  "awaitingReview",
  "admissionRevision",
  "playerName",
  "createdAt",
);
const badgeRow = v.object({
  registration: managedBadge,
  playerName: v.optional(v.string()),
  // Tells an organizer's name-only Guest from an account of the same name.
  isGuest: v.boolean(),
  ticketTypeName: v.union(v.string(), v.null()),
  paymentStatus: v.union(paymentOrderStatusValidator, v.null()),
  // What each review action would do right now, or null when it is not
  // available (model/badgeReview.ts).
  approveEffect: v.union(
    v.literal("pending"),
    v.literal("waitlisted"),
    v.literal("rejected"),
    v.null(),
  ),
  approveSoldOut: v.boolean(),
  rejectEffect: v.union(
    v.literal("decline"),
    v.literal("remove"),
    v.literal("bar"),
    v.null(),
  ),
  waitlistEffect: v.union(v.literal("waitlist"), v.null()),
});

// The badge registration surface, mirroring tournaments/registrations.ts in
// miniature: badges have no competitive state, so the roster machinery
// reduces to register (or apply) / cancel / remove plus the organizer's
// name-only Guest enrollment and paginated roster reads. The organizer's
// decisions on applications are in conventions/badgeReview.ts.

async function badgeRows(
  ctx: QueryCtx,
  convention: Doc<"conventions">,
  badges: Array<Doc<"conventionRegistrations">>,
) {
  // Ticket types for the roster: the rows map concurrently, so the
  // distinct types are prefetched up front (a page rarely spans more than
  // a handful) rather than cached lazily per row.
  const typeIds = [...new Set(badges.map((badge) => badge.ticketTypeId))];
  const ticketTypes = new Map(
    await Promise.all(
      typeIds.map(async (typeId) => {
        const type = await ctx.db.get("conventionTicketTypes", typeId);
        return [
          typeId,
          type && { name: type.name, hasRoom: await hasSeats(ctx, type) },
        ] as const;
      }),
    ),
  );
  const hasRoom = await hasSeats(ctx, convention);
  return await mapAsyncInBatches(
    badges,
    DATABASE_IO_BATCH_SIZE,
    async (badge) => {
      const isGuest = await isGuestParticipant(ctx, badge.participantId);
      return {
        registration: project(managedBadge, badge),
        // Organizer-only roster: a badge whose account has no name is
        // labelled by its email, straight off the row's stamp.
        playerName: registrationOrganizerLabel(badge),
        isGuest,
        ticketTypeName: ticketTypes.get(badge.ticketTypeId)?.name ?? null,
        ...badgeReviewActions(
          convention,
          hasRoom && !!ticketTypes.get(badge.ticketTypeId)?.hasRoom,
          badge,
          isGuest,
        ),
        // A free badge simply has no orders; no per-event paid flag needed.
        // Nor has a Guest's: a paid ticket's fee is on the row instead
        // (organizerSettledFeeCents).
        // An undecided or waitlisted badge owes nothing, and a confirmed one
        // shows only the order that seated it: any other order belongs to an
        // earlier badge and would misread as payment for this one.
        paymentStatus:
          badge.awaitingReview || badge.entryStatus === "waitlisted"
            ? null
            : ((await playerEntryOrder(ctx, badge))?.status ?? null),
      };
    },
  );
}

export const registerSelfForConvention = mutation({
  args: {
    conventionId: v.id("conventions"),
    ticketTypeId: v.id("conventionTicketTypes"),
    inviteCode: v.optional(v.string()),
    // The badge the player was looking at, if it has ever been reviewed.
    expectedRevision: v.optional(v.string()),
  },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "registerSelf");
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
    requireRevision(existing, args.expectedRevision);
    // Under review a free and a paid ticket both start as an application;
    // approval confirms the first and asks for payment on the second.
    if (convention.registrationRequiresApproval) {
      return (await applyForBadge(ctx, { convention, ticketType, user }))._id;
    }
    // A paid ticket goes through the checkout action
    // (payments/checkout.ts createBadgeCheckout); the seat is only ever
    // taken by the payment webhook.
    if (isPaidTicketType(ticketType)) {
      throw userError(
        "This ticket has a fee — register through the payment checkout",
      );
    }
    const badge = await registerBadge(ctx, { convention, ticketType, user });
    return badge._id;
  },
});

export const cancelMyBadge = mutation({
  args: {
    conventionId: v.id("conventions"),
    expectedCancellation,
    // Withdrawing an application must not cancel the badge it just became.
    expectedRevision: v.optional(v.string()),
  },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "cancelRegistration");
    spreadSeats(ctx);
    const user = await requireCurrentUser(ctx);
    const convention = await requireConvention(ctx, args.conventionId);
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    if (!badge) {
      throw userError("No active convention registration found");
    }
    requireRevision(badge, args.expectedRevision);
    await requireCancellationQuote(
      ctx,
      { kind: "convention", event: convention },
      badge,
      args.expectedCancellation,
    );
    await cancelBadge(ctx, { convention, badge, actor: user });
    return badge._id;
  },
});

export const getMyBadge = query({
  args: { conventionId: v.id("conventions") },
  returns: v.union(myBadge, v.null()),
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    return badge && project(myBadge, badge);
  },
});

// The organizer's badge roster, newest first, cursor-paginated like the
// tournament registration history, or one filtered slice of it.
export const listBadgePage = query({
  args: {
    conventionId: v.id("conventions"),
    filter: v.optional(badgeFilterValidator),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(badgeRow),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const badges = args.filter
      ? filteredBadges(ctx, args.conventionId, args.filter)
      : ctx.db
          .query("conventionRegistrations")
          .withIndex("by_conventionId_and_createdAt", (q) =>
            q.eq("conventionId", args.conventionId),
          );
    const page = await badges.order("desc").paginate({
      ...args.paginationOpts,
      numItems: clampPageSize(
        args.paginationOpts.numItems,
        ORGANIZER_LIST_PAGE_SIZE,
      ),
    });

    return {
      ...page,
      page: await badgeRows(ctx, convention, page.page),
    };
  },
});

// Organizer roster search over the denormalized badge-holder label (the
// name, or the email of an account without one).
export const searchBadges = query({
  args: {
    conventionId: v.id("conventions"),
    search: v.string(),
    filter: v.optional(badgeFilterValidator),
  },
  returns: v.array(badgeRow),
  handler: async (ctx, args) => {
    const { filter } = args;
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const matches = await ctx.db
      .query("conventionRegistrations")
      .withSearchIndex("search_organizerLabel", (q) => {
        const scoped = q
          .search("organizerLabel", args.search)
          .eq("conventionId", args.conventionId);
        if (filter === undefined) return scoped;
        return filter === "awaiting_review"
          ? scoped.eq("entryStatus", "pending").eq("awaitingReview", true)
          : scoped.eq("entryStatus", filter);
      })
      .take(ORGANIZER_LIST_PAGE_SIZE);

    return await badgeRows(ctx, convention, matches);
  },
});

// "Add guest": the organizer admits a person to the convention by name alone,
// on a named ticket type (model/conventions.ts addGuestBadge). Shares the
// enrollment budget with the tournament's addGuest: each call mints a guest.
export const addGuestBadge = mutation({
  args: {
    conventionId: v.id("conventions"),
    ticketTypeId: v.id("conventionTicketTypes"),
    displayName: v.string(),
    // The ticket price the organizer reviewed, theirs to settle with the
    // guest. 0 for a free ticket.
    expectedFeeCents: v.number(),
  },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "enrollPlayer");
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const badge = await addGuestBadgeVerb(ctx, {
      convention,
      ticketType: await requireTicketTypeForConvention(
        ctx,
        convention,
        args.ticketTypeId,
      ),
      actor: user,
      displayName: args.displayName,
      expectedFeeCents: args.expectedFeeCents,
    });
    return badge._id;
  },
});

// The organizer removes a badge holder; always refunds in full with the
// organizer absorbing the processing fee (model/conventions.ts).
export const removeBadge = mutation({
  args: {
    registrationId: v.id("conventionRegistrations"),
    expectedRevision: v.optional(v.string()),
  },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    const badge = await requireBadge(ctx, args.registrationId);
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      badge.conventionId,
    );
    requireRevision(badge, args.expectedRevision);
    await removeBadgeVerb(ctx, { convention, badge, actor: user });
    return args.registrationId;
  },
});
