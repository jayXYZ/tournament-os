import type { PaginationOptions } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { RegistrationFilter } from "../validators";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import { userError } from "./errors";
import {
  paginateRegistrationHistory,
  participantRegistrations,
  registrationForParticipant,
  registrationSearchTag,
} from "./registrations";
import type { TournamentAccess } from "./tournaments";

type Registration = Doc<"tournamentRegistrations">;

function favorites(
  ctx: QueryCtx,
  { tournament, user }: TournamentAccess,
  participantId?: Id<"participants">,
) {
  return ctx.db
    .query("organizerFavorites")
    .withIndex("by_organizationId_and_userId_and_participantId", (q) => {
      const mine = q
        .eq("organizationId", tournament.organizationId)
        .eq("userId", user._id);
      return participantId ? mine.eq("participantId", participantId) : mine;
    });
}

export async function setFavorite(
  ctx: MutationCtx,
  access: TournamentAccess,
  args: {
    registrationId: Registration["_id"];
    expectedParticipantId: Registration["participantId"];
    expectedMembershipId: Id<"organizationMemberships">;
    favorite: boolean;
  },
) {
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    args.registrationId,
  );
  // Both ids are stale-view guards only. Never take either side of the
  // relationship from a client, even when a guest still has the same seat.
  if (
    !registration ||
    registration.tournamentId !== access.tournament._id ||
    registration.participantId !== args.expectedParticipantId ||
    access.membership._id !== args.expectedMembershipId
  ) {
    throw userError(
      "The roster or your access changed. Refresh and try again.",
    );
  }
  const { participantId } = registration;
  const existing = await favorites(ctx, access, participantId).unique();
  if (args.favorite && !existing) {
    await ctx.db.insert("organizerFavorites", {
      organizationId: access.tournament.organizationId,
      userId: access.user._id,
      participantId,
    });
  } else if (!args.favorite && existing) {
    await ctx.db.delete("organizerFavorites", existing._id);
  }
}

export async function favoriteIds(
  ctx: QueryCtx,
  access: TournamentAccess,
  rows: Registration[],
) {
  const matches = await mapAsyncInBatches(
    rows,
    DATABASE_IO_BATCH_SIZE,
    async (row) =>
      (await favorites(ctx, access, row.participantId).unique())
        ? row._id
        : null,
  );
  return matches.filter((id) => id !== null);
}

// Round rows carry registration ids. Keep this join out of the match and
// standings read budgets. Usually the personal list is much smaller than
// the field. If it grows, switch to one exact lookup per confirmed seat.
export async function fieldFavorites(ctx: QueryCtx, access: TournamentAccess) {
  const small = await favorites(ctx, access).take(DATABASE_IO_BATCH_SIZE);
  const event = access.tournament._id;
  if (small.length === DATABASE_IO_BATCH_SIZE) {
    return favoriteIds(ctx, access, await participantRegistrations(ctx, event));
  }
  const seats = await Promise.all(
    small.map(({ participantId }) =>
      registrationForParticipant(ctx, event, participantId),
    ),
  );
  return seats.flatMap((row) =>
    row?.entryStatus === "confirmed" ? [row._id] : [],
  );
}

// Page the private index, not a capped set of search results. Each favorite
// has at most one registration here. Empty windows retain their native cursor.
export async function favoritePage(
  ctx: QueryCtx,
  access: TournamentAccess,
  args: {
    paginationOpts: PaginationOptions;
    search?: string;
    filter?: RegistrationFilter;
    payment?: Doc<"paymentOrders">["status"][];
  },
) {
  const event = access.tournament._id;
  const { filter, payment } = args;
  const { automaticWaitlist, onDemand } = access.tournament;
  // A queue or a line is ordered across page boundaries. Walk its entries
  // first so a favorite on a later page cannot jump an earlier one.
  const page =
    (automaticWaitlist && filter === "waitlisted") ||
    (onDemand && filter === "confirmed")
      ? await paginateRegistrationHistory(
          ctx,
          event,
          filter,
          access.tournament,
          args.paginationOpts,
          payment,
        )
      : await favorites(ctx, access).paginate(args.paginationOpts);
  const search = args.search?.trim();
  const tag = search && registrationSearchTag(search);
  const items: Array<Registration | Doc<"organizerFavorites">> = page.page;
  const rows = await mapAsyncInBatches(
    items,
    DATABASE_IO_BATCH_SIZE,
    async (item) => {
      const { participantId } = item;
      const ticket = "entryStatus" in item ? item : null;
      if (ticket && !(await favorites(ctx, access, participantId).unique()))
        return null;
      const row =
        search && !tag
          ? await ctx.db
              .query("tournamentRegistrations")
              .withSearchIndex("search_organizerLabel", (q) =>
                q
                  .search("organizerLabel", search)
                  .eq("tournamentId", event)
                  .eq("participantId", participantId),
              )
              .unique()
          : (ticket ??
            (await registrationForParticipant(ctx, event, participantId)));
      if (
        !row ||
        (tag &&
          (row.entryStatus !== "confirmed" ||
            row._id.slice(0, 8).toLowerCase() !== tag))
      )
        return null;
      if (
        payment?.length &&
        (!row.paymentStatus || !payment.includes(row.paymentStatus))
      )
        return null;
      if (filter === "awaiting_review")
        return row.entryStatus === "pending" && row.awaitingReview ? row : null;
      if (filter === "awaiting_check_in")
        return row.participationStatus === "active" && !row.attendance
          ? row
          : null;
      return !filter ||
        row.entryStatus === filter ||
        row.participationStatus === filter
        ? row
        : null;
    },
  );
  return { ...page, page: rows.filter((row) => row !== null) };
}
