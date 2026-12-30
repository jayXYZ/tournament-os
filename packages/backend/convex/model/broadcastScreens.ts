import {
  MAX_PAGE_SECONDS,
  MAX_TIMED_PAGES,
  MIN_PAGE_SECONDS,
} from "@paper-pairings/shared/broadcast-pages";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import { broadcastOutputs, MOVED, requireOutput } from "./broadcasts";
import { listsOutdated } from "./draft";
import { userError } from "./errors";
import { recordText } from "./featureTables";
import {
  latestCompletedRoundContext,
  MAX_ROUNDS,
  phasesInOrder,
  previousTournamentRound,
  SINGLE_ELIMINATION_FORMAT,
} from "./phases";
import { publicPlayerName } from "./publicResults";
import { MAX_TOURNAMENT_PLAYERS } from "./registrations";
import { singleEliminationRoundName } from "./singleElimination";
import { bracketMatchWinner } from "./standings";
import { isPairingsVisibleToPlayers, matchPlayers } from "./tournaments";

// The standings and bracket overlays, and the desk's controls for them. Both
// can hold more than a screen, so they are read a page at a time. Live data on
// purpose, like featureMatch: broadcasts ignore publication settings.

export const STANDINGS_PAGE_ROWS = 16;
// Four rounds, from eight matches to one, are as many as stay readable.
const BRACKET_COLUMNS = 4;
const MAX_PAGE = Math.ceil(MAX_TOURNAMENT_PLAYERS / STANDINGS_PAGE_ROWS);

type Screen = Extract<Doc<"broadcastOutputs">["content"], { page: number }>;
type Paging = Pick<Screen, "page" | "timed">;

// The pages an output sends. A choice left over from a larger field shows the
// last page there is.
function shownPages({ page, timed }: Paging, pageCount: number) {
  return timed
    ? Array.from(
        { length: Math.min(timed.pages, MAX_TIMED_PAGES, pageCount) },
        (_, index) => index + 1,
      )
    : [Math.min(page, pageCount)];
}

const text = v.union(v.string(), v.null());

export const standingsRowValidator = v.object({
  rank: v.number(),
  name: text,
  deck: text,
  record: v.string(),
});

const deckOf = (registration: Doc<"tournamentRegistrations"> | null) =>
  registration?.deckName?.trim() || null;

