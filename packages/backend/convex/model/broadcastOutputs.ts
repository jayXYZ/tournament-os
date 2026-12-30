import { extendRoundTimer } from "@paper-pairings/shared/timer-utils";
import { type Infer, v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  broadcastPaletteValidator,
  tournamentPhaseBestOfValidator,
} from "../validators";
import { connectionFor } from "./broadcasts";
import { featureMatch } from "./featureTables";
import { isMatchFinished } from "./timer";

// What an OBS browser source receives. Each kind has its own query and its own
// small object, built field by field: no document ids, no account data. The
// caller has no account, only the output's secret code.

// Below a minute, the interval a page reports at, so an honest page always
// lands. Anything faster is dropped before it writes.
const CONNECTION_INTERVAL_MS = 45_000;

type OutputKind = Doc<"broadcastOutputs">["content"]["kind"];
type OutputOf<K extends OutputKind> = Doc<"broadcastOutputs"> & {
  content: Extract<Doc<"broadcastOutputs">["content"], { kind: K }>;
};

// Null alike for an unknown, replaced or mismatched code and an archived
// organization, so a guess learns nothing.
async function openOutput<K extends OutputKind>(
  ctx: QueryCtx,
  code: string,
  kind: K,
) {
  const output = await ctx.db
    .query("broadcastOutputs")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();
  if (!output || output.content.kind !== kind) return null;
  const broadcast = await ctx.db.get("broadcasts", output.broadcastId);
  const organization =
    broadcast && (await ctx.db.get("organizations", broadcast.organizationId));
  if (!broadcast || organization?.status !== "active") return null;
  return { output: output as OutputOf<K>, broadcast };
}

const clockValidator = v.union(
  v.null(),
  v.object({ kind: v.literal("running"), endsAt: v.number() }),
  v.object({ kind: v.literal("paused"), remainingMs: v.number() }),
);

function clock(
  timer: Doc<"tournaments">["roundTimer"] | null,
): Infer<typeof clockValidator> {
  if (!timer) return null;
  return timer.kind === "running"
    ? { kind: "running", endsAt: timer.endsAt }
    : { kind: "paused", remainingMs: timer.remainingMs };
}

const text = v.union(v.string(), v.null());

export const matchOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    event: text,
    commentators: v.array(v.string()),
    // Null while the table has no match, or its match disappeared.
    match: v.union(
      v.null(),
      v.object({
        round: v.string(),
        bestOf: tournamentPhaseBestOfValidator,
        clock: clockValidator,
        extensionMs: v.union(v.number(), v.null()),
        // Left, then right.
        players: v.array(
          v.object({
            name: text,
            deck: text,
            record: text,
            life: v.number(),
            gamesWon: v.number(),
          }),
        ),
      }),
    ),
  }),
);

export async function matchOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof matchOutputValidator>> {
  const open = await openOutput(ctx, code, "match");
  if (!open) return null;
  const { broadcast, output } = open;
  const tournament = broadcast.tournamentId
    ? await ctx.db.get("tournaments", broadcast.tournamentId)
    : null;
  const table = await ctx.db.get(
    "featureTables",
    output.content.featureTableId,
  );
  const feature = table && (await featureMatch(ctx, broadcast, table));
  // The event has one clock. It is this match's only while it times its round:
  // afterwards it belongs to the next round or to deck building.
  const timer =
    feature && tournament?.roundTimer?.roundId === feature.round._id
      ? tournament.roundTimer
      : null;
  const extension =
    timer && feature && !isMatchFinished(feature.match)
      ? feature.match.timeExtension
      : null;
  return {
    palette: output.palette,
    event: tournament?.name ?? null,
    commentators: broadcast.commentators,
    match: feature && {
      round: feature.round.roundName,
      bestOf: feature.phase.bestOf,
      clock: clock(extendRoundTimer(timer, extension) ?? null),
      extensionMs: extension?.extensionMs ?? null,
      players: feature.players.map((player) => ({
        name: shown(player.display.name, player.live.name),
        deck: shown(player.display.deck, player.live.deck),
        record: shown(player.display.record, player.live.record),
        life: player.life,
        gamesWon: player.officialGamesWon ?? player.gamesWon,
      })),
    },
  };
}

// A producer's text wins over the live value, and a blank one hides it.
function shown(typed: string | undefined, live: string | null) {
  return typed === undefined ? live : typed || null;
}

export const timerOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    label: text,
    clock: clockValidator,
  }),
);

// Follows the event's clock, whatever it is timing.
export async function timerOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof timerOutputValidator>> {
  const open = await openOutput(ctx, code, "timer");
  if (!open) return null;
  const tournament = open.broadcast.tournamentId
    ? await ctx.db.get("tournaments", open.broadcast.tournamentId)
    : null;
  const timer = tournament?.roundTimer ?? null;
  const round = timer?.roundId
    ? await ctx.db.get("tournamentRounds", timer.roundId)
    : null;
  return {
    palette: open.output.palette,
    label:
      timer && (timer.roundId ? (round?.roundName ?? null) : "Deck building"),
    clock: clock(timer),
  };
}

export async function reportConnected(
  ctx: MutationCtx,
  kind: OutputKind,
  code: string,
) {
  const open = await openOutput(ctx, code, kind);
  if (!open) return;
  const seenAt = Date.now();
  const connection = await connectionFor(ctx, open.output._id);
  if (!connection)
    await ctx.db.insert("broadcastConnections", {
      outputId: open.output._id,
      seenAt,
    });
  else if (seenAt - connection.seenAt >= CONNECTION_INTERVAL_MS)
    await ctx.db.patch("broadcastConnections", connection._id, { seenAt });
}
