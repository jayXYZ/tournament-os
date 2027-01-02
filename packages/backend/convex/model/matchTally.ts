import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MAX_TOURNAMENT_PLAYERS } from "./registrations";

// A round's progress and its seated players, kept beside the matches so the
// organizer board never scans them. Every insert, delete and status change of
// a match goes through a MatchTallies in the same transaction. The counts also
// decide whether a round may complete or rewind. Both then read the matches
// again, which catches a count that allows too much but not one that refuses
// too much, so the tests recount them after every kind of change.

const SHARDS = 32;

type Counts = Pick<
  Doc<"matchTallies">,
  "matches" | "byes" | "outstanding" | "empty" | "entered"
>;
type Counted = Pick<
  Doc<"tournamentMatches">,
  "matchStatus" | "currentResultKind" | "tableEmpty"
>;

const ZERO: Counts = {
  matches: 0,
  byes: 0,
  outstanding: 0,
  empty: 0,
  entered: 0,
};
const KEYS = Object.keys(ZERO) as (keyof Counts)[];

// Whether a match carries a result somebody entered, as opposed to an
// automatic one (see CONTEXT.md "Rewind"). Automatic results — a bye written
// at pairing time, a concession written by a drop, the loss a
// disqualification records — don't count: the fact behind them (the pairing,
// the drop, the DQ) survives a rewind or a pairing break, so deleting them
// destroys nothing that anyone entered. A played result does count, and so
// do the organizer-entered adjudications (forfeit, no-show). The one
// statement of the rule: the rewind guard and the pairing-break gate
// (model/manualPairing.ts) both read it.
export function matchHasEnteredResult(
  match: Pick<Counted, "matchStatus" | "currentResultKind">,
) {
  return (
    match.matchStatus !== "upcoming" &&
    match.currentResultKind !== "bye" &&
    match.currentResultKind !== "concession" &&
    match.currentResultKind !== "dq"
  );
}

function countsOf(match: Counted | null): Counts {
  if (!match) return ZERO;
  const outstanding = match.matchStatus !== "completed";
  return {
    matches: 1,
    byes: Number(match.currentResultKind === "bye"),
    outstanding: Number(outstanding),
    empty: Number(outstanding && !!match.tableEmpty),
    entered: Number(matchHasEnteredResult(match)),
  };
}