// The last place in a round. Disqualified players sit after every ranked one
// and are never shown.
async function lastRank(ctx: QueryCtx, roundId: Id<"tournamentRounds">) {
  for await (const row of ctx.db
    .query("roundStandings")
    .withIndex("by_tournamentRoundId_and_rank", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .order("desc"))
    if (isRanked(row)) return row.rank;
  return null;
}

// What the desk warns that players cannot see yet.
const heldValidator = v.union(
  v.literal("standings"),
  v.literal("pairings"),
  v.literal("ranks"),
  v.literal("champion"),
);
type Held = Infer<typeof heldValidator>;

// Whether the approved standings give a player another place. Null once
// disqualified. Only asked when staff review standings.
function placeHeld({ released }: Doc<"roundStandings">, place: number | null) {
  const approved =
    released?.registrationStatus === "disqualified" ? null : released?.rank;
  return approved !== place;
}

// The latest completed round's standings.
export async function standingsScreen(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  content: Paging & { showDecks: boolean },
) {
  // Its rounds are being deleted a batch at a time.
  if (tournament.pendingCleanup) return null;
  const latest = await latestCompletedRoundContext(ctx, tournament._id);
  if (!latest) return null;
  const { round } = latest;
  const last = await lastRank(ctx, round._id);
  if (last === null) return null;
  const phases = await phasesInOrder(ctx, tournament._id);
  const phase = phases.find(({ _id }) => _id === round.tournamentPhaseId);
  const decksOutdated = !!phase && listsOutdated(phases, phase);
  const pageCount = Math.ceil(last / STANDINGS_PAGE_ROWS);
  let held = !isPairingsVisibleToPlayers(round);
  const pages: Infer<typeof standingsRowValidator>[][] = [];
  for (const page of shownPages(content, pageCount)) {
    const end = page * STANDINGS_PAGE_ROWS;
    const rows = await ctx.db
      .query("roundStandings")
      .withIndex("by_tournamentRoundId_and_rank", (q) =>
        q
          .eq("tournamentRoundId", round._id)
          .gt("rank", end - STANDINGS_PAGE_ROWS)
          .lte("rank", end),
      )
      .take(STANDINGS_PAGE_ROWS);
    // A correction, a late entrant or a disqualification changes a round
    // already released.
    if (tournament.reviewStandings)
      held ||= rows.some(
        (row) =>
          !row.released ||
          placeHeld(row, isRanked(row) ? row.rank : null) ||
          recordText(row.released) !== recordText(row),
      );
    pages.push(
      await Promise.all(
        rows.filter(isRanked).map(async (row) => {
          return {
            rank: row.rank,
            name: publicPlayerName(row.playerName),
            deck:
              content.showDecks && !decksOutdated
                ? deckOf(
                    await ctx.db.get("tournamentRegistrations", row.playerId),
                  )
                : null,
            record: recordText(row),
          };
        }),
      ),
    );
  }
  return {
    round: round.roundName,
    pageCount,
    held: held ? ["standings" as const] : [],
    decksOutdated,
    pages,
  };
}

const isRanked = (row: Doc<"roundStandings">) =>
  row.participationStatus !== "disqualified";

const bracketPlayerValidator = v.object({
  name: text,
  deck: text,
  // Where the player finished before the bracket. Sent for the first column.
  rank: v.union(v.number(), v.null()),
  gamesWon: v.union(v.number(), v.null()),
  // Null until the match has a result.
  won: v.union(v.boolean(), v.null()),
});

// Matches by column, then from top to bottom. A seat is null until its round
// is paired, and beside a bye.
export const bracketPageValidator = v.array(
  v.array(
    v.object({
      bye: v.boolean(),
      players: v.array(v.union(v.null(), bracketPlayerValidator)),
    }),
  ),
);

type Seated = {
  match: Doc<"tournamentMatches">;
  players: Doc<"tournamentMatchPlayers">[];
};

async function seatedMatches(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
  first: number,
  last: number,
) {
  const matches = await ctx.db
    .query("tournamentMatches")
    .withIndex("by_tournamentRoundId_and_bracketSeat", (q) =>
      q
        .eq("tournamentRoundId", roundId)
        .gte("bracketSeat", first)
        .lte("bracketSeat", last),
    )
    .take(last - first + 1);
  return new Map<number, Seated>(
    await Promise.all(
      matches.map(
        async (match) =>
          [
            match.bracketSeat!,
            { match, players: await matchPlayers(ctx, match._id) },
          ] as const,
      ),
    ),
  );
}

// Where players finished in the round before the bracket. A disqualification
// after the bracket's first round leaves those standings as they were, so the
// gap it makes is closed here, as it is on the organizer's own list.
async function swissFinish(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds"> | null,
) {
  const standingOf = async (playerId: Id<"tournamentRegistrations">) =>
    round &&
    (await ctx.db
      .query("roundStandings")
      .withIndex("by_tournamentRoundId_and_playerId", (q) =>
        q.eq("tournamentRoundId", round._id).eq("playerId", playerId),
      )
      .unique());
  const removed = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_tournamentId_and_participationStatus_and_attendance_kind",
      (q) =>
        q
          .eq("tournamentId", tournament._id)
          .eq("participationStatus", "disqualified"),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
  const disqualified = new Set(removed.map(({ _id }) => _id));
  const gaps = (
    await mapAsyncInBatches(removed, DATABASE_IO_BATCH_SIZE, ({ _id }) =>
      standingOf(_id),
    )
  ).flatMap((row) => (row && isRanked(row) ? row.rank : []));
  return {
    disqualified,
    finishOf: async (playerId: Id<"tournamentRegistrations">) => {
      const row = await standingOf(playerId);
      if (!round || !row) return { place: null, held: false };
      const place = disqualified.has(playerId)
        ? null
        : row.rank - gaps.filter((rank) => rank < row.rank).length;
      return {
        place,
        held:
          !isPairingsVisibleToPlayers(round) ||
          (!!tournament.reviewStandings && placeHeld(row, place)),
      };
    },
  };
}

// The bracket as it is being played, drawn from bracketSeat: the matches in
// seats 2n-1 and 2n feed seat n of the next round. It starts at the round of
// 16 or the first round, whichever is later. While an earlier round is
// played, it starts there, and each page holds eight of its matches with the
// path ahead of them.
export async function bracketScreen(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  content: Paging,
) {
  if (tournament.pendingCleanup) return null;
  const phases = await phasesInOrder(ctx, tournament._id);
  const phase = phases.find(
    ({ phaseType }) => phaseType === SINGLE_ELIMINATION_FORMAT,
  );
  if (!phase) return null;
  const rounds = await ctx.db
    .query("tournamentRounds")
    .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
      q.eq("tournamentPhaseId", phase._id),
    )
    .take(MAX_ROUNDS);
  const current = rounds.at(-1);
  if (!current) return null;
  const roundCount = phase.phaseTotalRounds ?? rounds.length;
  const columns = Math.min(BRACKET_COLUMNS, roundCount);
  const firstColumn = Math.min(rounds.length, roundCount - columns + 1);
  const pageMatches = 2 ** (columns - 1);
  const pageCount = 2 ** (roundCount - firstColumn) / pageMatches;
  const decksOutdated = listsOutdated(phases, phase);
  const before = await previousTournamentRound(ctx, rounds[0]);
  const { disqualified, finishOf } = await swissFinish(ctx, tournament, before);
  const held = new Set<Held>();
  if (
    rounds
      .slice(firstColumn - 1)
      .some((round) => !isPairingsVisibleToPlayers(round))
  )
    held.add("pairings");
  const drawPlayer = async (
    row: Doc<"tournamentMatchPlayers">,
    winner: Doc<"tournamentMatchPlayers"> | null | undefined,
    showRank: boolean,
  ) => {
    const registration = await ctx.db.get(
      "tournamentRegistrations",
      row.playerId,
    );
    const finish = showRank ? await finishOf(row.playerId) : null;
    if (finish?.held) held.add("ranks");
    return {
      row,
      view: {
        name: publicPlayerName(row.playerName),
        deck: decksOutdated ? null : deckOf(registration),
        rank: finish?.place ?? null,
        gamesWon:
          winner === undefined || row.isBye ? null : (row.gameWins ?? 0),
        won: winner === undefined ? null : winner?._id === row._id,
      },
    };
  };

  let champion: { name: string | null; deck: string | null } | null = null;
  const pages: Infer<typeof bracketPageValidator>[] = [];
  for (const page of shownPages(content, pageCount)) {
    const drawn: Infer<typeof bracketPageValidator> = [];
    let feeders: Map<number, Seated> | null = null;
    for (let column = 0; column < columns; column++) {
      const roundIndex = firstColumn + column;
      const count = pageMatches / 2 ** column;
      const lastSeat = page * count;
      const firstSeat = lastSeat - count + 1;
      const round = rounds.at(roundIndex - 1);
      if (!feeders && roundIndex > 1)
        feeders = await seatedMatches(
          ctx,
          rounds[roundIndex - 2]._id,
          firstSeat * 2 - 1,
          lastSeat * 2,
        );
      const seated: Map<number, Seated> = round
        ? await seatedMatches(ctx, round._id, firstSeat, lastSeat)
        : new Map();
      const field = await Promise.all(
        Array.from({ length: count }, async (_, index) => {
          const found = seated.get(firstSeat + index);
          const winner = found?.match.currentResultRevisionId
            ? bracketMatchWinner(found)
            : undefined;
          // As paired, which in the first round puts the higher seed first.
          const rows = [...(found?.players ?? [])].sort(
            (a, b) => a._creationTime - b._creationTime,
          );
          return await Promise.all(
            rows.map((row) => drawPlayer(row, winner, column === 0)),
          );
        }),
      );
      drawn.push(
        field.map((players, index) => {
          // After the first round, the upper match's winner goes on top.
          const fromBelow = feeders?.get((firstSeat + index) * 2)?.players;
          const top = players.find(
            ({ row }) =>
              !fromBelow?.some(({ playerId }) => playerId === row.playerId),
          );
          const bottom = players.find((player) => player !== top);
          return {
            bye: players.length === 1,
            players: [top?.view ?? null, bottom?.view ?? null],
          };
        }),
      );
      const won = field[0].find(({ view }) => view.won);
      // Results stand after a disqualification, but every place is lost.
      if (
        roundIndex === roundCount &&
        won &&
        !disqualified.has(won.row.playerId)
      )
        champion = { name: won.view.name, deck: won.view.deck };
      feeders = seated;
    }
    pages.push(drawn);
  }
  if (
    champion &&
    tournament.reviewStandings &&
    !current.standingsRelease?.final
  )
    held.add("champion");
  return {
    round: current.roundName,
    rounds: Array.from({ length: columns }, (_, column) =>
      singleEliminationRoundName(roundCount - firstColumn - column + 1),
    ),
    pageCount,
    held: [...held],
    decksOutdated,
    pages,
    champion,
  };
}

