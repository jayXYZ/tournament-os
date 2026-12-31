import { createContext } from "react";
import type { Side } from "./life-history";

export type TrackerMenuSide = Side | null;

// The tracker and its parent navigator share this state. The tab bar hides
// while players are counting, and shows with the start choice or a menu.
export const TrackerMenuContext = createContext<{
  side: TrackerMenuSide;
  select: (side: TrackerMenuSide) => void;
  playing: boolean;
  play: () => void;
  // The device's own inset, without the tab bar.
  bottomInset: number;
}>({
  side: null,
  select: () => {},
  playing: false,
  play: () => {},
  bottomInset: 0,
});

export type PlayerTabsProps = {
  hidden: boolean;
  trackerListeners: { tabPress: () => void };
};
