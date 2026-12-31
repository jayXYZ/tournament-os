import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { outcome, tableContext } from "../conductValues";
import { adjudicationArgs, applyAdjudication } from "./adjudication";
import { userError } from "./errors";

export const penalty = v.union(
  v.object({ apply: adjudicationArgs }),
  v.object({ auditEventId: v.id("tournamentAuditEvents") }),
  v.object({ revisionId: v.id("matchResultRevisions") }),
);
type Journal = Doc<"tournamentAuditEvents">;
type Entrant = Doc<"tournamentRegistrations">;
type Linked = {
  outcome: Infer<typeof outcome>;
  context?: Infer<typeof tableContext>;
};

export function decisionFor(
  event: Journal["event"],
  id: Entrant["_id"],
): "forfeit" | "no_show" | "dq" | null {
  switch (event.type) {
    case "match_forfeited":
      return event.player.registrationId === id ? "forfeit" : null;
    case "match_no_show":
      return event.players.some((p) => p.registrationId === id)
        ? "no_show"
        : null;
    case "player_disqualified":
      return event.player.registrationId === id ? "dq" : null;
    default:
      return null;
  }
}

function dqEvent(
  ctx: QueryCtx,
  id: Entrant["_id"],
  type: "player_disqualified" | "match_lost_to_disqualification",
) {
  return ctx.db
    .query("tournamentAuditEvents")
    .withIndex("by_event_player_registrationId_and_event_type", (q) =>
      q.eq("event.player.registrationId", id).eq("event.type", type),
    )
    .unique();
}

function mismatch() {
  return userError("Choose an award for this player and table.");
}

// Resolve every alias to one journal decision, including a DQ's optional
// automatic loss. A score correction or void never frees the original link.
async function existing(
  ctx: QueryCtx,
  entrant: Entrant,
  input: Exclude<Infer<typeof penalty>, { apply: unknown }>,
): Promise<Linked> {
  let row =
    "auditEventId" in input
      ? await ctx.db.get("tournamentAuditEvents", input.auditEventId)
      : await ctx.db
          .query("tournamentAuditEvents")
          .withIndex("by_event_revisionId", (q) =>
            q.eq("event.revisionId", input.revisionId),
          )
          .unique();
  if (
    row?.event.type === "match_lost_to_disqualification" &&
    row.event.player.registrationId === entrant._id &&
    row.tournamentId === entrant.tournamentId
  )
    row = await dqEvent(ctx, entrant._id, "player_disqualified");
  if (
    !row ||
    row.tournamentId !== entrant.tournamentId ||
    !decisionFor(row.event, entrant._id)
  )
    throw mismatch();
  const auditEventId = row._id;
  // Both absent entrants can have separate rulings for the same no-show.
  const linked = await ctx.db
    .query("conductEntries")
    .withIndex("by_change_outcome_auditEventId_and_registrationId", (q) =>
      q
        .eq("change.outcome.auditEventId", auditEventId)
        .eq("registrationId", entrant._id),
    )
    .first();
  if (linked) throw userError("That decision is already linked.");
  const event = row.event;
  if (event.type === "player_disqualified") {
    const loss = await dqEvent(
      ctx,
      entrant._id,
      "match_lost_to_disqualification",
    );
    if (
      loss &&
      (loss.tournamentId !== entrant.tournamentId ||
        loss.event.type !== "match_lost_to_disqualification" ||
        loss.event.matchId !== event.matchId)
    )
      throw mismatch();
    return {
      outcome: {
        kind: "dq",
        auditEventId,
        revisionId:
          loss?.event.type === "match_lost_to_disqualification"
            ? loss.event.revisionId
            : null,
      },
      context:
        event.table && event.matchId
          ? { ...event.table, matchId: event.matchId }
          : undefined,
    };
  }
  if (event.type !== "match_forfeited" && event.type !== "match_no_show")
    throw mismatch();
  const revision = await ctx.db.get("matchResultRevisions", event.revisionId);
  const match = await ctx.db.get("tournamentMatches", event.matchId);
  const kind = event.type === "match_forfeited" ? "forfeit" : "no_show";
  if (
    !match ||
    match.tournamentId !== entrant.tournamentId ||
    !revision ||
    revision.tournamentId !== entrant.tournamentId ||
    revision.tournamentMatchId !== event.matchId ||
    revision.kind !== kind ||
    !revision.lines.some(
      (l) => l.registrationId === entrant._id && l.outcome === "loss",
    )
  )
    throw mismatch();
  return {
    outcome: { kind, auditEventId, revisionId: revision._id },
    context: {
      matchId: match._id,
      roundId: match.tournamentRoundId,
      roundNumber: event.roundNumber,
      tableNumber: event.tableNumber ?? undefined,
    },
  };
}

export async function resolvePenalty(
  ctx: MutationCtx,
  entrant: Entrant,
  context: Linked["context"],
  input?: Infer<typeof penalty>,
): Promise<Linked> {
  if (!input) return { context, outcome: { kind: "warning" } };
  if (!("apply" in input)) {
    const result = await existing(ctx, entrant, input);
    if (context && context.matchId !== result.context?.matchId)
      throw mismatch();
    return result;
  }
  const { decision, expectedReviewToken } = input.apply;
  if (
    decision.kind === "no_show" ||
    decision.registrationId !== entrant._id ||
    (decision.kind === "forfeit" && decision.matchId !== context?.matchId)
  )
    throw mismatch();
  const dqReason = decision.kind === "dq" ? decision.reason.trim() : undefined;
  if (decision.kind === "dq" && (!dqReason || dqReason.length > 1000))
    throw userError("Enter a private reason of up to 1,000 characters.");
  // F9 journals its reason permanently. Keep the actual formal reason
  // exclusively in the expiring private revision.
  const saved = await applyAdjudication(ctx, {
    expectedReviewToken,
    decision:
      decision.kind === "dq"
        ? { ...decision, reason: "Formal disqualification" }
        : decision,
  });
  if (decision.kind === "dq") {
    const audit = await ctx.db.get("tournamentAuditEvents", saved.auditEventId);
    if (
      audit?.event.type !== "player_disqualified" ||
      (context && context.matchId !== audit.event.matchId)
    )
      throw mismatch();
    const { matchId, table } = audit.event;
    if (matchId && table) context = { ...table, matchId };
  }
  return { context, outcome: { kind: decision.kind, ...saved, dqReason } };
}
