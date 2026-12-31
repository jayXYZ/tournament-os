import { extendRoundTimer } from "@paper-pairings/shared/timer-utils";
import { type Infer, v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  broadcastCommentaryLayoutValidator,
  broadcastPaletteValidator,
  tournamentPhaseBestOfValidator,
} from "../validators";
import { deckScreen, deckValidator } from "./broadcastCards";
import { outputLook, type outputLookValidator } from "./broadcastLooks";
import { connectionFor } from "./broadcasts";
import {
  bracketPageValidator,
  bracketScreen,
  standingsRowValidator,
  standingsScreen,
} from "./broadcastScreens";
import { cardImageUrl } from "./cardImages";
import { currentRound, featureMatch, shown } from "./featureTables";
import { manualEvent, shownEventName } from "./manualEvent";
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

// How any output looks. Its own query, so a life tap never sends it again.
export async function lookOutput(
  ctx: QueryCtx,
  kind: OutputKind,
  code: string,
): Promise<Infer<typeof outputLookValidator> | null> {
  const open = await openOutput(ctx, code, kind);
  return open && (await outputLook(ctx, open.output));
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
  const paired = feature?.paired;
  // The event has one clock. It is this match's only while it times its round:
  // afterwards it belongs to the next round or to deck building.
  const roundTimer =
    paired && tournament?.roundTimer?.roundId === paired.round._id
      ? tournament.roundTimer
      : null;
  const timer = paired ? roundTimer : manualEvent(broadcast).timer;
  const extension =
    roundTimer && paired && !isMatchFinished(paired.match)
      ? paired.match.timeExtension
      : null;
  return {
    palette: output.palette,
    event: shownEventName(broadcast, tournament),
    commentators: broadcast.commentators.map(({ name }) => name),
    match: feature && {
      round: feature.roundName,
      bestOf: feature.bestOf,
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

export const timerOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    label: text,
    clock: clockValidator,
  }),
);

// Follows the event's clock, whatever it is timing, or the one typed in.
export async function timerOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof timerOutputValidator>> {
  const open = await openOutput(ctx, code, "timer");
  if (!open) return null;
  const { palette } = open.output;
  if (!open.broadcast.tournamentId) {
    const { round, timer } = manualEvent(open.broadcast);
    return { palette, label: (timer && round) || null, clock: clock(timer) };
  }
  const tournament = await following(ctx, open.broadcast);
  const timer = tournament?.roundTimer ?? null;
  const round = timer?.roundId
    ? await ctx.db.get("tournamentRounds", timer.roundId)
    : null;
  return {
    palette,
    label:
      timer && (timer.roundId ? (round?.roundName ?? null) : "Deck building"),
    clock: clock(timer),
  };
}

async function following(ctx: QueryCtx, broadcast: Doc<"broadcasts">) {
  return broadcast.tournamentId
    ? await ctx.db.get("tournaments", broadcast.tournamentId)
    : null;
}

export const commentaryOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    layout: broadcastCommentaryLayoutValidator,
    event: text,
    round: text,
    commentators: v.array(v.object({ name: v.string(), detail: text })),
  }),
);

export async function commentaryOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof commentaryOutputValidator>> {
  const open = await openOutput(ctx, code, "commentary");
  if (!open) return null;
  const { broadcast, output } = open;
  const tournament = await following(ctx, broadcast);
  const round = tournament && (await currentRound(ctx, tournament._id));
  return {
    palette: output.palette,
    layout: output.content.layout,
    event: shownEventName(broadcast, tournament),
    round: tournament
      ? (round?.roundName ?? null)
      : manualEvent(broadcast).round || null,
    commentators: broadcast.commentators.map(({ detail, name }) => ({
      name,
      detail: detail ?? null,
    })),
  };
}

// When to turn between the pages sent. Null while there is one to show.
const pageTimerValidator = v.union(
  v.null(),
  v.object({ seconds: v.number(), startedAt: v.number() }),
);

export const standingsOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    event: text,
    commentators: v.array(v.string()),
    showDecks: v.boolean(),
    // Null until a round is complete.
    standings: v.union(
      v.null(),
      v.object({
        round: v.string(),
        pages: v.array(v.array(standingsRowValidator)),
        timer: pageTimerValidator,
      }),
    ),
  }),
);

export async function standingsOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof standingsOutputValidator>> {
  const open = await openOutput(ctx, code, "standings");
  if (!open) return null;
  const { broadcast, output } = open;
  const tournament = await following(ctx, broadcast);
  const screen =
    tournament && (await standingsScreen(ctx, tournament, output.content));
  return {
    palette: output.palette,
    event: shownEventName(broadcast, tournament),
    commentators: broadcast.commentators.map(({ name }) => name),
    showDecks: output.content.showDecks,
    standings: screen && {
      round: screen.round,
      pages: screen.pages,
      timer: pageTimer(output.content.timed, screen.pages),
    },
  };
}

function pageTimer(
  timed: OutputOf<"standings">["content"]["timed"],
  pages: unknown[],
) {
  return timed && pages.length > 1
    ? { seconds: timed.seconds, startedAt: timed.startedAt }
    : null;
}

export const bracketOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    event: text,
    commentators: v.array(v.string()),
    // Null until the bracket's first round is paired.
    bracket: v.union(
      v.null(),
      v.object({
        // The name over each column.
        rounds: v.array(v.string()),
        pages: v.array(bracketPageValidator),
        timer: pageTimerValidator,
        champion: v.union(v.null(), v.object({ name: text, deck: text })),
      }),
    ),
  }),
);

export async function bracketOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof bracketOutputValidator>> {
  const open = await openOutput(ctx, code, "bracket");
  if (!open) return null;
  const { broadcast, output } = open;
  const tournament = await following(ctx, broadcast);
  const screen =
    tournament && (await bracketScreen(ctx, tournament, output.content));
  return {
    palette: output.palette,
    event: shownEventName(broadcast, tournament),
    commentators: broadcast.commentators.map(({ name }) => name),
    bracket: screen && {
      rounds: screen.rounds,
      pages: screen.pages,
      timer: pageTimer(output.content.timed, screen.pages),
      champion: screen.champion,
    },
  };
}

export const deckOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    event: text,
    commentators: v.array(v.string()),
    // Null while there is no list to show.
    deck: v.union(v.null(), deckValidator),
  }),
);

export async function deckOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof deckOutputValidator>> {
  const open = await openOutput(ctx, code, "deck");
  if (!open) return null;
  const { broadcast, output } = open;
  const tournament = await following(ctx, broadcast);
  const deck = await deckScreen(ctx, broadcast, output.content);
  return {
    palette: output.palette,
    event: shownEventName(broadcast, tournament),
    commentators: broadcast.commentators.map(({ name }) => name),
    deck: deck === "none" ? null : deck,
  };
}

export const cardOutputValidator = v.union(
  v.null(),
  v.object({
    palette: broadcastPaletteValidator,
    card: v.union(v.null(), v.object({ name: v.string(), image: v.string() })),
  }),
);

export async function cardOutput(
  ctx: QueryCtx,
  code: string,
): Promise<Infer<typeof cardOutputValidator>> {
  const open = await openOutput(ctx, code, "card");
  if (!open) return null;
  const { palette, content } = open.output;
  return {
    palette,
    card: content.card && {
      name: content.card.name,
      image: cardImageUrl(content.card.printingId, content.card.face, "card"),
    },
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
