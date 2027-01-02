import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { MySeat } from '@paper-pairings/core'

type SessionId = MySeat['tournamentId']

const SeenContext = createContext<SessionId | null>(null)
const SetSeenContext = createContext<(session: SessionId | null) => void>(
  () => {},
)

// The session whose seat card the player has in front of them, if any. That
// card has its own Check in, so the alert at the root needn't cover it.
export function SeatSurfaceProvider({ children }: { children: ReactNode }) {
  const [seen, setSeen] = useState<SessionId | null>(null)
  return (
    <SetSeenContext.Provider value={setSeen}>
      <SeenContext.Provider value={seen}>{children}</SeenContext.Provider>
    </SetSeenContext.Provider>
  )
}

// For the card's element. It counts once it has been on screen, and until it
// leaves the page, so scrolling doesn't bring the alert back.
export function useAnnounceSeatCard(session: SessionId) {
  const setSeen = useContext(SetSeenContext)
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      setSeen(session)
    })
    observer.observe(card.current)
    return () => {
      observer.disconnect()
      setSeen(null)
    }
  }, [setSeen, session])
  return card
}

export function useSeatCardSeen(session: SessionId) {
  return useContext(SeenContext) === session
}
