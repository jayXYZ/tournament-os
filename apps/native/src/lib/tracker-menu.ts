import { createContext } from "react";
import type { Side } from "./life-history";

export type TrackerMenuSide = Side | null;

// The tracker and its parent navigator share one menu selection. Closing
// the menu also puts the tracker back into full-screen mode.
export const TrackerMenuContext = createContext<{
  side: TrackerMenuSide;
  select: (side: TrackerMenuSide) => void;
}>({ side: null, select: () => {} });

export type PlayerTabsProps = {
  hidden: boolean;
  trackerListeners: { tabPress: () => void; blur: () => void };
};
