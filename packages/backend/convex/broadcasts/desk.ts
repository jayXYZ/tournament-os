import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import {
  clearTable,
  requireBroadcast,
  requireBroadcastPermission,
  setCommentators as saveCommentators,
} from "../model/broadcasts";
import * as manual from "../model/manualEvent";
import * as screens from "../model/broadcastScreens";
import * as tables from "../model/featureTables";
import { broadcastTrackers } from "../model/tableTrackers";
import { requireTournament } from "../model/tournaments";
import {
  broadcastCommentatorValidator,
  manualClockActionValidator,
  manualEventValidator,
  playerDisplayChangesValidator,
  tablePlayerIdValidator,
} from "../validators";

// The desk that runs one broadcast.

export const get = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: tables.deskValidator,
  handler: async (ctx, { broadcastId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    return await tables.broadcastDesk(ctx, broadcast);
  },
});

export const matchChoices = query({
  args: { tournamentId: v.id("tournaments") },
  returns: tables.matchChoicesValidator,
  handler: async (ctx, { tournamentId }) => {
    const tournament = await requireTournament(ctx, tournamentId);
    await requireBroadcastPermission(ctx, tournament.organizationId);
    return await tables.matchChoices(ctx, tournamentId);
  },
});

// Separate from `get`, so a tracker reporting in does not run all of that again.
export const trackers = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: v.array(
    v.object({ featureTableId: v.id("featureTables"), seenAt: v.number() }),
  ),
  handler: async (ctx, { broadcastId }) => {
    await requireBroadcast(ctx, broadcastId);
    return await broadcastTrackers(ctx, broadcastId);
  },
});

// Separate from `get` too, so a life tap does not read the standings again.
export const listScreens = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: screens.deskScreensValidator,
  handler: async (ctx, { broadcastId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    return await screens.deskScreens(ctx, broadcast);
  },
});

const screenArgs = {
  outputId: v.id("broadcastOutputs"),
  tournamentId: v.id("tournaments"),
};

export const setPage = mutation({
  args: { ...screenArgs, page: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await screens.setPage(ctx, args);
    return null;
  },
});

export const setTimedPages = mutation({
  args: { ...screenArgs, pages: v.number(), seconds: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await screens.setTimedPages(ctx, args);
    return null;
  },
});

export const setShowDecks = mutation({
  args: { ...screenArgs, showDecks: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await screens.setShowDecks(ctx, args);
    return null;
  },
});

export const setCommentators = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    tournamentId: v.union(v.id("tournaments"), v.null()),
    commentators: v.array(broadcastCommentatorValidator),
  },
  returns: v.null(),
  handler: async (ctx, { broadcastId, commentators, tournamentId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    await saveCommentators(ctx, broadcast, tournamentId, commentators);
    return null;
  },
});

export const setManualEvent = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    ...manualEventValidator.omit("timer").partial().fields,
  },
  returns: v.null(),
  handler: async (ctx, { broadcastId, ...event }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    await manual.setManualEvent(ctx, broadcast, event);
    return null;
  },
});

export const changeManualClock = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    action: manualClockActionValidator,
  },
  returns: v.null(),
  handler: async (ctx, { action, broadcastId }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    await manual.changeManualClock(ctx, broadcast, action);
    return null;
  },
});

const tableArgs = {
  featureTableId: v.id("featureTables"),
  assignmentRevision: v.number(),
};
const gameArgs = { ...tableArgs, gameNumber: v.number() };

export const assign = mutation({
  args: {
    ...tableArgs,
    matchId: v.id("tournamentMatches"),
    leftRegistrationId: v.id("tournamentRegistrations"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.assignMatch(ctx, args);
    return null;
  },
});

export const enterMatch = mutation({
  args: {
    ...tableArgs,
    players: v.array(
      v.object({ name: v.string(), deck: v.string(), record: v.string() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.enterMatch(ctx, args);
    return null;
  },
});

export const clear = mutation({
  args: tableArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { table } = await tables.requireTable(
      ctx,
      args.featureTableId,
      args.assignmentRevision,
    );
    await clearTable(ctx, table);
    return null;
  },
});

export const setLeftPlayer = mutation({
  args: { ...tableArgs, registrationId: tablePlayerIdValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.setLeftPlayer(ctx, args);
    return null;
  },
});

export const setPlayerDisplay = mutation({
  args: {
    ...tableArgs,
    registrationId: tablePlayerIdValidator,
    changes: playerDisplayChangesValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.setPlayerDisplay(ctx, args);
    return null;
  },
});

export const changeLife = mutation({
  args: {
    ...gameArgs,
    registrationId: tablePlayerIdValidator,
    change: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.changeLife(ctx, args);
    return null;
  },
});

export const setGamesWon = mutation({
  args: {
    ...gameArgs,
    registrationId: tablePlayerIdValidator,
    gamesWon: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.setGamesWon(ctx, args);
    return null;
  },
});

export const finishGame = mutation({
  args: {
    ...gameArgs,
    winner: v.union(tablePlayerIdValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await tables.finishGame(ctx, args);
    return null;
  },
});
