import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { latestCompletedRound } from "./phases";

// Newest usually means current. A reopened snapshot or a deleted round's
// pending cleanup can put several invalid rows ahead of the current one.
// Seek the live round directly in that case, without walking the backlog.
export async function latestStandingsRowFor(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const latest = await ctx.db
    .query("roundStandings")
    .withIndex("by_playerId", (q) => q.eq("playerId", registrationId))
    .order("desc")
    .first();
  if (!latest) return undefined;
  const round = await ctx.db.get("tournamentRounds", latest.tournamentRoundId);
  if (round && !round.retainedStandings) return latest;
  const completed = await latestCompletedRound(ctx, latest.tournamentId);
  if (!completed) return undefined;
  return (
    (await ctx.db
      .query("roundStandings")
      .withIndex("by_tournamentRoundId_and_playerId", (q) =>
        q.eq("tournamentRoundId", completed._id).eq("playerId", registrationId),
      )
      .unique()) ?? undefined
  );
}
