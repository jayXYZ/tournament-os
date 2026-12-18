import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

// Only the current, reopened round can have an invalid snapshot. Its rows
// are removed on recompletion or when the round itself is rewound.
export async function latestStandingsRowFor(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const [latest, prior] = await ctx.db
    .query("roundStandings")
    .withIndex("by_playerId", (q) => q.eq("playerId", registrationId))
    .order("desc")
    .take(2);
  if (!latest) return undefined;
  return (await ctx.db.get(latest.tournamentRoundId))?.retainedStandings
    ? prior
    : latest;
}
