import { v } from "convex/values";

export const subject = {
  tournamentId: v.id("tournaments"),
  registrationId: v.id("tournamentRegistrations"),
};
export const facts = v.object({
  category: v.union(
    v.literal("game_play"),
    v.literal("procedure"),
    v.literal("conduct"),
    v.literal("other"),
  ),
  severity: v.union(
    v.literal("minor"),
    v.literal("major"),
    v.literal("severe"),
  ),
  infraction: v.string(),
  ruling: v.string(),
  remedy: v.optional(v.string()),
});
export const tableContext = v.object({
  matchId: v.id("tournamentMatches"),
  roundId: v.id("tournamentRounds"),
  roundNumber: v.number(),
  tableNumber: v.optional(v.number()),
});
export const outcome = v.union(
  v.object({ kind: v.literal("warning") }),
  v.object({
    kind: v.union(v.literal("forfeit"), v.literal("no_show"), v.literal("dq")),
    auditEventId: v.id("tournamentAuditEvents"),
    revisionId: v.union(v.id("matchResultRevisions"), v.null()),
    dqReason: v.optional(v.string()),
  }),
);
export const change = v.union(
  v.object({
    kind: v.literal("issued"),
    facts,
    context: v.optional(tableContext),
    outcome,
  }),
  v.object({ kind: v.literal("amended"), facts, reason: v.string() }),
  v.object({ kind: v.literal("voided"), reason: v.string() }),
);
export const issue = v.object({
  ...subject,
  facts,
  matchId: v.optional(v.id("tournamentMatches")),
});
export const correction = v.object({
  ...subject,
  previousId: v.id("conductEntries"),
  change: v.union(change.members[1], change.members[2]),
});
