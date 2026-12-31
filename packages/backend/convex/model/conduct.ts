import type { PaginationOptions } from "convex/server";
import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { type correction, type facts, type issue } from "../conductValues";
import { auditUserLabel, logAuditEvent } from "./auditLog";
import { resolvePenalty, type penalty, decisionFor } from "./conductOutcomes";
import { cutoff } from "./conductRetention";
import { userError } from "./errors";
import { requireCurrentPhase } from "./phases";
import { requirePageSize } from "./pagination";
import {
  requireCompetition,
  requireOrganizerAccess,
  type TournamentAccess,
} from "./tournaments";

type Target = Pick<Doc<"conductSubjects">, "tournamentId" | "registrationId">;
type Access = TournamentAccess & { entrant: Doc<"tournamentRegistrations"> };

// A rewind can reopen registration and allow cancellation. Keep the
// original event's records correctable, without making an unconfirmed
// application a way to look up a participant's other tournaments.
async function requireSubject(
  ctx: MutationCtx,
  args: Target,
  scope: "confirmed" | "eventHistory" = "confirmed",
): Promise<Access> {
  const access = await requireOrganizerAccess(ctx, args.tournamentId);
  requireCompetition(access.tournament);
  const entrant = await ctx.db.get(
    "tournamentRegistrations",
    args.registrationId,
  );
  if (
    !entrant ||
    entrant.tournamentId !== args.tournamentId ||
    (scope === "confirmed" && entrant.entryStatus !== "confirmed")
  ) {
    throw new Error("Invalid entrant");
  }
  const expiresAt = await cutoff(ctx, access.tournament);
  if (expiresAt !== null && expiresAt <= Date.now())
    throw userError("Conduct history is no longer available.");
  return { ...access, entrant };
}

function clean(value: string, limit: number) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > limit)
    throw userError("Check the required fields and length limits.");
  return trimmed;
}

function validate(input: Infer<typeof facts>) {
  return {
    ...input,
    infraction: clean(input.infraction, 300),
    ruling: clean(input.ruling, 1500),
    remedy: input.remedy?.trim() ? clean(input.remedy, 1000) : undefined,
  };
}

async function table(
  ctx: QueryCtx,
  { tournament, entrant }: Access,
  matchId: Id<"tournamentMatches">,
) {
  const phase = await requireCurrentPhase(ctx, tournament._id);
  const match = await ctx.db.get("tournamentMatches", matchId);
  const round =
    match && (await ctx.db.get("tournamentRounds", match.tournamentRoundId));
  const seat = await ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_tournamentMatchId_and_playerId", (q) =>
      q.eq("tournamentMatchId", matchId).eq("playerId", entrant._id),
    )
    .unique();
  if (
    !match ||
    match.tournamentId !== tournament._id ||
    !round ||
    round.tournamentId !== tournament._id ||
    round.tournamentPhaseId !== match.tournamentPhaseId ||
    phase._id !== match.tournamentPhaseId ||
    phase.phaseCurrentRound !== round._id ||
    round.roundStatus !== "in_progress" ||
    !seat ||
    match.matchStatus === "cancelled"
  ) {
    throw userError("Check the current table and player.");
  }
  return {
    matchId,
    roundId: round._id,
    roundNumber: round.roundNumber,
    tableNumber: match.tableNumber,
  };
}

async function append(
  ctx: MutationCtx,
  { tournament, user, entrant }: Access,
  change: Doc<"conductEntries">["change"],
  previous?: Doc<"conductEntries">,
) {
  const tournamentId = tournament._id;
  const entryId = await ctx.db.insert("conductEntries", {
    tournamentId,
    registrationId: entrant._id,
    actorUserId: user._id,
    actorName: auditUserLabel(user),
    change,
    previousId: previous?._id,
    originalId: previous?.originalId ?? previous?._id,
  });
  await logAuditEvent(ctx, {
    tournamentId,
    actor: user,
    actorRole: "organizer",
    event: { type: "conduct_updated", entryId },
  });
  return entryId;
}

export async function record(
  ctx: MutationCtx,
  args: Infer<typeof issue> & { penalty?: Infer<typeof penalty> },
) {
  const access = await requireSubject(ctx, args);
  const { tournament, entrant } = access;
  if (tournament.lifecycle !== "in_progress")
    throw userError("New rulings require a tournament in progress.");
  const context = args.matchId
    ? await table(ctx, access, args.matchId)
    : undefined;
  const resolved = await resolvePenalty(ctx, entrant, context, args.penalty);
  const existing = await ctx.db
    .query("conductSubjects")
    .withIndex("by_registrationId", (q) => q.eq("registrationId", entrant._id))
    .unique();
  if (!existing)
    await ctx.db.insert("conductSubjects", {
      tournamentId: tournament._id,
      organizationId: tournament.organizationId,
      registrationId: entrant._id,
      participantId: entrant.participantId,
    });
  return await append(ctx, access, {
    kind: "issued",
    facts: validate(args.facts),
    ...resolved,
  });
}

function successor(ctx: QueryCtx, id: Id<"conductEntries">) {
  return ctx.db
    .query("conductEntries")
    .withIndex("by_previousId", (q) => q.eq("previousId", id))
    .unique();
}