// The id never changes, so neither does the shard.
function shardOf(matchId: Id<"tournamentMatches">) {
  let hash = 0;
  for (const char of matchId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % SHARDS;
}

function shardRow(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
  shard: number,
) {
  return ctx.db
    .query("matchTallies")
    .withIndex("by_tournamentRoundId_and_shard", (q) =>
      q.eq("tournamentRoundId", roundId).eq("shard", shard),
    )
    .unique();
}

// Accumulates one operation's match changes, so writing a whole round touches
// each shard once. The caller applies it after its last match write.
export class MatchTallies {
  private readonly shards = new Map<number, Counts>();
  private readonly seats = new Map<
    number,
    { added: Id<"tournamentRegistrations">[]; removed: Set<string> }
  >();

  constructor(private readonly roundId: Id<"tournamentRounds">) {}

  change(
    matchId: Id<"tournamentMatches">,
    before: Counted | null,
    after: Counted | null,
  ) {
    const from = countsOf(before);
    const to = countsOf(after);
    const shard = shardOf(matchId);
    const counts = { ...(this.shards.get(shard) ?? ZERO) };
    for (const key of KEYS) counts[key] += to[key] - from[key];
    this.shards.set(shard, counts);
  }

  // Kept apart from the counts: a result changes those and never these.
  private slice(slice: number) {
    const seats = this.seats.get(slice) ?? { added: [], removed: new Set() };
    this.seats.set(slice, seats);
    return seats;
  }

  seat(slice: number, playerIds: Id<"tournamentRegistrations">[]) {
    this.slice(slice).added.push(...playerIds);
  }

  unseat(slice: number, playerIds: Id<"tournamentRegistrations">[]) {
    for (const id of playerIds) this.slice(slice).removed.add(id);
  }

  async apply(ctx: MutationCtx) {
    for (const [slice, { added, removed }] of this.seats) {
      const row = await ctx.db
        .query("roundSeatings")
        .withIndex("by_tournamentRoundId_and_slice", (q) =>
          q.eq("tournamentRoundId", this.roundId).eq("slice", slice),
        )
        .unique();
      if (!row) {
        await ctx.db.insert("roundSeatings", {
          tournamentRoundId: this.roundId,
          slice,
          playerIds: added,
        });
        continue;
      }
      await ctx.db.patch("roundSeatings", row._id, {
        playerIds: [
          ...row.playerIds.filter((id) => !removed.has(id)),
          ...added,
        ],
      });
    }
    this.seats.clear();
    for (const [shard, delta] of this.shards) {
      if (KEYS.every((key) => delta[key] === 0)) continue;
      const row = await shardRow(ctx, this.roundId, shard);
      if (!row) {
        await ctx.db.insert("matchTallies", {
          tournamentRoundId: this.roundId,
          shard,
          ...delta,
        });
        continue;
      }
      const counts = { ...delta };
      for (const key of KEYS) counts[key] += row[key];
      await ctx.db.patch("matchTallies", row._id, counts);
    }
    this.shards.clear();
  }
}

export async function recordMatchChange(
  ctx: MutationCtx,
  before: Doc<"tournamentMatches">,
  after: Counted,
) {
  const tallies = new MatchTallies(before.tournamentRoundId);
  tallies.change(before._id, before, after);
  await tallies.apply(ctx);
}

export async function recordMatchRemoval(
  ctx: MutationCtx,
  match: Doc<"tournamentMatches">,
  players: Pick<Doc<"tournamentMatchPlayers">, "playerId">[],
) {
  const tallies = new MatchTallies(match.tournamentRoundId);
  tallies.change(match._id, match, null);
  tallies.unseat(
    match.slice,
    players.map(({ playerId }) => playerId),
  );
  await tallies.apply(ctx);
}

export type RoundProgress = Counts;

async function tallyRows(ctx: QueryCtx, roundId: Id<"tournamentRounds">) {
  return await ctx.db
    .query("matchTallies")
    .withIndex("by_tournamentRoundId_and_shard", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .take(SHARDS);
}

export async function roundProgress(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
): Promise<RoundProgress> {
  const total = { ...ZERO };
  for (const row of await tallyRows(ctx, roundId))
    for (const key of KEYS) total[key] += row[key];
  return total;
}

// Each slice's seated players. Only pairing and breaking a pairing write
// these, so reading them never subscribes to the round's results.
async function seatingRows(ctx: QueryCtx, roundId: Id<"tournamentRounds">) {
  return await ctx.db
    .query("roundSeatings")
    .withIndex("by_tournamentRoundId_and_slice", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .take(slicesFor(MAX_TOURNAMENT_PLAYERS));
}

export async function seatedPlayers(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  const rows = await seatingRows(ctx, roundId);
  return new Set(rows.flatMap(({ playerIds }) => playerIds));
}

// The slice with the fewest players, where a hand-made pairing goes so that
// none grows much larger than the rest.
export async function roomiestSlice(
  ctx: QueryCtx,
  round: Doc<"tournamentRounds">,
) {
  const sizes = Array.from({ length: round.matchSlices }, () => 0);
  for (const { slice, playerIds } of await seatingRows(ctx, round._id))
    sizes[slice] = playerIds.length;
  return sizes.indexOf(Math.min(...sizes));
}

// Goes with the round itself.
export async function deleteRoundTallies(
  ctx: MutationCtx,
  roundId: Id<"tournamentRounds">,
) {
  const rows = await tallyRows(ctx, roundId);
  for (const row of rows) await ctx.db.delete("matchTallies", row._id);
  const seatings = await seatingRows(ctx, roundId);
  for (const row of seatings) await ctx.db.delete("roundSeatings", row._id);
  return rows.length + seatings.length;
}

// Matches a client loads, and re-reads, together.
const MATCHES_PER_SLICE = 64;

export function slicesFor(matchCount: number) {
  return Math.max(1, Math.ceil(matchCount / MATCHES_PER_SLICE));
}

// Consecutive matches share a slice, so reading the slices in order gives back
// the order the round was paired in.
export function sliceAt(index: number) {
  return Math.floor(index / MATCHES_PER_SLICE);
}
