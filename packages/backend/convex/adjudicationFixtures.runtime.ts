import type { FunctionArgs } from "convex/server";
import type { TestConvex } from "convex-test";
import type schema from "./schema";
import type { Id } from "./_generated/dataModel";
import { api } from "./_generated/api";
import { organizerIdentity, seedTournamentWithPlayers } from "./specHelpers";

const adjudication = api.tournaments.adjudication;
type Staff = Pick<TestConvex<typeof schema>, "query" | "mutation">;
type Decision = FunctionArgs<typeof adjudication.record>["decision"];

export async function reviewDecision(staff: Staff, decision: Decision) {
  const review = await staff.query(adjudication.preview, {
    target:
      decision.kind === "dq"
        ? { registrationId: decision.registrationId }
        : { matchId: decision.matchId },
  });
  return {
    decision,
    expectedReviewToken: review?.reviewToken ?? "unavailable",
  };
}

export async function adjudicate(staff: Staff, decision: Decision) {
  return staff.mutation(
    adjudication.record,
    await reviewDecision(staff, decision),
  );
}

export const BRACKET_ONLY = [
  {
    phaseOrder: 1,
    phaseType: "single_elimination" as const,
    phaseRoundMode: "dynamic" as const,
  },
];

export async function seedStartedTournament(
  t: TestConvex<typeof schema>,
  playerCount: number,
  phases?: Parameters<typeof seedTournamentWithPlayers>[1]["phases"],
) {
  const seeded = await seedTournamentWithPlayers(t, {
    name: "Adjudication Event",
    playerCount,
    phases,
    // Descending so equal records rank in player-number order, keeping the
    // round-one bye on the highest player number.
    tiebreak: "descending",
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.startTournament, {
      tournamentId: seeded.tournamentId,
    });
  return seeded;
}

// The current round's pairings as the organizer's board lists them.
export async function currentPairings(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  const organizer = t.withIdentity(organizerIdentity);
  const round = await organizer.query(api.tournaments.rounds.getCurrentRound, {
    tournamentId,
  });
  if (!round) {
    throw new Error("No current round in test setup");
  }
  return await organizer.query(api.tournaments.rounds.listRoundPairings, {
    roundId: round._id,
  });
}

// The current bracket round's pairings in seat order.
export async function currentBracket(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  return (await currentPairings(t, tournamentId)).sort(
    (left, right) =>
      (left.match.bracketSeat ?? 0) - (right.match.bracketSeat ?? 0),
  );
}

// The match document, its player rows, and its full revision history.
export async function matchState(
  t: TestConvex<typeof schema>,
  matchId: Id<"tournamentMatches">,
) {
  return await t.run(async (ctx) => ({
    match: await ctx.db.get("tournamentMatches", matchId),
    players: await ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_tournamentMatchId_and_playerId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .take(2),
    revisions: await ctx.db
      .query("matchResultRevisions")
      .withIndex("by_tournamentMatchId", (q) =>
        q.eq("tournamentMatchId", matchId),
      )
      .collect(),
  }));
}

export async function participationOf(
  t: TestConvex<typeof schema>,
  registrationId: Id<"tournamentRegistrations">,
) {
  return await t.run(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", registrationId))
        ?.participationStatus,
  );
}

export async function auditEvents(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  const page = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.auditLog.listAuditEvents, {
      tournamentId,
      paginationOpts: { numItems: 100, cursor: null },
    });
  return page.page;
}
