import type { FunctionReturnType } from "convex/server";
import type { useLatestStandings } from "./hooks";

import type { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Doc } from "@paper-pairings/backend/convex/_generated/dataModel";

export type RoundTimer = NonNullable<Doc<"tournamentClocks">["roundTimer"]>;

export type MyCurrentMatch = FunctionReturnType<
  typeof api.tournaments.player.getMyCurrentMatch
>;
export type MyAlertEvent = FunctionReturnType<
  typeof api.tournaments.player.getMyAlerts
>[number];
export type MyActiveMatch = Extract<MyCurrentMatch, { kind: "match" }>;
export type MyPlayerMeeting = Extract<
  MyCurrentMatch,
  { kind: "player_meeting" }
>;
export type MyDraft = Extract<MyCurrentMatch, { kind: "draft" }>;
export type MyMatchHistory = FunctionReturnType<
  typeof api.tournaments.player.getMyMatchHistory
>;
export type LatestStandings = Exclude<
  ReturnType<typeof useLatestStandings>,
  undefined
>;
export type StandingRow = NonNullable<LatestStandings>["rows"][number];
