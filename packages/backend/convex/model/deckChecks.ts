import { v, type Infer } from "convex/values";
import { cardNameKey } from "@paper-pairings/shared/decklist";
import { companionFlag } from "@paper-pairings/shared/decklist-coverage";
import { catalogFor } from "../cardCatalog";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { decklistExceptionValidator } from "../validators";
import { organizerPlayerName } from "./nameStamps";
import { canOpenWorkspace } from "./access";
import {
  decklistForRegistration,
  projectedBoards,
  submittedDecklist,
} from "./decklists";
import { listsOutdated } from "./draft";
import { UserError, userError } from "./errors";
import { phasesInOrder } from "./phases";
import {
  matchPlayers,
  requirePublishedCurrentRound,
  tableRegistrations,
} from "./tournaments";

// listRoundPairings and the recheck both use matchPlayers' registration index order.
export const deckCheckPairing = v.object({
  matchId: v.id("tournamentMatches"),
  roundId: v.id("tournamentRounds"),
  tableNumber: v.number(),
  registrationIds: v.array(v.id("tournamentRegistrations")),
});

export const expectedDeckCheck = deckCheckPairing.extend({
  revisions: v.array(v.number()),
});

export const deckCheckView = v.object({
  collecting: v.boolean(),
  // Players have drafted again since lists were collected, so none is sent.
  outdated: v.boolean(),
  players: v.array(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      playerName: v.optional(v.string()),
      revision: v.number(),
      exception: v.optional(decklistExceptionValidator),
      list: v.union(
        v.null(),
        submittedDecklist
          .pick("maindeck", "sideboard", "corrected", "companion")
          .extend({
            companionInfo: v.optional(
              v.object({
                updatedAt: v.number(),
                delayed: v.optional(v.boolean()),
                lacksAbility: v.boolean(),
                restriction: v.optional(v.string()),
              }),
            ),
          }),
      ),
    }),
  ),
});

// The timer already resolves the published round and the seats. Reuse those
// reads and check both registrations in the same transaction as the grant.
export async function checkDeckPairing(
  ctx: QueryCtx,
  match: Doc<"tournamentMatches">,
  round: Doc<"tournamentRounds">,
  players: Doc<"tournamentMatchPlayers">[],
  expected: Infer<typeof deckCheckPairing> & { revisions?: number[] },
) {
  if (
    match._id !== expected.matchId ||
    round._id !== expected.roundId ||
    match.tournamentRoundId !== round._id ||
    match.tournamentPhaseId !== round.tournamentPhaseId ||
    match.tableNumber !== expected.tableNumber ||
    match.matchStatus === "completed" ||
    match.matchStatus === "cancelled" ||
    expected.registrationIds.length !== 2 ||
    players.some((p, i) => p.playerId !== expected.registrationIds[i])
  )
    throw userError("The pairing changed. Reopen the deck check.");
  const entries = await tableRegistrations(ctx, match, players);
  const revisions = expected.revisions;
  if (
    revisions &&
    (revisions.length !== 2 ||
      entries.some((r, i) => (r.decklistRevision ?? 0) !== revisions[i]))
  ) {
    throw userError("A decklist changed. Review both lists again.");
  }
  return entries;
}

// Only read the bucket for the declared card. An unavailable catalog or an
// unrecognized name must never hide the declaration or the other seat.
async function companionInfo(ctx: QueryCtx, name: string) {
  const catalog = await catalogFor(ctx, [], name);
  if (!catalog) return undefined;
  const card = catalog.cards.get(cardNameKey(name));
  return {
    updatedAt: catalog.updatedAt,
    delayed: catalog.delayed,
    lacksAbility: !!card && companionFlag(card) === "-",
    restriction: card?.[4],
  };
}

export async function getDeckCheck(
  ctx: QueryCtx,
  pairing: Infer<typeof deckCheckPairing>,
) {
  const match = await ctx.db.get("tournamentMatches", pairing.matchId);
  if (!match) return null;
  const tournament = await ctx.db.get("tournaments", match.tournamentId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    !(await canOpenWorkspace(ctx, tournament.organizationId))
  )
    return null;

  // A reactive read can outlive the round or its pairing.
  try {
    const round = await requirePublishedCurrentRound(ctx, tournament);
    const seats = await matchPlayers(ctx, match._id);
    const entries = await checkDeckPairing(ctx, match, round, seats, pairing);
    const phases = await phasesInOrder(ctx, tournament._id);
    const phase = phases.find(({ _id }) => _id === match.tournamentPhaseId);
    const outdated = !!phase && listsOutdated(phases, phase);
    const players = await Promise.all(
      entries.map(async (entry, i) => {
        const list = await decklistForRegistration(ctx, entry._id);
        if (
          list?._id !== entry.decklistId ||
          (list && list.tournamentId !== tournament._id)
        ) {
          throw new Error(
            "The submitted list no longer matches this registration.",
          );
        }
        return {
          registrationId: entry._id,
          playerName: organizerPlayerName(entry, seats[i].playerName),
          revision: entry.decklistRevision ?? 0,
          exception: entry.decklistException,
          list: outdated
            ? null
            : list && {
                ...projectedBoards(list),
                corrected: list.corrected,
                companion: list.companion,
                companionInfo: list.companion
                  ? await companionInfo(ctx, list.companion)
                  : undefined,
              },
        };
      }),
    );
    return { collecting: tournament.decklistRequired, outdated, players };
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
}
