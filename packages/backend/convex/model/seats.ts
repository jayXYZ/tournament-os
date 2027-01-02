import { entryLimit } from "@paper-pairings/shared/event-start";

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// Seats taken in an event or by a ticket type (schema.ts seatCounts). A single
// counter makes simultaneous registrations overwrite one document, so Convex
// commits one and reruns the rest. Here each registration takes its seat from
// one of several rows. A row never counts past its own share of the capacity
// and the shares add up to it, so a seat can be taken without adding up the
// rows and still never be oversold.

type SeatOwner =
  | Pick<Doc<"tournaments">, "_id" | "playerCapacity" | "onDemand">
  | Pick<Doc<"conventions">, "_id" | "playerCapacity">
  | Pick<Doc<"conventionTicketTypes">, "_id" | "capacity">;

// Every list that shows a count reads all its rows, so small events keep few.
const MAX_SHARDS = 16;
const SEATS_PER_SHARD = 16;

// Infinity for a ticket type bounded only by its convention.
function capacityOf(owner: SeatOwner) {
  return "playerCapacity" in owner
    ? entryLimit(owner)
    : (owner.capacity ?? Infinity);
}

function shardCount(capacity: number) {
  return Math.min(
    MAX_SHARDS,
    Math.max(1, Math.ceil(capacity / SEATS_PER_SHARD)),
  );
}

// One shard's part of a total split as evenly as whole seats allow. A smaller
// total never gives any shard a larger part.
function share(total: number, shard: number, shards: number) {
  return Math.floor((total + shards - 1 - shard) / shards);
}

const spreads = new WeakMap<object, number[]>();

// Players register in bursts, so the mutations they call start with this. Each
// then tries the rows in its own random order, and keeps to it, so its checks
// read only what its write would touch anyway.
export function spreadSeats(ctx: MutationCtx) {
  spreads.set(
    ctx,
    Array.from({ length: MAX_SHARDS }, () => Math.random()),
  );
}

// Each row with its free seats, read only as the caller asks for more. Without
// spreadSeats they come in order: the first alone, which a query can read
// without rerunning on most sales, then the rest in one read, so that an import
// of many players stays within a transaction's queries.
async function* shardsOf(ctx: QueryCtx, owner: SeatOwner) {
  const capacity = capacityOf(owner);
  const count = shardCount(capacity);
  const seats = (shard: number, row: Doc<"seatCounts"> | null | undefined) => {
    const taken = row?.taken ?? 0;
    const free = Math.max(0, share(capacity, shard, count) - taken);
    return { shard, row, taken, free };
  };
  const read = async (shard: number) =>
    seats(
      shard,
      await ctx.db
        .query("seatCounts")
        .withIndex("by_ownerId_and_shard", (q) =>
          q.eq("ownerId", owner._id).eq("shard", shard),
        )
        .unique(),
    );
  const shards = Array.from({ length: count }, (_, shard) => shard);
  const spread = spreads.get(ctx);
  if (spread) {
    shards.sort((a, b) => spread[a] - spread[b]);
    for (const shard of shards) yield await read(shard);
    return;
  }
  yield await read(0);
  if (count === 1) return;
  const rows = await ctx.db
    .query("seatCounts")
    .withIndex("by_ownerId_and_shard", (q) =>
      q.eq("ownerId", owner._id).gt("shard", 0),
    )
    .take(MAX_SHARDS);
  for (const shard of shards.slice(1))
    yield seats(
      shard,
      rows.find((row) => row.shard === shard),
    );
}

async function shardRows(ctx: QueryCtx, ownerId: SeatOwner["_id"]) {
  return await ctx.db
    .query("seatCounts")
    .withIndex("by_ownerId_and_shard", (q) => q.eq("ownerId", ownerId))
    .take(MAX_SHARDS);
}

// The exact count. It reads every row, so a registration should ask hasSeats
// instead: a mutation that adds them up conflicts with every other one.
export async function seatsTaken(ctx: QueryCtx, ownerId: SeatOwner["_id"]) {
  const rows = await shardRows(ctx, ownerId);
  return rows.reduce((total, { taken }) => total + taken, 0);
}

// Whether at least this many seats are free. Reads only until it finds them.
export async function hasSeats(ctx: QueryCtx, owner: SeatOwner, count = 1) {
  // A pass without its own limit never sells out, so its sales are not read.
  if (capacityOf(owner) === Infinity) return true;
  let free = 0;
  for await (const shard of shardsOf(ctx, owner)) {
    free += shard.free;
    if (free >= count) return true;
  }
  return false;
}

// The caller has checked that the seats exist, so a shortfall is a bug.
export async function takeSeats(
  ctx: MutationCtx,
  owner: SeatOwner,
  count: number,
) {
  let left = count;
  for await (const { shard, row, taken, free } of shardsOf(ctx, owner)) {
    const here = Math.min(left, free);
    if (here === 0) continue;
    if (row) await ctx.db.patch("seatCounts", row._id, { taken: taken + here });
    else
      await ctx.db.insert("seatCounts", {
        ownerId: owner._id,
        shard,
        taken: here,
      });
    left -= here;
    if (left === 0) return;
  }
  if (left > 0) throw new Error("No seat left to take");
}

// Any row can give a seat back, since none records who took it.
export async function releaseSeats(
  ctx: MutationCtx,
  owner: SeatOwner,
  count = 1,
) {
  let left = count;
  for await (const { row, taken } of shardsOf(ctx, owner)) {
    const here = Math.min(left, taken);
    if (!row || here === 0) continue;
    await ctx.db.patch("seatCounts", row._id, { taken: taken - here });
    left -= here;
    if (left === 0) return;
  }
}

// Spreads the seats taken over a new capacity. Required with every change of
// capacity, which alters each row's share and can alter how many there are.
// The caller has checked that they still fit.
export async function resizeSeats(ctx: MutationCtx, owner: SeatOwner) {
  const taken = await seatsTaken(ctx, owner._id);
  await deleteSeats(ctx, owner._id);
  const shards = shardCount(capacityOf(owner));
  for (let shard = 0; shard < shards && shard < taken; shard += 1)
    await ctx.db.insert("seatCounts", {
      ownerId: owner._id,
      shard,
      taken: share(taken, shard, shards),
    });
}

export async function deleteSeats(ctx: MutationCtx, ownerId: SeatOwner["_id"]) {
  const rows = await shardRows(ctx, ownerId);
  for (const row of rows) await ctx.db.delete("seatCounts", row._id);
  return rows.length;
}
