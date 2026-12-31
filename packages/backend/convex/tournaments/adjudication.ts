import { v } from "convex/values";
import { query, mutation } from "../_generated/server";
import {
  adjudicationArgs,
  adjudicationTarget,
  applyAdjudication,
  previewAdjudication,
} from "../model/adjudication";
import {
  matchResultKindValidator,
  tournamentParticipationStatusValidator,
} from "../validators";

export const preview = query({
  args: { target: adjudicationTarget },
  returns: v.union(
    v.null(),
    v.object({
      reviewToken: v.string(),
      roundNumber: v.union(v.number(), v.null()),
      tableNumber: v.union(v.number(), v.null()),
      requiredWins: v.number(),
      held: v.boolean(),
      bracket: v.boolean(),
      bracketFinal: v.boolean(),
      players: v.array(
        v.object({
          registrationId: v.id("tournamentRegistrations"),
          name: v.string(),
          status: tournamentParticipationStatusValidator,
          wins: v.number(),
          losses: v.number(),
          draws: v.number(),
        }),
      ),
      kind: v.union(matchResultKindValidator, v.null()),
      reporter: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { target }) => previewAdjudication(ctx, target),
});

export const record = mutation({
  args: adjudicationArgs.fields,
  returns: v.object({
    auditEventId: v.id("tournamentAuditEvents"),
    revisionId: v.union(v.id("matchResultRevisions"), v.null()),
  }),
  handler: applyAdjudication,
});
