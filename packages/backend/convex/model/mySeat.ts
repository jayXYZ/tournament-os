import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { tournamentLifecycleValidator } from "../validators";
import { attendanceTotals } from "./attendance";
import { currentEntry } from "./lineEntries";
import { activeRegistrations } from "./registrations";
import { seatsTaken } from "./seats";

// The seat an on-demand event gave the viewer (model/line.ts), for the line's
// own page and the session's. Null when they have none, which is also when they
// may join the line.
export const mySeatValidator = v.union(
  v.null(),
  v.object({
    tournamentId: v.id("tournaments"),
    publicCode: v.string(),
    name: v.string(),
    lifecycle: tournamentLifecycleValidator,
    // Null once the session has started, or when nobody has to check in.
    checkIn: v.union(
      v.null(),
      v.object({
        // When the seat goes to the next player. Absent once they check in,
        // and while a suspension has stopped the clock.
        by: v.optional(v.number()),
        done: v.boolean(),
        // Players the session still needs before it starts.
        waitingFor: v.number(),
      }),
    ),
  }),
);

export async function mySeat(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  user: Doc<"users">,
): Promise<Infer<typeof mySeatValidator>> {
  const { event, entry } = await currentEntry(ctx, tournament, user._id);
  if (
    event.onDemand ||
    entry?.entryStatus !== "confirmed" ||
    entry.participationStatus !== "active" ||
    // A session that has started is an ordinary event on its own page.
    (event._id === tournament._id && !event.formingFrom)
  )
    return null;
  const { _id: tournamentId, publicCode, name, lifecycle } = event;
  const seat = { tournamentId, publicCode, name, lifecycle };
  if (!event.formingFrom || lifecycle !== "upcoming" || !event.checkInEnabled)
    return { ...seat, checkIn: null };
  const { awaiting } = attendanceTotals(
    await activeRegistrations(ctx, event._id),
  );
  const empty = event.playerCapacity - (await seatsTaken(ctx, event._id));
  return {
    ...seat,
    checkIn: {
      by: entry.attendance || event.suspended ? undefined : entry.checkInBy,
      done: !!entry.attendance,
      waitingFor: awaiting + Math.max(empty, 0),
    },
  };
}
