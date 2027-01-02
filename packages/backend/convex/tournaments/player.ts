import { choices } from "../model/push";
import { playerAlerts, playerAlertsValidator } from "../model/playerAlerts";
import { reminderIsDue } from "../model/reminders";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import type { MutationCtx } from "../_generated/server";
import { requireCurrentUser } from "../model/access";
import { userError } from "../model/errors";
import { checkInSelf as checkIn } from "../model/attendance";
import { applyMatchResult } from "../model/matchResults";
import { missedSeat } from "../model/lineEntries";
import { mySeat, mySeatValidator } from "../model/mySeat";
import { requirePhase } from "../model/phases";
import { dropPlayer } from "../model/roster";
import { registrationForUser } from "../model/registrations";
import { matchLogForRegistration } from "../model/playerResults";
import {
  ownPlace,
  ownPlaceValidator,
  standingsForKey,
  standingsKey,
  publicStandingsValidator,
  publishedDecklistValidator,
} from "../model/publicResults";
import {
  opponentDecklist,
  opponentDecklistLink,
  playerViewWithRows,
  playerViewValidator,
} from "../model/playerView";
import {
  isPairingsVisibleToPlayers,
  matchPlayers,
  requireMatch,
  requireRegisteredPlayer,
  requireRound,
  requireCompetition,
  requireTournament,
} from "../model/tournaments";
import { currentUserOrNull } from "../model/access";
import { missedCheckInValidator } from "../validators";
import { enforceRateLimit } from "../rateLimits";
import { matchHistory } from "../model/views";

export const getMyCurrentMatch = query({
  // A new subscription on reconnect gets a fresh baseline even while
  // Convex still has the prior connection's match cached.
  args: {
    tournamentId: v.id("tournaments"),
    observation: v.optional(v.number()),
  },
  returns: playerViewValidator,
  handler: async (ctx, args) => {
    const { tournament, registration, user } = await requireRegisteredPlayer(
      ctx,
      args.tournamentId,
    );
    const { rows, ...view } = await playerViewWithRows(
      ctx,
      tournament,
      registration,
    );
    const { effective, configured, limits } = await choices(
      ctx,
      user._id,
      tournament._id,
    );
    // A first-time opt-in must observe an already-started clock silently.
    if (!configured && !limits && !rows?.round.clockStarted) return view;
    return {
      ...view,
      alerts: {
        inApp: effective.inApp,
        clockStarted: !!rows?.round.clockStarted,
        reminder:
          !!rows &&
          (await reminderIsDue(ctx, tournament, rows.match, registration._id)),
      },
    };
  },
});

// Every event the viewer is playing in, for alerts on any page of the website.
export const getMyAlerts = query({
  // As above: each connection takes its own baseline.
  args: { observation: v.optional(v.number()) },
  returns: playerAlertsValidator,
  handler: (ctx) => playerAlerts(ctx),
});

export const getOpponentDecklist = query({
  args: opponentDecklistLink.fields,
  returns: publishedDecklistValidator,
  handler: opponentDecklist,
});

export const getMyMatchHistory = query({
  args: { tournamentId: v.id("tournaments") },
  returns: matchHistory,
  handler: async (ctx, args) => {
    const { registration } = await requireRegisteredPlayer(
      ctx,
      args.tournamentId,
    );
    return await matchLogForRegistration(
      ctx,
      args.tournamentId,
      registration._id,
    );
  },
});

// How an entrant reads the public table when not everyone may: in a private or
// suspended event, or one with registered-only standings. Otherwise the apps
// share getPublicStandings. Null until a round is released.
export const getStandingsKey = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    v.null(),
    v.object({ key: v.string(), roundNumber: v.number() }),
  ),
  handler: async (ctx, args) => {
    const { tournament } = await requireRegisteredPlayer(
      ctx,
      args.tournamentId,
    );
    return await standingsKey(ctx, tournament);
  },
});

// The table that key opens, or null once the key is out of date. It must not
// read the viewer's identity: the key is the authorization, and every entrant
// shares one cached result.
export const getStandingsTable = query({
  args: { tournamentId: v.id("tournaments"), key: v.string() },
  returns: publicStandingsValidator,
  handler: (ctx, args) => standingsForKey(ctx, args.tournamentId, args.key),
});