export async function correct(
  ctx: MutationCtx,
  args: Infer<typeof correction>,
) {
  const access = await requireSubject(ctx, args, "eventHistory");
  const previous = await ctx.db.get("conductEntries", args.previousId);
  if (
    !previous ||
    previous.registrationId !== args.registrationId ||
    previous.tournamentId !== args.tournamentId ||
    previous.change.kind === "voided" ||
    (await successor(ctx, previous._id))
  ) {
    throw userError("Reload history and choose the latest active ruling.");
  }
  const reason = clean(args.change.reason, 500);
  return await append(
    ctx,
    access,
    args.change.kind === "voided"
      ? { kind: "voided", reason }
      : { kind: "amended", facts: validate(args.change.facts), reason },
    previous,
  );
}

async function audit(
  ctx: MutationCtx,
  { tournament, user, entrant }: Access,
  scope: Doc<"conductAccess">["scope"],
) {
  await ctx.db.insert("conductAccess", {
    actorUserId: user._id,
    organizationId: tournament.organizationId,
    tournamentId: tournament._id,
    registrationId: entrant._id,
    participantId: entrant.participantId,
    scope,
  });
}

// A reactive end cursor can expand a page beyond numItems. These are
// explicit, one-shot reads, so accept forward cursors only.
function checkPage(options: PaginationOptions) {
  requirePageSize(options.numItems, 10);
  if (options.endCursor != null || !Number.isInteger(options.numItems))
    throw new Error("Invalid history page");
}

export async function directory(
  ctx: MutationCtx,
  args: Target & { paginationOpts: PaginationOptions },
) {
  checkPage(args.paginationOpts);
  const access = await requireSubject(ctx, args);
  const { tournament, entrant } = access;
  await audit(ctx, access, "directory");
  const result = await ctx.db
    .query("conductSubjects")
    .withIndex("by_organizationId_and_participantId", (q) =>
      q
        .eq("organizationId", tournament.organizationId)
        .eq("participantId", entrant.participantId),
    )
    .order("desc")
    .paginate(args.paginationOpts);
  const page = [];
  for (const row of result.page) {
    if (row.tournamentId === tournament._id) continue;
    const source = await ctx.db.get("tournaments", row.tournamentId);
    if (!source || source.organizationId !== tournament.organizationId)
      continue;
    const registration = await ctx.db.get(
      "tournamentRegistrations",
      row.registrationId,
    );
    if (
      registration?.participantId !== entrant.participantId ||
      registration.tournamentId !== source._id
    )
      continue;
    const expiresAt = await cutoff(ctx, source);
    if (expiresAt !== null && expiresAt <= Date.now()) continue;
    page.push({
      tournamentId: source._id,
      registrationId: row.registrationId,
      name: source.name,
      startDate: source.startDate,
      expiresAt,
    });
  }
  return { ...result, page };
}

export async function history(
  ctx: MutationCtx,
  args: Target & { prior?: Target; paginationOpts: PaginationOptions },
) {
  checkPage(args.paginationOpts);
  const current = await requireSubject(
    ctx,
    args,
    args.prior ? "confirmed" : "eventHistory",
  );
  const access = args.prior
    ? await requireSubject(ctx, args.prior, "eventHistory")
    : current;
  if (
    current.entrant.participantId !== access.entrant.participantId ||
    current.tournament.organizationId !== access.tournament.organizationId
  )
    throw new Error("Invalid subject");
  await audit(ctx, access, args.prior ? "prior" : "current");
  const result = await ctx.db
    .query("conductEntries")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", access.entrant._id),
    )
    .order("desc")
    .paginate(args.paginationOpts);
  const page = await Promise.all(
    result.page.map(async (row) => {
      const original = row.originalId
        ? await ctx.db.get("conductEntries", row.originalId)
        : row;
      if (
        original?.change.kind !== "issued" ||
        original.registrationId !== access.entrant._id ||
        original.tournamentId !== access.tournament._id ||
        row.tournamentId !== access.tournament._id
      )
        throw new Error("Invalid ruling");
      const next = await successor(ctx, row._id);
      const { context, outcome } = original.change;
      const round =
        context && (await ctx.db.get("tournamentRounds", context.roundId));
      const match =
        context && (await ctx.db.get("tournamentMatches", context.matchId));
      return {
        id: row._id,
        at: row._creationTime,
        actor: row.actorName,
        originalId: original._id,
        change: row.change,
        supersededBy: next?._id,
        context,
        outcome,
        corrected:
          outcome.kind !== "warning" &&
          !!outcome.revisionId &&
          !!match &&
          match.currentResultRevisionId !== outcome.revisionId,
        rewound: !!context && !round,
        tableRemoved: !!round && !match,
      };
    }),
  );
  return { ...result, page };
}

// An explicit scan of the existing competitive journal. No conduct rows,
// notes or access records are read to populate the picker.
export async function awards(
  ctx: MutationCtx,
  args: Target & { paginationOpts: PaginationOptions },
) {
  requirePageSize(args.paginationOpts.numItems, 50);
  if (args.paginationOpts.endCursor != null) throw new Error("Invalid page");
  const { entrant, tournament } = await requireSubject(ctx, args);
  const result = await ctx.db
    .query("tournamentAuditEvents")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournament._id))
    .order("desc")
    .paginate(args.paginationOpts);
  const page = [];
  for (const row of result.page) {
    const { event } = row;
    const kind = decisionFor(event, entrant._id);
    if (!kind) continue;
    const table =
      event.type === "player_disqualified"
        ? event.table
        : "roundNumber" in event && "tableNumber" in event
          ? event
          : undefined;
    page.push({
      auditEventId: row._id,
      at: row._creationTime,
      actor: row.actorName,
      kind,
      roundNumber: table?.roundNumber,
      tableNumber: table?.tableNumber ?? undefined,
      matchId: "matchId" in event ? (event.matchId ?? undefined) : undefined,
    });
  }
  return { ...result, page };
}
