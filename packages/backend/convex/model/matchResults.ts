import { recordFact } from "./outbox";
import { requiredGameWins } from "@paper-pairings/shared/match-structure";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { AuditActorRole } from "./auditLog";
import {
  auditMatchPlayerRefs,
  auditPlayerRef,
  auditResultLine,
  existingResultLines,
  logAuditEvent,
} from "./auditLog";
import { userError } from "./errors";
import { currentPhaseOrNull, requireValidMatchResult } from "./phases";
import {
  BYE_MATCH_POINTS,
  MATCH_WIN_POINTS,
  matchPointsForResult,
} from "./standings";
import {
  matchPlayers,
  playerMatchInRound,
  roundMatchesWithPlayers,
} from "./tournaments";

export function resultRevisionsForMatch(
  ctx: QueryCtx,
  matchId: Id<"tournamentMatches">,
) {
  return ctx.db
    .query("matchResultRevisions")
    .withIndex("by_tournamentMatchId", (q) =>
      q.eq("tournamentMatchId", matchId),
    );
}

// Rewind and manual unpairing reject entered results, so only a single
// automatic bye, concession or DQ loss can exist. Tournament deletion drains arbitrary
// correction histories in batches instead (model/deletion.ts).
export async function deleteResultRevisionsForMatch(
  ctx: MutationCtx,
  matchId: Id<"tournamentMatches">,
) {
  const revision = await resultRevisionsForMatch(ctx, matchId).unique();
  if (revision) {
    await ctx.db.delete("matchResultRevisions", revision._id);
  }
}

// Who is writing the result. Everything the entry points do differently hangs
// off this one choice: the match-status precondition, who the result is
// attributed to, and how (or whether) the audit log records it.
export type MatchResultPolicy =
  | { kind: "scorekeeper"; actor: Doc<"users"> }
  | {
      // Organizer entry: may overwrite an existing result — this is also the
      // resolution path when players disagree — and supersedes any player
      // self-report. The audit event preserves the result it replaced, and
      // the optional note records why the organizer changed it.
      kind: "organizer";
      actor: Doc<"users">;
      note?: string;
    }
  | {
      // Player self-report: only valid while the match has no result, and
      // stamps the reporter for provenance and dispute resolution.
      kind: "player";
      actor: Doc<"users">;
      reporterRegistrationId: Id<"tournamentRegistrations">;
    }
  | {
      // Seeded test simulation: silently skips matches that already have a
      // result. audit: "none" is a decision, not an oversight — simulated
      // results are not actions anyone took, so they stay out of the
      // tournament's audit trail.
      kind: "simulation";
      audit: "none";
    }
  | {
      // A drop conceding the player's own unfinished match (see CONTEXT.md
      // "Concession"): an Awarded Result, valid only while the match has no
      // result. The actor is whoever recorded the drop, so the role varies —
      // the player themself or an organizer.
      kind: "concession";
      actor: Doc<"users">;
      actorRole: AuditActorRole;
      concededBy: Doc<"tournamentRegistrations">;
    };