export const deskScreensValidator = v.array(
  v.object({
    outputId: v.id("broadcastOutputs"),
    label: v.string(),
    kind: v.union(v.literal("standings"), v.literal("bracket")),
    page: v.number(),
    timed: v.union(
      v.null(),
      v.object({
        pages: v.number(),
        seconds: v.number(),
        startedAt: v.number(),
      }),
    ),
    // Null for a bracket, which always shows them.
    showDecks: v.union(v.boolean(), v.null()),
    // Null while there is nothing to show yet.
    showing: v.union(
      v.null(),
      v.object({
        round: v.string(),
        pageCount: v.number(),
        held: v.array(heldValidator),
        decksOutdated: v.boolean(),
      }),
    ),
  }),
);

export async function deskScreens(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
): Promise<Infer<typeof deskScreensValidator>> {
  const tournament = broadcast.tournamentId
    ? await ctx.db.get("tournaments", broadcast.tournamentId)
    : null;
  const rows = [];
  for (const { _id, content, label } of await broadcastOutputs(
    ctx,
    broadcast._id,
  )) {
    if (content.kind !== "standings" && content.kind !== "bracket") continue;
    const screen =
      tournament &&
      (content.kind === "standings"
        ? // The desk has no use for the decks, so it does not read them.
          await standingsScreen(ctx, tournament, {
            ...content,
            showDecks: false,
          })
        : await bracketScreen(ctx, tournament, content));
    rows.push({
      outputId: _id,
      label,
      kind: content.kind,
      page: Math.min(content.page, screen?.pageCount ?? 1),
      timed: content.timed,
      showDecks: content.kind === "standings" ? content.showDecks : null,
      showing: screen && {
        round: screen.round,
        pageCount: screen.pageCount,
        held: screen.held,
        decksOutdated: screen.decksOutdated,
      },
    });
  }
  return rows;
}

