import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { forTournament, sourceFor } from "./access";

export async function retire(
  ctx: MutationCtx,
  production: Doc<"broadcastProductions">,
) {
  const source = await sourceFor(ctx, production);
  if (source) await ctx.db.delete(source._id);
  await ctx.db.patch(production._id, {
    sourceId: undefined,
    candidate: undefined,
    draft: { kind: "blank" },
    draftRevision: production.draftRevision + 1,
    controlledId: undefined,
    controlRevision: production.controlRevision + 1,
  });
}

// Called in the same transaction as the event change. A later restoration
// of public visibility or pairing access cannot reactivate an old URL.
export async function retireBroadcast(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const production = await forTournament(ctx, tournamentId);
  if (production?.sourceId) await retire(ctx, production);
}