// The one writer for match results. Validates the result, computes match
// points and per-player outcomes, appends the immutable result revision,
// patches both pairing rows plus the match, and appends the audit event the
// policy calls for. Callers resolve which rows the result belongs to;
// everything from validation onward lives here.
export async function applyMatchResult(
  ctx: MutationCtx,
  args: {
    match: Doc<"tournamentMatches">;
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    // The match's pairing rows; playerOneGameWins belongs to players[0].
    players: Doc<"tournamentMatchPlayers">[];
    playerOneGameWins: number;
    playerTwoGameWins: number;
    // Drawn games are shared, so one count covers both players.
    gameDraws: number;
    policy: MatchResultPolicy;
  },
): Promise<"applied" | "skipped"> {
  const { match, phase, players, policy } = args;

  if (
    (policy.kind === "player" ||
      policy.kind === "concession" ||
      policy.kind === "scorekeeper") &&
    match.matchStatus !== "upcoming"
  ) {
    throw userError("Match already has a result");
  }
  if (policy.kind === "simulation" && match.matchStatus === "completed") {
    return "skipped";
  }
  if (players.length !== 2 || players[0].playerId === players[1].playerId) {
    throw new Error("Match result requires exactly two players");
  }
  requireValidMatchResult(
    phase,
    args.playerOneGameWins,
    args.playerTwoGameWins,
    args.gameDraws,
  );

  const [playerOne, playerTwo] = players;
  const [playerOnePoints, playerTwoPoints] = matchPointsForResult({
    playerOneGameWins: args.playerOneGameWins,
    playerTwoGameWins: args.playerTwoGameWins,
  });
  const now = Date.now();

  const outcomeOf = (points: number) =>
    points === 3
      ? ("win" as const)
      : points === 1
        ? ("draw" as const)
        : ("loss" as const);
  const kind =
    policy.kind === "concession"
      ? ("concession" as const)
      : ("played" as const);
  const result = {
    match,
    kind,
    seats: [
      {
        rowId: playerOne._id,
        line: {
          registrationId: playerOne.playerId,
          outcome: outcomeOf(playerOnePoints),
          matchPointsEarned: playerOnePoints,
          gameWins: args.playerOneGameWins,
          gameLosses: args.playerTwoGameWins,
          gameDraws: args.gameDraws,
        },
      },
      {
        rowId: playerTwo._id,
        line: {
          registrationId: playerTwo.playerId,
          outcome: outcomeOf(playerTwoPoints),
          matchPointsEarned: playerTwoPoints,
          gameWins: args.playerTwoGameWins,
          gameLosses: args.playerOneGameWins,
          gameDraws: args.gameDraws,
        },
      },
    ],
    now,
  };
  if (policy.kind === "simulation") {
    // Nobody's action (MatchResultPolicy): no actor on the revision and no
    // audit event, so no player label is resolved either.
    await recordCurrentResult(ctx, result);
    return "applied";
  }

  // The log's reference for each row, built once and shared by every line
  // the row appears in — the result an organizer replaced and the one
  // recorded.
  const [playerOneRef, playerTwoRef] = await auditMatchPlayerRefs(
    ctx,
    match,
    players,
  );
  // Captured before the patches below overwrite the rows: a non-null value
  // means an organizer edited an existing result, which the log must preserve.
  const previousResult =
    policy.kind === "organizer"
      ? existingResultLines(match, [
          { row: playerOne, player: playerOneRef },
          { row: playerTwo, player: playerTwoRef },
        ])
      : null;
  await recordCurrentResult(ctx, {
    ...result,
    actor: {
      actorUserId: policy.actor._id,
      actorRole: policy.kind === "concession" ? policy.actorRole : policy.kind,
    },
    ...(policy.kind === "organizer" && policy.note !== undefined
      ? { note: policy.note }
      : {}),
    // Only a player self-report carries a reporter; an organizer result
    // clears it, superseding the player report.
    reportedByRegistrationId:
      policy.kind === "player" ? policy.reporterRegistrationId : undefined,
  });

  const eventBase = {
    matchId: match._id,
    roundNumber: args.round.roundNumber,
    tableNumber: match.tableNumber ?? null,
    result: [
      auditResultLine(
        playerOneRef,
        args.playerOneGameWins,
        args.playerTwoGameWins,
        args.gameDraws,
      ),
      auditResultLine(
        playerTwoRef,
        args.playerTwoGameWins,
        args.playerOneGameWins,
        args.gameDraws,
      ),
    ],
  };
  await logAuditEvent(ctx, {
    tournamentId: match.tournamentId,
    actor: policy.actor,
    actorRole: policy.kind === "concession" ? policy.actorRole : policy.kind,
    event:
      policy.kind === "concession"
        ? {
            type: "match_conceded",
            ...eventBase,
            player: auditPlayerRef(policy.concededBy),
          }
        : policy.kind === "organizer" || policy.kind === "scorekeeper"
          ? { type: "match_result_recorded", ...eventBase, previousResult }
          : { type: "match_result_reported", ...eventBase },
  });
  return "applied";
}

