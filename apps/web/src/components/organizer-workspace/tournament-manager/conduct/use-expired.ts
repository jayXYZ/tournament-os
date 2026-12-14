import { useEffect, useState } from 'react'
// An idle open dialog must also expire between server updates. Browser
// timeouts are signed 32-bit values, so check long deadlines in stages.
export function useExpired(cutoff: number | null | undefined) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (cutoff == null || cutoff <= now) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(86400000, Math.max(0, cutoff - Date.now())),
    )
    return () => clearTimeout(timer)
  }, [cutoff, now])
  return cutoff != null && cutoff <= now
}
