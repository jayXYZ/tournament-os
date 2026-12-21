import type { Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { configurationVersion } from "../../broadcastValues";
import { enforceRateLimit } from "../../rateLimits";
import { mintUniqueCode } from "../codes";
import { userError } from "../errors";
import {
  currentProducer,
  forTournament,
  producer,
  sourceFor,
  type SourceArgs,
} from "./access";

type EventArgs = { tournamentId: Id<"tournaments"> };

export async function consoleView(ctx: QueryCtx, { tournamentId }: EventArgs) {
  const { canConfigure, unavailable, production, source } = await producer(
    ctx,
    tournamentId,
  );
  return {
    canConfigure,
    unavailable,
    configuration: production
      ? { productionId: production._id, generation: production.generation }
      : null,
    draftRevision: production?.draftRevision ?? 0,
    controlRevision: production?.controlRevision ?? 0,
    source: source
      ? {
          sourceId: source._id,
          sourceKey: source.sourceKey,
          programRevision: source.programRevision,
        }
      : null,
  };
}

async function issue(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  productionId: Id<"broadcastProductions">,
) {
  await enforceRateLimit(ctx, "broadcastSource");
  const sourceKey = await mintUniqueCode(
    32,
    async (key) =>
      !!(await ctx.db
        .query("broadcastSources")
        .withIndex("by_sourceKey", (q) => q.eq("sourceKey", key))
        .first()),
  );
  const sourceId = await ctx.db.insert("broadcastSources", {
    tournamentId,
    productionId,
    sourceKey,
    programRevision: 0,
    program: { kind: "blank" },
  });
  await ctx.db.patch(productionId, { sourceId });
  return { sourceId, programRevision: 0 };
}

export async function enable(
  ctx: MutationCtx,
  {
    tournamentId,
    expected,
  }: EventArgs & { expected: Infer<typeof configurationVersion> },
) {
  const { canConfigure, production, source, unavailable, archiveEpoch } =
    await producer(ctx, tournamentId);
  if (!canConfigure) throw new Error("Unauthorized");
  if (unavailable) throw userError(unavailable);
  if (
    source ||
    production?._id !== expected?.productionId ||
    production?.generation !== expected?.generation
  ) {
    throw userError("The broadcast setup changed. Review it before enabling.");
  }
  const values = {
    tournamentId,
    archiveEpoch,
    generation: (production?.generation ?? 0) + 1,
    draft: { kind: "blank" as const },
    draftRevision: (production?.draftRevision ?? 0) + 1,
    controlRevision: (production?.controlRevision ?? 0) + 1,
  };
  const productionId =
    production?._id ?? (await ctx.db.insert("broadcastProductions", values));
  if (production) {
    // An archive retires the old key without scanning the organization's events.
    const stale = await sourceFor(ctx, production);
    if (stale) await ctx.db.delete(stale._id);
    await ctx.db.replace(productionId, values);
  }
  return await issue(ctx, tournamentId, productionId);
}

export async function rotateSource(ctx: MutationCtx, args: SourceArgs) {
  const { canConfigure, production, source } = await currentProducer(ctx, args);
  if (!canConfigure) throw new Error("Unauthorized");
  const next = await issue(ctx, args.tournamentId, production._id);
  await ctx.db.delete(source._id);
  return next;
}

async function retire(
  ctx: MutationCtx,
  production: Doc<"broadcastProductions">,
) {
  const source = await sourceFor(ctx, production);
  if (source) await ctx.db.delete(source._id);
  await ctx.db.patch(production._id, {
    sourceId: undefined,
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

export async function disable(ctx: MutationCtx, args: SourceArgs) {
  const { canConfigure, production } = await currentProducer(ctx, args, true);
  if (!canConfigure) throw new Error("Unauthorized");
  await retire(ctx, production);
  return null;
}
