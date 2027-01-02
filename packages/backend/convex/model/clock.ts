import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// An event's live clock (schema.ts tournamentClocks), apart from the event so
// that pausing or adjusting it reruns only the queries that show it.

type ClockRow = Doc<"tournamentClocks">;
export type TournamentClock = Pick<
  ClockRow,
  "roundTimer" | "reminderClock" | "progressionRevision"
>;
type ClockChange = Partial<Pick<ClockRow, "roundTimer" | "reminderClock">>;

async function clockRow(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  return await ctx.db
    .query("tournamentClocks")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

export async function tournamentClock(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
): Promise<TournamentClock> {
  return (await clockRow(ctx, tournamentId)) ?? { progressionRevision: 0 };
}

async function writeClock(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  change: ClockChange,
  revisions: number,
) {
  const row = await clockRow(ctx, tournamentId);
  const progressionRevision = (row?.progressionRevision ?? 0) + revisions;
  if (row)
    await ctx.db.patch("tournamentClocks", row._id, {
      ...change,
      progressionRevision,
    });
  else
    await ctx.db.insert("tournamentClocks", {
      tournamentId,
      ...change,
      progressionRevision,
    });
}

// Any change that should invalidate what an organizer is about to confirm.
// Setting roundTimer to undefined clears it.
export async function reviseProgression(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  change: Pick<ClockChange, "roundTimer"> = {},
) {
  await writeClock(ctx, tournamentId, change, 1);
}

export async function setReminderClock(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  reminderClock: Id<"domainEvents">,
) {
  await writeClock(ctx, tournamentId, { reminderClock }, 0);
}

// For a transition that ends whatever clock was running.
export async function clearRoundTimer(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  if ((await clockRow(ctx, tournamentId))?.roundTimer)
    await writeClock(ctx, tournamentId, { roundTimer: undefined }, 0);
}
