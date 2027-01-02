import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

import { latestCompletedRound } from "./phases";
import { standingFor } from "./standings";

// Newest usually means current. Retired snapshots awaiting deletion can put
// several invalid rows ahead of the current one. Seek the live round directly
// in that case, without walking the backlog.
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
  if (round?.standingsId === latest.snapshotId) return latest;
  const completed = await latestCompletedRound(ctx, latest.tournamentId);
  if (!completed) return undefined;
  return (await standingFor(ctx, completed, registrationId)) ?? undefined;
}