// Award without play (CONTEXT.md "Forfeit", "No-Show", "Disqualification").
// Only a double no-show awards two losses and zero games. The explicit
// outcome on each line distinguishes that result from a draw. The caller
// handles participation in the same transaction.
export async function applyAwardedMatchLoss(
  ctx: MutationCtx,
  args: {
    match: Doc<"tournamentMatches">;
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    players: Doc<"tournamentMatchPlayers">[];
    kind: "forfeit" | "no_show" | "dq";
    // Registrations of the match taking the loss, resolved by the caller:
    // exactly one for a forfeit or a disqualification, one or both for a
    // no-show.
    losers: Doc<"tournamentRegistrations">[];
    actor: Doc<"users">;
    dropped: Id<"tournamentRegistrations">[];
  },
) {
  const { match, phase, players, losers } = args;
  if (players.length !== 2 || players[0].playerId === players[1].playerId) {
    throw new Error("Match result requires exactly two players");
  }
  const loserIds = new Set(losers.map((loser) => loser._id));
  if (
    (args.kind !== "no_show" && losers.length !== 1) ||
    (args.kind === "dq" &&
      (match.matchStatus !== "upcoming" || match.currentResultRevisionId)) ||
    loserIds.size === 0 ||
    loserIds.size !== losers.length ||
    !losers.every((loser) =>
      players.some((player) => player.playerId === loser._id),
    )
  ) {
    throw new Error("Awarded losses must name players of the match");
  }
  const doubleLoss = loserIds.size === 2;
  const required = requiredGameWins(phase.bestOf);
  const now = Date.now();

  const lineFor = (row: Doc<"tournamentMatchPlayers">): ResultLine => {
    const lost = loserIds.has(row.playerId);
    return {
      registrationId: row.playerId,
      outcome: lost ? "loss" : "win",
      matchPointsEarned: lost ? 0 : MATCH_WIN_POINTS,
      gameWins: lost ? 0 : required,
      gameLosses: lost && !doubleLoss ? required : 0,
      gameDraws: 0,
    };
  };
  const refs = await auditMatchPlayerRefs(ctx, match, players);
  const seats = players.map((row, index) => ({
    row,
    line: lineFor(row),
    ref: refs[index],
  }));
  // Captured before the write below overwrites the rows.
  const previousResult = existingResultLines(
    match,
    seats.map(({ row, ref }) => ({ row, player: ref })),
  );
  const revisionId = await recordCurrentResult(ctx, {
    match,
    kind: args.kind,
    seats: seats.map(({ row, line }) => ({ rowId: row._id, line })),
    actor: { actorUserId: args.actor._id, actorRole: "organizer" },

    // Supersedes any player self-report, like every organizer result.
    reportedByRegistrationId: undefined,
    now,
  });

  const eventBase = {
    matchId: match._id,
    revisionId,
    previousRevisionId: match.currentResultRevisionId ?? null,
    previousReporterId: match.reportedByRegistrationId ?? null,
    roundNumber: args.round.roundNumber,
    tableNumber: match.tableNumber ?? null,
    result: seats.map(({ line, ref }) =>
      auditResultLine(ref, line.gameWins, line.gameLosses, line.gameDraws),
    ),
  };
  const auditEventId = await logAuditEvent(ctx, {
    tournamentId: match.tournamentId,
    actor: args.actor,
    actorRole: "organizer",
    event:
      args.kind === "dq"
        ? {
            type: "match_lost_to_disqualification",
            ...eventBase,
            player: auditPlayerRef(losers[0]),
          }
        : args.kind === "forfeit"
          ? {
              type: "match_forfeited",
              ...eventBase,
              previousResult,
              player: auditPlayerRef(losers[0]),
            }
          : {
              type: "match_no_show",
              dropped: args.dropped,
              ...eventBase,
              previousResult,
              players: losers.map((loser) => auditPlayerRef(loser)),
            },
  });
  return { revisionId, auditEventId };
}

// One line of a result revision: a player's stored side of the outcome.
type ResultLine = Doc<"matchResultRevisions">["lines"][number];

