import { gameWinsEntryError } from "@paper-pairings/shared/match-structure";
import type { Infer } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { officialResult } from "../../broadcastValues";
import type { Binding } from "./assignments";

export type Official = Infer<typeof officialResult>;

// The immutable result revision pins the score to the two reviewed
// registrations, regardless of submission order or subsequent camera swaps.
export async function resultFor(
  ctx: QueryCtx,
  match: Doc<"tournamentMatches">,
  binding: Binding,
  phase: Doc<"tournamentPhases">,
): Promise<Official | null> {
  const resultRevisionId = match.currentResultRevisionId;
  if (!resultRevisionId || match.matchStatus !== "completed") return null;
  const current = await ctx.db.get(resultRevisionId);
  if (
    !current ||
    current.tournamentMatchId !== match._id ||
    current.tournamentId !== match.tournamentId ||
    current.kind !== match.currentResultKind ||
    current.lines.length !== 2 ||
    current.kind === "bye"
  )
    return null;
  const a = current.lines.find(
    (row) => row.registrationId === binding.registrationA,
  );
  const b = current.lines.find(
    (row) => row.registrationId === binding.registrationB,
  );
  if (!a || !b) return null;
  if (current.kind !== "played") return { kind: "complete", resultRevisionId };
  if (
    a.gameWins !== b.gameLosses ||
    a.gameLosses !== b.gameWins ||
    a.gameDraws !== b.gameDraws ||
    gameWinsEntryError(phase.bestOf, a.gameWins, b.gameWins, a.gameDraws)
  )
    return null;
  return {
    kind: "played",
    resultRevisionId,
    winsA: a.gameWins,
    winsB: b.gameWins,
    draws: a.gameDraws,
  };
}
