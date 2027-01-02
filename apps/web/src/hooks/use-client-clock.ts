import {
  createClock,
  useClientClock as useSharedClientClock,
  useDeckClock as useSharedDeckClock,
  useHasPassed as useSharedHasPassed,
  useRoundTimer as useSharedRoundTimer,
} from '@paper-pairings/core'
import type { ClientClockOptions, RoundTimer } from '@paper-pairings/core'
import type { MatchTimeExtension } from '@paper-pairings/shared/timer-utils'

// The one clock behind every countdown and deadline on the website (see
// @paper-pairings/core clock.ts). It stops while the tab is hidden. Focus
// covers a computer that slept with the tab in view.
const clock = createClock({
  isVisible: () => document.visibilityState === 'visible',
  subscribe: (onChange) => {
    document.addEventListener('visibilitychange', onChange)
    window.addEventListener('focus', onChange)
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      window.removeEventListener('focus', onChange)
    }
  },
})

export function useClientClock(options?: ClientClockOptions) {
  return useSharedClientClock(clock, options)
}

export function useHasPassed(instant: number) {
  return useSharedHasPassed(clock, instant)
}

export function useRoundTimer(
  timer: RoundTimer | null | undefined,
  extension?: MatchTimeExtension | null,
) {
  return useSharedRoundTimer(clock, timer, { extension })
}

// The clock for anything judged against the card catalog. It also changes
// at a release's export time and at its nine-day limit.
export function useDeckClock({
  enabled = true,
  updatedAt,
}: { enabled?: boolean; updatedAt?: number } = {}) {
  return useSharedDeckClock(clock, useClientClock({ enabled }), {
    enabled,
    updatedAt,
  })
}
