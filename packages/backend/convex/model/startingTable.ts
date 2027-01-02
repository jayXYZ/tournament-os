import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { LAST_TABLE } from "./fixedTables";
import { participationCounts } from "./participation";
import { phasesInOrder, selectCurrentPhase } from "./phases";
import { MAX_TOURNAMENT_PLAYERS } from "./registrations";
import { seatsTaken } from "./seats";

type Tables = { from: number; to: number };

// Each running event or open meeting costs a handful of small reads.
const MAX_RUNNING_EVENTS = 200;

export const NO_AUTOMATIC_TABLE =
  "No free run of tables fits this event. Mark finished convention events complete, or enter a starting table in Settings.";

// Tables one round of the event needs at most, with the bye's table to spare
// so that one late entry never spills into the next event.
async function tablesNeeded(ctx: QueryCtx, tournament: Doc<"tournaments">) {
  const { dropped, eliminated, disqualified } = await participationCounts(
    ctx,
    tournament._id,
  );
  return Math.ceil(
    ((await seatsTaken(ctx, tournament._id)) -
      (dropped + eliminated + disqualified)) /
      2,
  );
}

// Whether the event takes its numbers from what its convention leaves free.
export function numbersAutomatically(tournament: Doc<"tournaments">) {
  return (
    tournament.conventionId !== undefined &&
    tournament.startingTable === undefined
  );
}

// An event keeps its part of the hall as others start and finish, from its
// opening player meeting on. `round` is null during that meeting.
export function laterStartingTable(
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds"> | null,
) {
  if (numbersAutomatically(tournament))
    return round?.startingTable ?? tournament.meetingTable ?? 1;
  return tournament.startingTable ?? 1;
}

// The first table of the event's next draw or player meeting (CONTEXT.md "Table
// numbering and moves"). `round` is its current round, null before play. Null
// means no automatic table is available and staff must enter one.
export async function nextStartingTable(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds"> | null,
): Promise<number | null> {
  if (round || !numbersAutomatically(tournament))
    return laterStartingTable(tournament, round);
  // Cancelled before play: nothing will be drawn.
  if (tournament.lifecycle === "cancelled") return null;

  const taken = await tablesInUseByOthers(ctx, tournament);
  if (!taken) return null;
  const needed = Math.max(1, await tablesNeeded(ctx, tournament));
  // Round one stays where the player meeting sat, unless the field has since
  // grown into another event's tables.
  const met = tournament.meetingTable;
  if (
    met !== undefined &&
    met + needed - 1 <= LAST_TABLE &&
    taken.every(({ from, to }) => to < met || from >= met + needed)
  )
    return met;
  taken.sort((a, b) => a.from - b.from);
  let start = 1;
  for (const { from, to } of taken) {
    if (from - start >= needed) break;
    start = Math.max(start, to + 1);
  }
  return start + needed - 1 <= LAST_TABLE ? start : null;
}

// Why seats at these tables could sit on top of another event, if they could.
// A number staff entered is theirs to check.
export async function meetingRefusal(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  seats: Tables,
) {
  if (!numbersAutomatically(tournament)) return null;
  const taken = await tablesInUseByOthers(ctx, tournament);
  if (!taken) return NO_AUTOMATIC_TABLE;
  return taken.some(({ from, to }) => to >= seats.from && from <= seats.to)
    ? `Another event may need some of tables ${seats.from} to ${seats.to}. Check the hall, then enter a starting table with enough free tables in Settings.`
    : null;
}

// Tables the convention's other events are using, for play or for an opening
// player meeting. Null when there are too many events to check.
export async function tablesInUseByOthers(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
): Promise<Tables[] | null> {
  const { conventionId } = tournament;
  if (!conventionId) return [];
  const [playing, meeting] = await Promise.all([
    ctx.db
      .query("tournaments")
      .withIndex("by_conventionId_and_lifecycle_and_meetingTable", (q) =>
        q.eq("conventionId", conventionId).eq("lifecycle", "in_progress"),
      )
      .take(MAX_RUNNING_EVENTS + 1),
    ctx.db
      .query("tournaments")
      .withIndex("by_conventionId_and_lifecycle_and_meetingTable", (q) =>
        q
          .eq("conventionId", conventionId)
          .eq("lifecycle", "upcoming")
          .gt("meetingTable", 0),
      )
      .take(MAX_RUNNING_EVENTS + 1),
  ]);
  const running = [...playing, ...meeting];
  if (running.length > MAX_RUNNING_EVENTS) return null;
  const tables = await Promise.all(
    running
      .filter((event) => event._id !== tournament._id && !event.pendingCleanup)
      .map((event) => eventTables(ctx, event)),
  );
  return tables.flat();
}

// The block the event's next round will count through, every table its current
// round holds outside that block (fixed, moved or since-dropped), and the seats
// of a live player meeting. Only those outside matches are read, so results at
// the rest never make another event's start retry.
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
  const round = roundId ? await ctx.db.get("tournamentRounds", roundId) : null;
  const seats = await meetingTables(
    ctx,
    phases,
    // Before play this is where the opening meeting's first pair sat.
    round ? undefined : event.meetingTable,
  );
  if (!round && !seats) return [];

  const inUse = seats ? [seats] : [];
  // An open meeting on automatic numbers holds only its seats. If its field
  // outgrows them, round one moves and its neighbors stay put.
  if (!round && numbersAutomatically(event)) return inUse;
  const from = laterStartingTable(event, round);
  const end = from + (await tablesNeeded(ctx, event));
  if (end > from) inUse.push({ from, to: end - 1 });
  if (!round) return inUse;
  const [below, above] = await Promise.all([
    from > 1
      ? ctx.db
          .query("tournamentMatches")
          .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
            // Byes have no table and sort before every number.
            q
              .eq("tournamentRoundId", round._id)
              .gt("tableNumber", 0)
              .lt("tableNumber", from),
          )
          .take(MAX_TOURNAMENT_PLAYERS)
      : [],
    ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
        q.eq("tournamentRoundId", round._id).gte("tableNumber", end),
      )
      .take(MAX_TOURNAMENT_PLAYERS),
  ]);
  for (const { tableNumber } of [...below, ...above])
    inUse.push({ from: tableNumber!, to: tableNumber! });
  return inUse;
}

// Meeting seats fill consecutive tables and never move, so the first and last
// give the whole run. Pass the first one if it's already known.
async function meetingTables(
  ctx: QueryCtx,
  phases: Doc<"tournamentPhases">[],
  from: number | undefined,
): Promise<Tables | null> {
  const live = phases.find(
    ({ playerMeetingStatus }) => playerMeetingStatus === "in_progress",
  );
  if (!live) return null;
  const seats = () =>
    ctx.db
      .query("playerMeetingSeats")
      .withIndex("by_tournamentPhaseId_and_tableNumber", (q) =>
        q.eq("tournamentPhaseId", live._id),
      );
  const [first, last] = await Promise.all([
    from ??
      seats()
        .first()
        .then((seat) => seat?.tableNumber),
    seats().order("desc").first(),
  ]);
  return first !== undefined && last
    ? { from: first, to: last.tableNumber }
    : null;
}
