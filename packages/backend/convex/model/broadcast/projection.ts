import type { QueryCtx } from "../../_generated/server";
import type { BroadcastGraphic } from "../../broadcastValues";
import { unavailable } from "./access";

const blank = { kind: "blank" } as const;

export async function source(
  ctx: QueryCtx,
  { sourceKey }: { sourceKey: string; nonce: string },
): Promise<BroadcastGraphic> {
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(sourceKey)) return blank;
  const rows = await ctx.db
    .query("broadcastSources")
    .withIndex("by_sourceKey", (q) => q.eq("sourceKey", sourceKey))
    .take(2);
  if (rows.length !== 1) return blank;
  const current = rows[0];
  const production = await ctx.db.get(current.productionId);
  if (
    !production ||
    production.sourceId !== current._id ||
    production.tournamentId !== current.tournamentId
  )
    return blank;
  const tournament = await ctx.db.get(current.tournamentId);
  if (!tournament || unavailable(tournament)) return blank;
  const org = await ctx.db.get(tournament.organizationId);
  if (
    !org ||
    org.status !== "active" ||
    (org.broadcastEpoch ?? 0) !== production.archiveEpoch
  )
    return blank;
  return current.program.kind === "test" ? { kind: "test" } : blank;
}