type ScreenArgs = {
  outputId: Id<"broadcastOutputs">;
  // The event the producer was on, so a late press never reaches the next one.
  tournamentId: Id<"tournaments">;
};

async function requireScreen(ctx: MutationCtx, args: ScreenArgs) {
  const output = await requireOutput(ctx, args.outputId);
  const broadcast = await ctx.db.get("broadcasts", output.broadcastId);
  if (broadcast?.tournamentId !== args.tournamentId) throw userError(MOVED);
  const { content } = output;
  if (content.kind !== "standings" && content.kind !== "bracket")
    throw new Error("This output has no pages");
  return content;
}

async function save(
  ctx: MutationCtx,
  outputId: Id<"broadcastOutputs">,
  content: Screen,
) {
  await ctx.db.patch("broadcastOutputs", outputId, {
    content,
    updatedAt: Date.now(),
  });
}

const within = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

// Names the page rather than "next", so a repeated press is safe. Choosing one
// stops the timed changes.
export async function setPage(
  ctx: MutationCtx,
  args: ScreenArgs & { page: number },
) {
  const content = await requireScreen(ctx, args);
  if (!within(args.page, 1, MAX_PAGE)) throw userError("Choose a page");
  await save(ctx, args.outputId, { ...content, page: args.page, timed: null });
}

export async function setTimedPages(
  ctx: MutationCtx,
  args: ScreenArgs & { pages: number; seconds: number },
) {
  const content = await requireScreen(ctx, args);
  const { pages, seconds } = args;
  if (!within(pages, 2, MAX_TIMED_PAGES))
    throw userError(`Choose 2 to ${MAX_TIMED_PAGES} pages`);
  if (!within(seconds, MIN_PAGE_SECONDS, MAX_PAGE_SECONDS))
    throw userError(
      `Show each page for ${MIN_PAGE_SECONDS} to ${MAX_PAGE_SECONDS} seconds`,
    );
  await save(ctx, args.outputId, {
    ...content,
    timed: { pages, seconds, startedAt: Date.now() },
  });
}

export async function setShowDecks(
  ctx: MutationCtx,
  args: ScreenArgs & { showDecks: boolean },
) {
  const content = await requireScreen(ctx, args);
  if (content.kind !== "standings")
    throw new Error("Only standings can hide decks");
  await save(ctx, args.outputId, { ...content, showDecks: args.showDecks });
}