// Which row of either table is the viewer's. Kept apart so that the table
// itself is the same for everyone.
export const getMyStanding = query({
  args: { tournamentId: v.id("tournaments") },
  returns: ownPlaceValidator,
  handler: async (ctx, args) => {
    const { tournament, registration } = await requireRegisteredPlayer(
      ctx,
      args.tournamentId,
    );
    return await ownPlace(ctx, tournament, registration._id);
  },
});

export const reportMyMatchResult = mutation({
  args: {
    matchId: v.id("tournamentMatches"),
    myGameWins: v.number(),
    opponentGameWins: v.number(),
    gameDraws: v.optional(v.number()),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "reportResult");
    const { match, round, myRow, opponentRow, user } =
      await requireMatchParticipant(ctx, args.matchId);
    await applyMatchResult(ctx, {
      match,
      phase: await requirePhase(ctx, match.tournamentPhaseId),
      round,
      players: [myRow, opponentRow],
      playerOneGameWins: args.myGameWins,
      playerTwoGameWins: args.opponentGameWins,
      gameDraws: args.gameDraws ?? 0,
      policy: {
        kind: "player",
        actor: user,
        reporterRegistrationId: myRow.playerId,
      },
    });
    return match._id;
  },
});

// The viewer's seat in a session from a line, read by the line's ID or the
// session's own.
export const getMySeat = query({
  args: { tournamentId: v.id("tournaments") },
  returns: mySeatValidator,
  handler: async (ctx, { tournamentId }) => {
    const user = await currentUserOrNull(ctx);
    const tournament = user && (await ctx.db.get("tournaments", tournamentId));
    return tournament ? await mySeat(ctx, tournament, user) : null;
  },
});

// Why the viewer no longer has one: they didn't check in. Read by either ID too.
export const getMissedCheckIn = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(v.null(), missedCheckInValidator),
  handler: async (ctx, { tournamentId }) => {
    const user = await currentUserOrNull(ctx);
    const tournament = user && (await ctx.db.get("tournaments", tournamentId));
    return tournament ? await missedSeat(ctx, tournament, user._id) : null;
  },
});

// Keeps the seat a line gave the player (CONTEXT.md "On-demand Event").
export const checkInSelf = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    await enforceRateLimit(ctx, "checkInSelf");
    const user = await requireCurrentUser(ctx);
    const tournament = await requireTournament(ctx, tournamentId);
    await checkIn(ctx, tournament, user);
    return null;
  },
});

export const dropSelf = mutation({
  args: { tournamentId: v.id("tournaments"), expectedDropToken: v.string() },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "dropSelf");
    const user = await requireCurrentUser(ctx);
    const tournament = await requireTournament(ctx, args.tournamentId);
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration) {
      throw userError("Active registration not found");
    }
    await dropPlayer(ctx, {
      tournament,
      registration,
      actor: user,
      actorRole: "player",
      expectedDropToken: args.expectedDropToken,
    });
    return registration._id;
  },
});

// Being one of the match's two players is the authorization — participation
// status is not checked, because a match can outlive it (a drop concedes the
// player's own unfinished match, but never touches a finished one).
async function requireMatchParticipant(
  ctx: MutationCtx,
  matchId: Id<"tournamentMatches">,
) {
  const user = await requireCurrentUser(ctx);
  const match = await requireMatch(ctx, matchId);
  // Participation is settled first, and as a plain Error: anyone else holding
  // a match id — unregistered or seated elsewhere — gets production's generic
  // failure, never the round or lifecycle state the refusals below describe.
  const registration = await registrationForUser(
    ctx,
    match.tournamentId,
    user._id,
  );
  const players = await matchPlayers(ctx, matchId);
  const myRow = registration
    ? players.find((player) => player.playerId === registration._id)
    : undefined;
  if (!myRow) {
    throw new Error("You are not part of this match");
  }

  const tournament = await requireTournament(ctx, match.tournamentId);
  requireCompetition(tournament);
  if (tournament.lifecycle !== "in_progress") {
    throw userError("Tournament is not in progress");
  }
  if (tournament.suspended) throw userError("This event is suspended");
  const round = await requireRound(ctx, match.tournamentRoundId);
  if (!isPairingsVisibleToPlayers(round)) {
    throw userError("Pairings have not been published");
  }
  if (players.length !== 2) {
    throw userError("Only two-player matches can be reported by players");
  }
  const opponentRow = players.find((player) => player._id !== myRow._id);
  if (!opponentRow) {
    throw new Error("Opponent not found for this match");
  }

  return { match, round, myRow, opponentRow, user };
}
