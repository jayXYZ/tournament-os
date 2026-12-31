import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { staffAccess } from "./eventStaff";
import { userError } from "./errors";
import { applyMatchResult } from "./matchResults";
import {
  currentPhaseOrNull,
  phaseAllowsMatchDraws,
  requirePhase,
} from "./phases";
import { publicPlayerName } from "./publicResults";
import { setMatchTimeExtension, timeExtensionRevision } from "./timer";
import {
  isPairingsVisibleToPlayers,
  matchPlayers,
  requirePublishedCurrentRound,
  roundMatchesWithPlayers,
  tableRegistrations,
} from "./tournaments";

// A form is for these exact seats in this publication. Rewind can reuse
// the round and match ids. A cleared extension can look like no grant.
async function version(
  link: string,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  match: Doc<"tournamentMatches">,
  players: Doc<"tournamentMatchPlayers">[],
) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      link,
      match._id,
      tournament.progressionRevision,
      round.pairingRevision,
      round.pairingsPublishedAt,
      match.tableNumber,
      timeExtensionRevision(match),
      match.tableStatusRevision,
      players.map((p) => [p._id, publicPlayerName(p.playerName)]),
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

function canGrant(match: Doc<"tournamentMatches">) {
  return !match.timeExtension && timeExtensionRevision(match) === 0;
}

// Visiting scorekeepers have only the player-facing labels. Never guess
// seat order or disclose a roster tag to distinguish identical names.
function distinctNames(players: Doc<"tournamentMatchPlayers">[]) {
  const names = players.map((p) =>
    publicPlayerName(p.playerName)
      ?.normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase(),
  );
  return Boolean(names[0] && names[1] && names[0] !== names[1]);
}

export async function board(ctx: QueryCtx, { link }: { link: string }) {
  const access = await staffAccess(ctx, link);
  if (!access) return null;
  const { tournament, role } = access;
  const summary = { name: tournament.name, role };
  const waiting = { ...summary, round: null };
  if (tournament.lifecycle !== "in_progress") return waiting;
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  const round =
    phase?.phaseCurrentRound &&
    (await ctx.db.get("tournamentRounds", phase.phaseCurrentRound));
  if (
    !round ||
    round.tournamentId !== tournament._id ||
    round.tournamentPhaseId !== phase._id ||
    round.roundStatus !== "in_progress" ||
    !isPairingsVisibleToPlayers(round)
  )
    return waiting;
  const rows = await roundMatchesWithPlayers(ctx, round._id);
  const tables = await Promise.all(
    rows.map(async ({ match, players }) => {
      if (
        match.tournamentId !== tournament._id ||
        match.tournamentPhaseId !== phase._id ||
        match.tableNumber === undefined ||
        players.length !== 2 ||
        players.some((p) => p.isBye)
      )
        return null;
      const played = match.currentResultKind === "played";
      const pending =
        match.matchStatus === "upcoming" && !match.currentResultRevisionId;
      return {
        table: match.tableNumber,
        players: players.map((p) => ({
          name: publicPlayerName(p.playerName)?.trim() || "Unnamed player",
          wins: played ? p.gameWins : undefined,
        })),
        draws: played ? (players[0].gameDraws ?? 0) : undefined,
        pending,
        minutes: (match.timeExtension?.extensionMs ?? 0) / 60_000,
        edit:
          pending &&
          ((role === "scorekeeper" && distinctNames(players)) ||
            (role === "judge" && canGrant(match)))
            ? {
                matchId: match._id,
                expected: await version(
                  link,
                  tournament,
                  round,
                  match,
                  players,
                ),
              }
            : null,
      };
    }),
  );
  return {
    ...summary,
    round: {
      name: round.roundName,
      bestOf: phase.bestOf,
      allowDraws: phaseAllowsMatchDraws(phase),
      tables: tables.filter((table) => table !== null),
    },
  };
}

type Edit = {
  link: string;
  matchId: Id<"tournamentMatches">;
  expected: string;
};

async function editable(
  ctx: MutationCtx,
  args: Edit,
  role: "judge" | "scorekeeper",
) {
  const access = await staffAccess(ctx, args.link);
  if (!access || access.role !== role) throw new Error("Unauthorized");
  const { tournament, user } = access;
  const round = await requirePublishedCurrentRound(ctx, tournament);
  const match = await ctx.db.get("tournamentMatches", args.matchId);
  if (
    !match ||
    match.tournamentId !== tournament._id ||
    match.tournamentPhaseId !== round.tournamentPhaseId ||
    match.tournamentRoundId !== round._id ||
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId ||
    match.currentResultKind
  )
    throw userError("This table is no longer awaiting a result.");
  const players = await matchPlayers(ctx, match._id);
  if (role === "scorekeeper" && !distinctNames(players))
    throw userError(
      "Ask an organizer to identify the players and record this score.",
    );
  if (
    (await version(args.link, tournament, round, match, players)) !==
    args.expected
  )
    throw userError("The table changed. Review the pairing again.");
  await tableRegistrations(ctx, match, players);
  return { user, tournament, round, match, players };
}

export async function grantTime(
  ctx: MutationCtx,
  args: Edit & { minutes: number; reason: string },
) {
  const { user, tournament, match } = await editable(ctx, args, "judge");
  if (!canGrant(match))
    throw userError("Ask an organizer to change an existing extension.");
  if (!args.reason.trim()) throw userError("Enter a reason for the extension.");
  await setMatchTimeExtension(
    ctx,
    { user, tournament, actorRole: "judge" },
    match,
    { minutes: args.minutes, reason: args.reason },
  );
  return null;
}

export async function recordScore(
  ctx: MutationCtx,
  args: Edit & { first: number; second: number; draws: number },
) {
  const { user, round, match, players } = await editable(
    ctx,
    args,
    "scorekeeper",
  );
  await applyMatchResult(ctx, {
    match,
    players,
    round,
    phase: await requirePhase(ctx, round.tournamentPhaseId),
    playerOneGameWins: args.first,
    playerTwoGameWins: args.second,
    gameDraws: args.draws,
    policy: { kind: "scorekeeper", actor: user },
  });
  return null;
}
