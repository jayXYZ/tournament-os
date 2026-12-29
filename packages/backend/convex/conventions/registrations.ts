import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "../model/access";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "../model/batching";
import {
  addGuestBadge as addGuestBadgeVerb,
  badgeForUser,
  cancelBadge,
  isConventionRegistrationOpen,
  registerBadge,
  removeBadge as removeBadgeVerb,
  requireBadge,
  requireConvention,
  requireConventionOrganizerAccess,
} from "../model/conventions";
import { userError } from "../model/errors";
import { ORGANIZER_LIST_PAGE_SIZE, clampPageSize } from "../model/pagination";
import {
  expectedCancellation,
  requireCancellationQuote,
  latestOrderForRegistration,
} from "../model/payments";
import { isGuestParticipant } from "../model/participants";
import { registrationOrganizerLabel } from "../model/registrations";
import {
  isPaidTicketType,
  requireTicketTypeForConvention,
} from "../model/ticketTypes";
import { ensureCurrentUser } from "../model/users";
import { enforceRateLimit } from "../rateLimits";
import { project, storedDoc } from "../model/views";
import { paymentOrderStatusValidator } from "../validators";

const managedBadge = storedDoc("conventionRegistrations").pick(
  "_id",
  "_creationTime",
  "conventionId",
  "participantId",
  "ticketTypeId",
  "entryStatus",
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
});

// The badge registration surface, mirroring tournaments/registrations.ts in
// miniature: badges have no approval flow, waitlist, or competitive state,
// so the roster machinery reduces to register / cancel / remove plus the
// organizer's name-only Guest enrollment and paginated roster reads.

async function badgeRows(
  ctx: QueryCtx,
  badges: Array<Doc<"conventionRegistrations">>,
) {
  // Ticket-type names for the roster: the rows map concurrently, so the
  // distinct types are prefetched up front (a page rarely spans more than
  // a handful) rather than cached lazily per row.
  const typeIds = [...new Set(badges.map((badge) => badge.ticketTypeId))];
  const typeNames = new Map(
    (
      await Promise.all(
        typeIds.map(
          async (typeId) => [typeId, await ctx.db.get(typeId)] as const,
        ),
      )
    ).map(([typeId, ticketType]) => [typeId, ticketType?.name ?? null]),
  );
  return await mapAsyncInBatches(
    badges,
    DATABASE_IO_BATCH_SIZE,
    async (badge) => {
      return {
        registration: project(managedBadge, badge),
        // Organizer-only roster: a badge whose account has no name is
        // labelled by its email, straight off the row's stamp.
        playerName: registrationOrganizerLabel(badge),
        isGuest: await isGuestParticipant(ctx, badge.participantId),
        ticketTypeName: typeNames.get(badge.ticketTypeId) ?? null,
        // A free badge simply has no orders; no per-event paid flag needed.
        // Nor has a Guest's: a paid ticket's fee is on the row instead
        // (organizerSettledFeeCents).
        paymentStatus:
          (await latestOrderForRegistration(ctx, badge._id))?.status ?? null,
      };
    },
  );
}

export const registerSelfForConvention = mutation({
  args: {
    conventionId: v.id("conventions"),
    ticketTypeId: v.id("conventionTicketTypes"),
  },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "registerSelf");
    const user = await ensureCurrentUser(ctx);
    const convention = await requireConvention(ctx, args.conventionId);
    const ticketType = await requireTicketTypeForConvention(
      ctx,
      convention,
      args.ticketTypeId,
    );
    const existing = await badgeForUser(ctx, args.conventionId, user._id);
    // A private convention takes no registrations off the public page; an
    // existing row is the standing re-admission (mirroring registerSelf,
    // minus invite codes — conventions have none in v1).
    if (
      !isConventionRegistrationOpen(convention) ||
      (convention.visibility === "private" && existing === null)
    ) {
      throw userError("Convention registration is not open");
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
  args: { conventionId: v.id("conventions"), expectedCancellation },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "cancelRegistration");
    const user = await ensureCurrentUser(ctx);
    const convention = await requireConvention(ctx, args.conventionId);
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    if (!badge) {
      throw userError("No active convention registration found");
    }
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
// tournament registration history.
export const listBadgePage = query({
  args: {
    conventionId: v.id("conventions"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(badgeRow),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const page = await ctx.db
      .query("conventionRegistrations")
      .withIndex("by_conventionId_and_createdAt", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .order("desc")
      .paginate({
        ...args.paginationOpts,
        numItems: clampPageSize(
          args.paginationOpts.numItems,
          ORGANIZER_LIST_PAGE_SIZE,
        ),
      });

    return {
      ...page,
      page: await badgeRows(ctx, page.page),
    };
  },
});

// Organizer roster search over the denormalized badge-holder label (the
// name, or the email of an account without one).
export const searchBadges = query({
  args: { conventionId: v.id("conventions"), search: v.string() },
  returns: v.array(badgeRow),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const matches = await ctx.db
      .query("conventionRegistrations")
      .withSearchIndex("search_organizerLabel", (q) =>
        q
          .search("organizerLabel", args.search)
          .eq("conventionId", args.conventionId),
      )
      .take(ORGANIZER_LIST_PAGE_SIZE);

    return await badgeRows(ctx, matches);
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
  args: { registrationId: v.id("conventionRegistrations") },
  returns: v.id("conventionRegistrations"),
  handler: async (ctx, args) => {
    const badge = await requireBadge(ctx, args.registrationId);
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      badge.conventionId,
    );
    await removeBadgeVerb(ctx, { convention, badge, actor: user });
    return args.registrationId;
  },
});
