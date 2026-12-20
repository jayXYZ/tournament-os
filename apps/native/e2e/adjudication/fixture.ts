import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import type {
  LatestStandings,
  MyCurrentMatch,
  MyMatchHistory,
} from "@paper-pairings/core";
import { createContext, useContext } from "react";

export {
  describeDropConfirmation,
  displayPlayerName,
  formatGameScoreline,
  formatPercent,
  formatRecord,
  matchResultKindLabel,
  mutationErrorMessage,
  standingStatusLabel,
  userErrorMessage,
} from "@paper-pairings/core";

type Frame = {
  label: string;
  tournamentId: Id<"tournaments">;
  current: MyCurrentMatch;
  history: MyMatchHistory;
  standings: LatestStandings;
};
export const frames: Frame[] = require("./frames.json");
export const Selected = createContext(frames[0]);
export const useMyMatchHistory = () => useContext(Selected).history;
export const useLatestStandings = () => useContext(Selected).standings;
export const useDropSelf = () => async () => {
  throw new Error("Read only");
};
