import {
  createClock,
  useClientClock as useSharedClientClock,
  useDeckClock as useSharedDeckClock,
  useRoundTimer as useSharedRoundTimer,
} from "@paper-pairings/core";
import type { ClientClockOptions, RoundTimer } from "@paper-pairings/core";
import type { MatchTimeExtension } from "@paper-pairings/shared/timer-utils";
import { AppState } from "react-native";

// The one clock behind every countdown and deadline in the app (see
// @paper-pairings/core clock.ts). It stops in the background. An inactive app
// can still be in view, under Control Center or in the app switcher.
const clock = createClock({
  isVisible: () => AppState.currentState !== "background",
  subscribe: (onChange) => {
    const subscription = AppState.addEventListener("change", onChange);
    return () => subscription.remove();
  },
});

export function useClientClock(options?: ClientClockOptions) {
  return useSharedClientClock(clock, options);
}

// The clock for anything judged against the card catalog.
export function useDeckClock() {
  return useSharedDeckClock(clock, useClientClock());
}

// Pass `enabled: false` while the countdown is mounted under another tab.
export function useRoundTimer(
  timer: RoundTimer | null | undefined,
  options: { extension?: MatchTimeExtension | null; enabled: boolean },
) {
  return useSharedRoundTimer(clock, timer, options);
}
