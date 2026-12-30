import {
  applyTrackerAction,
  type TrackerAction,
} from "@paper-pairings/shared/live-game";
import { canRunBroadcast } from "@paper-pairings/shared/organizer-utils";
import { type Infer, v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { tournamentPhaseBestOfValidator } from "../validators";
import { currentUserOrNull, requireCurrentUser } from "./access";
import {
  broadcastTables,
  liveGameFor,
  organizationBroadcasts,
  requireBroadcast,
  trackerFor,
} from "./broadcasts";
import { userError } from "./errors";
import { assignedMatch } from "./featureTables";
import { publicPlayerName } from "./publicResults";

// The life tracker on the device at a feature table. It keeps counting without
// a connection, so its changes can arrive late, twice or after the match has
// moved on. They are numbered, and each number is handled once.

const SEEN_INTERVAL_MS = 45_000;

const nullableText = v.union(v.string(), v.null());

export const connectableValidator = v.array(
  v.object({
    broadcastId: v.id("broadcasts"),
    name: v.string(),
    organization: v.string(),
    event: nullableText,
    tables: v.array(
      v.object({
        featureTableId: v.id("featureTables"),
        label: v.string(),
        trackerId: v.union(v.id("tableTrackers"), v.null()),
      }),
    ),
  }),
);

// Every table the viewer may connect a device to. Empty for everyone else,
// which is what hides the menu item.
export async function connectableTables(
  ctx: QueryCtx,
): Promise<Infer<typeof connectableValidator>> {
  const user = await currentUserOrNull(ctx);
  if (!user) return [];
  const memberships = await ctx.db
    .query("organizationMemberships")
    .withIndex("by_userId_and_status", (q) =>
      q.eq("userId", user._id).eq("status", "active"),
    )
    .take(128);
  const rows = [];
  for (const { organizationId, role } of memberships) {
    if (!canRunBroadcast(role)) continue;
    const organization = await ctx.db.get("organizations", organizationId);
    if (organization?.status !== "active") continue;
    for (const broadcast of await organizationBroadcasts(ctx, organizationId)) {
      const tournament = broadcast.tournamentId
        ? await ctx.db.get("tournaments", broadcast.tournamentId)
        : null;
      const tables = [];
      for (const table of await broadcastTables(ctx, broadcast._id))
        tables.push({
          featureTableId: table._id,
          label: table.label,
          trackerId: (await trackerFor(ctx, table._id))?._id ?? null,
        });
      rows.push({
        broadcastId: broadcast._id,
        name: broadcast.name,
        organization: organization.name,
        event: tournament?.name ?? null,
        tables,
      });
    }
  }
  return rows;
}

// Names the device being replaced, so nobody takes a table over without having
// been told that it was in use.
export async function connectTracker(
  ctx: MutationCtx,
  featureTableId: Id<"featureTables">,
  replacing: Id<"tableTrackers"> | null,
) {
  const table = await ctx.db.get("featureTables", featureTableId);
  if (!table) throw userError("This feature table was deleted");
  await requireBroadcast(ctx, table.broadcastId);
  const current = await trackerFor(ctx, featureTableId);
  if ((current?._id ?? null) !== replacing)
    throw userError("The device at this table just changed. Try again.");
  if (current) await ctx.db.delete("tableTrackers", current._id);
  return await ctx.db.insert("tableTrackers", {
    featureTableId,
    lastSequence: 0,
    seenAt: Date.now(),
  });
}

// Null once another device took over or the broadcast was deleted.
async function openTracker(ctx: QueryCtx, trackerId: Id<"tableTrackers">) {
  // First, so a signed-out device is refused rather than told it was replaced.
  await requireCurrentUser(ctx);
  const tracker = await ctx.db.get("tableTrackers", trackerId);
  const table =
    tracker && (await ctx.db.get("featureTables", tracker.featureTableId));
  if (!table) return null;
  const broadcast = await requireBroadcast(ctx, table.broadcastId);
  return { broadcast, table, tracker };
}

export const trackerStateValidator = v.union(
  v.null(),
  v.object({
    lastSequence: v.number(),
    assignmentRevision: v.number(),
    // Null while the table has no match, or its match disappeared.
    match: v.union(
      v.null(),
      v.object({
        bestOf: tournamentPhaseBestOfValidator,
        gameNumber: v.number(),
        // Left, then right on camera.
        players: v.array(
          v.object({
            registrationId: v.id("tournamentRegistrations"),
            name: nullableText,
            life: v.number(),
            gamesWon: v.number(),
          }),
        ),
      }),
    ),
  }),
);

// The totals and the last change they include, read together. The device adds
// whatever it has not sent yet and shows the sum.
export async function trackerState(
  ctx: QueryCtx,
  trackerId: Id<"tableTrackers">,
): Promise<Infer<typeof trackerStateValidator>> {
  const open = await openTracker(ctx, trackerId);
  if (!open) return null;
  const { broadcast, table, tracker } = open;
  const assigned = await assignedMatch(ctx, broadcast, table);
  const game = assigned && (await liveGameFor(ctx, table._id));
  return {
    lastSequence: tracker.lastSequence,
    assignmentRevision: table.assignmentRevision,
    match: game && {
      bestOf: assigned.phase.bestOf,
      gameNumber: game.gameNumber,
      players: assigned.seats.map(({ display, player, registrationId }) => {
        const line = game.players.find(
          (row) => row.registrationId === registrationId,
        )!;
        return {
          registrationId,
          name: display.name || publicPlayerName(player.playerName),
          life: line.life,
          gamesWon: line.gamesWon,
        };
      }),
    },
  };
}

// Handles one numbered change. A repeat is ignored, and so is one for an
// earlier match or game. The number still moves on, so a late change cannot
// hold up the ones behind it.
export async function sendTrackerAction(
  ctx: MutationCtx,
  args: {
    trackerId: Id<"tableTrackers">;
    sequence: number;
    assignmentRevision: number;
    gameNumber: number;
    action: TrackerAction<Id<"tournamentRegistrations">>;
  },
) {
  const { action } = args;
  // No limit on size. The total has one, and a refused change would hold up
  // everything behind it.
  if (
    action.kind === "life" &&
    !action.changes.every(({ change }) => Number.isSafeInteger(change))
  )
    throw userError("Life changes by a whole number");
  const open = await openTracker(ctx, args.trackerId);
  if (!open) return;
  const { broadcast, table, tracker } = open;
  if (args.sequence <= tracker.lastSequence) return;
  if (args.sequence !== tracker.lastSequence + 1)
    throw new Error("An earlier change is missing");
  await ctx.db.patch("tableTrackers", tracker._id, {
    lastSequence: args.sequence,
    ...(seenIsOld(tracker.seenAt) && { seenAt: Date.now() }),
  });
  if (table.assignmentRevision !== args.assignmentRevision) return;
  const assigned = await assignedMatch(ctx, broadcast, table);
  const game = assigned && (await liveGameFor(ctx, table._id));
  const next =
    game &&
    applyTrackerAction(game, assigned.phase.bestOf, args.gameNumber, action);
  if (next)
    await ctx.db.patch("liveGames", game._id, {
      ...next,
      updatedAt: Date.now(),
    });
}

// The desk shows this, so it moves at most once a minute or so.
function seenIsOld(seenAt: number) {
  return Date.now() - seenAt >= SEEN_INTERVAL_MS;
}

export async function reportTracker(
  ctx: MutationCtx,
  trackerId: Id<"tableTrackers">,
) {
  const open = await openTracker(ctx, trackerId);
  if (open && seenIsOld(open.tracker.seenAt))
    await ctx.db.patch("tableTrackers", trackerId, { seenAt: Date.now() });
}

export async function disconnectTracker(
  ctx: MutationCtx,
  trackerId: Id<"tableTrackers">,
) {
  if (await openTracker(ctx, trackerId))
    await ctx.db.delete("tableTrackers", trackerId);
}

export async function broadcastTrackers(
  ctx: QueryCtx,
  broadcastId: Id<"broadcasts">,
) {
  const rows = [];
  for (const table of await broadcastTables(ctx, broadcastId)) {
    const tracker = await trackerFor(ctx, table._id);
    if (tracker)
      rows.push({ featureTableId: table._id, seenAt: tracker.seenAt });
  }
  return rows;
}
