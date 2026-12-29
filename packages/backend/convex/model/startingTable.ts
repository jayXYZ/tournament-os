import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ZERO_PARTICIPATION_COUNTS } from "./participation";
import { phasesInOrder, selectCurrentPhase } from "./phases";

type Tables = { from: number; to: number };

// Each running event costs a handful of small reads. No hall seats this many
// events at once.
const MAX_RUNNING_EVENTS = 200;

// Tables one round of the event needs at most. The field only shrinks after
// the start, apart from late entries and reinstatements.
function tablesNeeded(tournament: Doc<"tournaments">) {
  const { dropped, eliminated, disqualified } =
    tournament.participationCounts ?? ZERO_PARTICIPATION_COUNTS;
  return Math.floor(
    (tournament.confirmedRegistrationCount -
      (dropped + eliminated + disqualified)) /
      2,
  );
}

// The first ordinary table of the event's next draw (CONTEXT.md "Table
// numbering and moves"). `round` is its current round, null before play.
export async function nextStartingTable(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds"> | null,
): Promise<number> {
  if (tournament.startingTable !== undefined) return tournament.startingTable;
  // An event keeps its part of the hall as others start and finish.
  if (round) return round.startingTable ?? 1;
  if (!tournament.conventionId) return 1;

  const needed = Math.max(1, tablesNeeded(tournament));
  const taken = await tablesInUse(ctx, tournament.conventionId, tournament._id);
  taken.sort((a, b) => a.from - b.from);
  let start = 1;
  for (const { from, to } of taken) {
    if (from - start >= needed) break;
    start = Math.max(start, to + 1);
  }
  return start;
}

async function tablesInUse(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
  exceptId: Id<"tournaments">,
): Promise<Tables[]> {
  const running = await ctx.db
    .query("tournaments")
    .withIndex("by_conventionId_and_lifecycle", (q) =>
      q.eq("conventionId", conventionId).eq("lifecycle", "in_progress"),
    )
    .take(MAX_RUNNING_EVENTS);
  const tables = await Promise.all(
    running
      .filter((event) => event._id !== exceptId && !event.pendingCleanup)
      .map((event) => eventTables(ctx, event)),
  );
  return tables.flat();
}

// The block the event's next round will count through, plus every table its
// current round holds outside that block (fixed, moved or since-dropped). Only
// those outside matches are read, so results at the rest never make another
// event's start retry.
async function eventTables(
  ctx: QueryCtx,
  event: Doc<"tournaments">,
): Promise<Tables[]> {
  const phases = await phasesInOrder(ctx, event._id);
  // Play is over even if nobody has marked the event complete.
  if (
    !phases.some(
      ({ phaseStatus }) =>
        phaseStatus === "in_progress" || phaseStatus === "upcoming",
    )
  )
    return [];
  const roundId = selectCurrentPhase(phases)?.phaseCurrentRound;
  const round = roundId && (await ctx.db.get("tournamentRounds", roundId));
  if (!round) return [];

  const from = await nextStartingTable(ctx, event, round);
  const end = from + tablesNeeded(event);
  const [below, above] = await Promise.all([
    ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
        // Byes have no table and sort before every number.
        q
          .eq("tournamentRoundId", round._id)
          .gt("tableNumber", 0)
          .lt("tableNumber", from),
      )
      .collect(),
    ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
        q.eq("tournamentRoundId", round._id).gte("tableNumber", end),
      )
      .collect(),
  ]);
  const outside = [...below, ...above].map(({ tableNumber }) => ({
    from: tableNumber!,
    to: tableNumber!,
  }));
  return end > from ? [{ from, to: end - 1 }, ...outside] : outside;
}
