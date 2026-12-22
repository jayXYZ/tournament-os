import type { PaginationOptions } from "convex/server";
import { clampPageSize, requirePageSize } from "../pagination";
import { recordDecision } from "./audit";
import { controlStatus } from "./control";
import { retire } from "./retirement";
import type { Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { configurationVersion } from "../../broadcastValues";
import {
  assignmentView,
  resolveAssignment,
  candidateView,
  roundForPicker,
} from "./assignments";
import { deskGraphic } from "./projection";
import { enforceRateLimit } from "../../rateLimits";
import { mintUniqueCode } from "../codes";
import { userError } from "../errors";
import {
  currentProducer,
  producer,
  sourceFor,
  type SourceArgs,
} from "./access";

type EventArgs = { tournamentId: Id<"tournaments"> };

export async function consoleView(
  ctx: QueryCtx,
  { tournamentId }: EventArgs & { nonce?: string },
) {
  const access = await producer(ctx, tournamentId);
  const {
    canConfigure,
    unavailable,
    production,
    source,
    tournament,
    organization,
  } = access;
  const empty = {
    choice: { kind: "blank" as const },
    graphic: { kind: "blank" as const },
    issue: null,
    assignment: null,
  };
  const scope =
    source && production && !unavailable
      ? { tournament, organization, production }
      : null;
  return {
    logoId: scope ? organization.profileImageStorageId : undefined,
    round: scope ? await roundForPicker(ctx, tournament) : null,
    candidate: scope
      ? await candidateView(ctx, tournament, scope.production.candidate)
      : null,
    preview: scope
      ? await deskGraphic(ctx, scope, scope.production.draft)
      : empty,
    program:
      scope && source ? await deskGraphic(ctx, scope, source.program) : empty,
    canConfigure,
    unavailable,
    configuration: production
      ? { productionId: production._id, generation: production.generation }
      : null,
    draftRevision: production?.draftRevision ?? 0,
    controlRevision: production?.controlRevision ?? 0,
    control:
      source && production
        ? await controlStatus(ctx, tournament, production)
        : null,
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
  const { user, canConfigure, production, source, unavailable, archiveEpoch } =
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
    candidateRevision: (production?.candidateRevision ?? 0) + 1,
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
  const issued = await issue(ctx, tournamentId, productionId);
  await recordDecision(ctx, user, tournamentId, "enabled");
  return issued;
}

export async function rotateSource(ctx: MutationCtx, args: SourceArgs) {
  const { user, production, source } = await currentProducer(ctx, args, {
    admin: true,
  });
  const next = await issue(ctx, args.tournamentId, production._id);
  await ctx.db.delete(source._id);
  await recordDecision(ctx, user, args.tournamentId, "rotated");
  return next;
}

export async function disable(ctx: MutationCtx, args: SourceArgs) {
  const { user, production } = await currentProducer(ctx, args, {
    admin: true,
    emergency: true,
  });
  await retire(ctx, production, user);
  return null;
}

// Load earlier selections only on request. The live desk and OBS never
// subscribe to an entire event's history just to show a score.
export async function reviewedTables(
  ctx: QueryCtx,
  {
    tournamentId,
    paginationOpts,
  }: EventArgs & { paginationOpts: PaginationOptions },
) {
  const { tournament, production, source, unavailable } = await producer(
    ctx,
    tournamentId,
  );
  requirePageSize(paginationOpts.numItems, 12);
  if (!production || unavailable || !source)
    return { page: [], isDone: true, continueCursor: "" };
  const result = await ctx.db
    .query("broadcastAssignments")
    .withIndex("by_productionId_and_generation", (q) =>
      q
        .eq("productionId", production._id)
        .eq("generation", production.generation),
    )
    .order("desc")
    // Subscriptions can span more rows than numItems when an end cursor
    // is supplied. Bound the subsequent per-assignment pairing checks too.
    .paginate({
      ...paginationOpts,
      maximumRowsRead: clampPageSize(paginationOpts.maximumRowsRead ?? 24, 24),
    });
  const tables = await Promise.all(
    result.page.map(async (row) => {
      const bound = await resolveAssignment(
        ctx,
        tournament,
        production,
        row._id,
      );
      return bound ? assignmentView(bound) : null;
    }),
  );
  return { ...result, page: tables.filter((row) => row !== null) };
}