// The one writer of a match's current result: the immutable revision plus
// every denormalized copy — the per-seat stats on the player rows (the hot
// read model for standings and pairings) and the match's completion with its
// currentResultRevisionId/currentResultKind pointer pair, which the schema
// requires written together. Both result writers (applyMatchResult and the
// pairing-time materializeAwardedByeMatch) funnel through here, so the
// pointer-pair invariant is structural rather than a convention upheld in
// two files.
async function recordCurrentResult(
  ctx: MutationCtx,
  args: {
    match: Pick<
      Doc<"tournamentMatches">,
      "_id" | "tournamentId" | "tournamentRoundId" | "currentResultRevisionId"
    >;
    kind: Doc<"matchResultRevisions">["kind"];
    // One entry per seat, pairing each player row with its revision line;
    // the revision stores the lines in this order.
    seats: Array<{ rowId: Id<"tournamentMatchPlayers">; line: ResultLine }>;
    // Absent for system-written revisions: byes at pairing time and seeded
    // test simulation.
    actor?: {
      actorUserId: Id<"users">;
      actorRole: AuditActorRole | "scorekeeper";
    };
    note?: string;
    reportedByRegistrationId?: Id<"tournamentRegistrations">;
    now: number;
  },
) {
  const revisionId = await ctx.db.insert("matchResultRevisions", {
    tournamentId: args.match.tournamentId,
    tournamentMatchId: args.match._id,
    kind: args.kind,
    lines: args.seats.map((seat) => seat.line),
    ...(args.actor ?? {}),
    ...(args.note !== undefined ? { note: args.note } : {}),
  });
  for (const { rowId, line } of args.seats) {
    await ctx.db.patch("tournamentMatchPlayers", rowId, {
      matchPointsEarned: line.matchPointsEarned,
      gameWins: line.gameWins,
      gameLosses: line.gameLosses,
      gameDraws: line.gameDraws,
      updatedAt: args.now,
    });
  }
  await ctx.db.patch("tournamentMatches", args.match._id, {
    matchStatus: "completed",
    // Every result retires a Ghost Match, including awards and corrections.
    tableEmpty: undefined,
    currentResultRevisionId: revisionId,
    currentResultKind: args.kind,
    reportedByRegistrationId: args.reportedByRegistrationId,
    updatedAt: args.now,
  });
  await recordFact(ctx, args.match.tournamentId, {
    kind: "result_recorded",
    roundId: args.match.tournamentRoundId,
    matchId: args.match._id,
    revisionId,
    previousRevisionId: args.match.currentResultRevisionId,
    resultKind: args.kind,
  });
  return revisionId;
}

// A Bye is an Awarded Result: the phase's required game wins to zero (2–0 in
// best-of-3), materialized whole at pairing time — the match, its single
// seat, and a system-awarded "bye" revision with no actor and deliberately
// no audit event (nobody took an action). One writer for both the Swiss bye
// and the bracket walkover, which ADR 0001 records as a Bye.
export async function materializeAwardedByeMatch(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    phase: Doc<"tournamentPhases">;
    roundId: Id<"tournamentRounds">;
    registration: Doc<"tournamentRegistrations">;
    // The bye's seat-pair position in a bracket round; absent for Swiss byes.
    bracketSeat?: number;
    now: number;
  },
) {
  const matchId = await ctx.db.insert("tournamentMatches", {
    tournamentId: args.tournament._id,
    tournamentPhaseId: args.phase._id,
    tournamentRoundId: args.roundId,
    tableNumber: undefined,
    bracketSeat: args.bracketSeat,
    matchStatus: "upcoming",
    updatedAt: args.now,
  });
  const rowId = await ctx.db.insert("tournamentMatchPlayers", {
    tournamentRoundId: args.roundId,
    tournamentMatchId: matchId,
    playerId: args.registration._id,
    playerName: args.registration.playerName,
    isBye: true,
    updatedAt: args.now,
  });
  // Inserted bare and completed by the shared tail, so the bye's result
  // facts have the same single writer as every reported result.
  await recordCurrentResult(ctx, {
    match: {
      _id: matchId,
      tournamentId: args.tournament._id,
      tournamentRoundId: args.roundId,
    },
    kind: "bye",
    seats: [
      {
        rowId,
        line: {
          registrationId: args.registration._id,
          outcome: "win",
          matchPointsEarned: BYE_MATCH_POINTS,
          gameWins: requiredGameWins(args.phase.bestOf),
          gameLosses: 0,
          gameDraws: 0,
        },
      },
    ],
    now: args.now,
  });
  return matchId;
}

// A player's side of a match's recorded result, read from the stored
// revision line — outcomes are stored rather than re-derived from game
// counts (see matchResultLineValidator) so awarded results and double
// losses stay faithful. Null while the match carries no result. Every
// surface that labels a result for a player (the Player View's match card,
// the match log) reads through here, so no two of them can disagree about
// what a revision says.
export async function storedOutcomeForPlayer(
  ctx: QueryCtx,
  match: Doc<"tournamentMatches">,
  registrationId: Id<"tournamentRegistrations">,
): Promise<ResultLine["outcome"] | null> {
  if (!match.currentResultRevisionId) {
    return null;
  }
  const revision = await ctx.db.get(
    "matchResultRevisions",
    match.currentResultRevisionId,
  );
  return (
    revision?.lines.find((line) => line.registrationId === registrationId)
      ?.outcome ?? null
  );
}

