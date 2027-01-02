import type { FunctionReturnType } from "convex/server";

import type { api } from "@paper-pairings/backend/convex/_generated/api";

import type { MySeat } from "./hooks";
import type { SeriesPage } from "./series";

// What both apps say about an on-demand event's line and the seats it gives out
// (CONTEXT.md "On-demand Event").
export type Line = NonNullable<SeriesPage["line"]>;
export type MissedCheckIn = NonNullable<
  FunctionReturnType<typeof api.tournaments.player.getMissedCheckIn>
>;

// How close the line is to its next session.
export function lineCount({
  registeredCount: waiting,
  playerCapacity: size,
}: Pick<Line, "registeredCount" | "playerCapacity">) {
  return waiting < size
    ? `${waiting} of ${size} players for the next session`
    : `${waiting} players in line`;
}

export function placeInLine(place: number) {
  return place === 1
    ? "You’re next in line."
    : `You’re number ${place} in line.`;
}

// What joining leads to, in the order it happens. `reminder` is how this app
// helps a player not to miss it.
export function lineRules(
  {
    playerCapacity,
    checkInMinutes,
  }: Pick<Line, "playerCapacity" | "checkInMinutes">,
  reminder: string,
) {
  return [
    `A session is created for every ${playerCapacity} players, in the order they joined.`,
    checkInMinutes === null
      ? "It starts right away, so stay close by."
      : `You then have ${checkInMinutes} ${checkInMinutes === 1 ? "minute" : "minutes"} to check in, here or with staff. ${reminder}`,
  ].join(" ");
}

export const lineCardHold =
  "Your card is held now and charged when your session starts. Leave before then, or miss check-in, and you won’t be charged.";

// A seat nobody has to act on: who the session is still waiting for.
export function seatStatus({ checkIn }: Pick<MySeat, "checkIn">) {
  return [
    checkIn ? "You’re checked in." : null,
    checkIn?.waitingFor
      ? `Waiting for ${checkIn.waitingFor === 1 ? "1 more player" : `${checkIn.waitingFor} more players`}.`
      : "It starts soon.",
  ]
    .filter(Boolean)
    .join(" ");
}

// Why a seat is gone.
export function missedCheckInText(
  { session, held }: MissedCheckIn,
  canRejoin: boolean,
) {
  return [
    `You missed check-in for ${session}, so you lost your seat.`,
    held ? "Your card wasn’t charged." : null,
    canRejoin ? "You can join the line again." : null,
  ]
    .filter(Boolean)
    .join(" ");
}
