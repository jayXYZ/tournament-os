import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { canInviteMembers } from "../../validators";
import { userError } from "../errors";
import { resultsAudience } from "../publication";
import { requireOrganizerAccess } from "../tournaments";

export function unavailable(tournament: Doc<"tournaments">): string | null {
  if (tournament.pendingCleanup) return "Tournament cleanup is in progress.";
  if (tournament.format === "registration only")
    return "Registration-only events have no feature matches.";
  if (tournament.lifecycle === "setup")
    return "Publish the tournament before enabling coverage.";
  if (tournament.lifecycle === "cancelled")
    return "The tournament was cancelled.";
  if (tournament.visibility !== "public")
    return "Only public tournaments can broadcast.";
  // Never pass a viewer, an invitation, or a staff override to this check.
  if (!resultsAudience(tournament, false).pairings)
    return "Pairings are restricted to registered players.";
  return null;
}

export async function forTournament(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("broadcastProductions")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

export async function sourceFor(
  ctx: QueryCtx,
  production: Doc<"broadcastProductions">,
) {
  if (!production.sourceId) return null;
  const source = await ctx.db.get(production.sourceId);
  return source &&
    source.productionId === production._id &&
    source.tournamentId === production.tournamentId
    ? source
    : null;
}

export async function producer(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  const access = await requireOrganizerAccess(ctx, tournamentId);
  const organization = await ctx.db.get(access.tournament.organizationId);
  if (!organization || organization.status !== "active")
    throw new Error("Unauthorized");
  const production = access.tournament.pendingCleanup
    ? null
    : await forTournament(ctx, tournamentId);
  const archiveEpoch = organization.broadcastEpoch ?? 0;
  const source =
    production?.archiveEpoch === archiveEpoch
      ? await sourceFor(ctx, production)
      : null;
  return {
    ...access,
    organization,
    production,
    source,
    archiveEpoch,
    canConfigure: canInviteMembers(access.membership.role),
    unavailable: unavailable(access.tournament),
  };
}

export type SourceArgs = {
  tournamentId: Id<"tournaments">;
  sourceId: Id<"broadcastSources">;
};

export async function currentProducer(
  ctx: QueryCtx,
  args: SourceArgs,
  options: { emergency?: boolean; admin?: boolean } = {},
) {
  const access = await producer(ctx, args.tournamentId);
  if (options.admin && !access.canConfigure) throw new Error("Unauthorized");
  const { source, production } = access;
  if (!production || !source || source._id !== args.sourceId)
    throw userError(
      "The broadcast source changed. Refresh and review it again.",
    );
  if (!options.emergency && access.unavailable)
    throw userError(access.unavailable);
  return { ...access, production, source };
}
