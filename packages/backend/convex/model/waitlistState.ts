import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// The queue's position and open offers (schema.ts waitlists). The rules that
// use them are in model/waitlist.ts. They sit here so that payments and
// conventions can read them without importing those rules.

type WaitlistState = Pick<
  Doc<"waitlists">,
  "lastTicket" | "closedThrough" | "openOffers" | "offerGeneration"
>;

const empty: WaitlistState = {
  lastTicket: 0,
  closedThrough: 0,
  openOffers: 0,
  offerGeneration: 0,
};

async function waitlistRow(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  return await ctx.db
    .query("waitlists")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

// An event without an automatic waitlist has no row, so none is looked up.
export async function waitlistState(
  ctx: QueryCtx,
  tournament: Pick<Doc<"tournaments">, "_id" | "automaticWaitlist">,
): Promise<WaitlistState> {
  const row = tournament.automaticWaitlist
    ? await waitlistRow(ctx, tournament._id)
    : null;
  return row ?? empty;
}

export async function changeWaitlist(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  change: (state: WaitlistState) => Partial<WaitlistState>,
) {
  const row = await waitlistRow(ctx, tournamentId);
  const state = row ?? empty;
  const changed = change(state);
  if (row) await ctx.db.patch("waitlists", row._id, changed);
  else await ctx.db.insert("waitlists", { tournamentId, ...empty, ...changed });
  return { ...state, ...changed };
}