// Whether a drop by one of the match's players concedes it. The one
// statement of the Concession precondition: the drop mutations apply it and
// the Player View and organizer roster warn from it, so the warnings can
// never drift from what a drop will do. "upcoming" is the only concedeable
// state: byes complete at pairing time (the two-player check is their
// backstop), and a match with a result stands — including the concession an
// opponent's earlier drop already awarded. Pairings visibility is
// deliberately absent: a drop concedes the open round's match even before
// its pairings are published.
export function dropConcedesMatch(
  round: Pick<Doc<"tournamentRounds">, "roundStatus">,
  match: Pick<Doc<"tournamentMatches">, "matchStatus">,
  playerCount: number,
) {
  return (
    round.roundStatus === "in_progress" &&
    match.matchStatus === "upcoming" &&
    playerCount === 2
  );
}

// Resolve the target once, so review validation and the awarded result
// always use the very same pairing.
export async function unfinishedMatchForDrop(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
) {
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  if (!phase?.phaseCurrentRound) {
    return null;
  }
  const round = await ctx.db.get("tournamentRounds", phase.phaseCurrentRound);
  if (!round) {
    return null;
  }
  const found = await playerMatchInRound(ctx, registration._id, round._id);
  if (!found) {
    return null;
  }
  const players = await matchPlayers(ctx, found.match._id);
  if (!dropConcedesMatch(round, found.match, players.length)) {
    return null;
  }
  return { match: found.match, phase, round, players };
}

// A player dropping during their own unfinished match concedes it, so the
// opponent immediately wins an Awarded Result — the structure's required
// game wins to zero, with no per-tournament configuration. A match that
// already has a result is left alone: a finished match is reported before
// the drop, or fixed by organizer override afterwards. Both drop entry
// points (player self-drop, organizer drop) call this with the drop's actor.
export async function concedeUnfinishedMatchOnDrop(
  ctx: MutationCtx,
  args: {
    concession: NonNullable<Awaited<ReturnType<typeof unfinishedMatchForDrop>>>;
    registration: Doc<"tournamentRegistrations">;
    actor: Doc<"users">;
    actorRole: AuditActorRole;
  },
) {
  const { match, phase, round, players } = args.concession;
  const required = requiredGameWins(phase.bestOf);
  const concedesFirst = players[0].playerId === args.registration._id;
  await applyMatchResult(ctx, {
    match,
    phase,
    round,
    players,
    playerOneGameWins: concedesFirst ? 0 : required,
    playerTwoGameWins: concedesFirst ? required : 0,
    gameDraws: 0,
    policy: {
      kind: "concession",
      actor: args.actor,
      actorRole: args.actorRole,
      concededBy: args.registration,
    },
  });
}

// The registrations whose drop would concede a match right now: every seat
// in a concedeable match of the open round. Computed once per roster read so
// each row's drop action can carry the fact instead of the client hedging.
// A lone row reads only its own match, so a dialog open on one player does
// not re-run on every result reported in the round.
export async function registrationsConcededByDrop(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registrations: Array<Doc<"tournamentRegistrations">>,
): Promise<Map<Id<"tournamentRegistrations">, Id<"tournamentMatches">>> {
  const concedeable = new Map<
    Id<"tournamentRegistrations">,
    Id<"tournamentMatches">
  >();
  if (tournament.lifecycle !== "in_progress") {
    return concedeable;
  }
  if (registrations.length === 1) {
    const [registration] = registrations;
    const found = await unfinishedMatchForDrop(ctx, tournament, registration);
    if (found) concedeable.set(registration._id, found.match._id);
    return concedeable;
  }
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  if (!phase?.phaseCurrentRound) {
    return concedeable;
  }
  const round = await ctx.db.get("tournamentRounds", phase.phaseCurrentRound);
  if (!round || round.roundStatus !== "in_progress") {
    return concedeable;
  }
  for (const { match, players } of await roundMatchesWithPlayers(
    ctx,
    round._id,
  )) {
    if (dropConcedesMatch(round, match, players.length)) {
      for (const player of players) {
        concedeable.set(player.playerId, match._id);
      }
    }
  }
  return concedeable;
}
