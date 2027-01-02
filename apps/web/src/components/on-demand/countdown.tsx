import { formatTimer } from '@paper-pairings/shared/timer-utils'
import { useClientClock } from '@/hooks/use-client-clock'

// Time left to check in. On its own, so a tick renders nothing else.
export function Countdown({ by }: { by: number }) {
  const now = useClientClock({ resolutionMs: 1000 })
  return (
    <span role="timer" className="tabular-nums">
      {formatTimer(Math.max(by - now, 0))}
    </span>
  )
}
