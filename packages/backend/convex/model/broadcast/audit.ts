import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAuditEvent, type TournamentAuditEvent } from "../auditLog";

type Action = Extract<
  TournamentAuditEvent,
  { type: "broadcast_changed" }
>["action"];

// The journal describes production decisions without recording OBS credentials,
// writer tokens, private links, score taps, or a player's consent details.
export async function recordDecision(
  ctx: MutationCtx,
  actor: Doc<"users">,
  tournamentId: Id<"tournaments">,
  action: Action,
  assignment?: Doc<"broadcastAssignments"> | null,
) {
  const target = assignment?.tournamentId === tournamentId ? assignment : null;
  const round = target ? await ctx.db.get(target.roundId) : null;
  await logAuditEvent(ctx, {
    tournamentId,
    actor,
    actorRole: "organizer",
    event: {
      type: "broadcast_changed",
      action,
      ...(target
        ? {
            roundId: target.roundId,
            tableNumber: target.table,
            roundName:
              round?.tournamentId === tournamentId
                ? round.roundName
                : undefined,
          }
        : {}),
    },
  });
}
