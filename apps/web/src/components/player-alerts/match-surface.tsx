import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { MyAlertEvent } from '@paper-pairings/core'

type RegistrationId = MyAlertEvent['myRegistrationId']

// The player controller that is open, if any. It tells the alerts at the root
// whether the player can already see their match, and how to bring it into
// view without leaving the page.
type MatchSurface = {
  registrationId: RegistrationId
  onMatch: boolean
  open: () => void
}

const SurfaceContext = createContext<MatchSurface | null>(null)
const SetSurfaceContext = createContext<(surface: MatchSurface | null) => void>(
  () => {},
)

export function MatchSurfaceProvider({ children }: { children: ReactNode }) {
  const [surface, setSurface] = useState<MatchSurface | null>(null)
  return (
    <SetSurfaceContext.Provider value={setSurface}>
      <SurfaceContext.Provider value={surface}>
        {children}
      </SurfaceContext.Provider>
    </SetSurfaceContext.Provider>
  )
}

export function useAnnounceMatchSurface({
  registrationId,
  onMatch,
  open,
}: MatchSurface) {
  const setSurface = useContext(SetSurfaceContext)
  const latestOpen = useRef(open)
  useEffect(() => {
    latestOpen.current = open
  })
  useEffect(() => {
    setSurface({ registrationId, onMatch, open: () => latestOpen.current() })
    return () => setSurface(null)
  }, [setSurface, registrationId, onMatch])
}

export function useMatchSurface(registrationId: RegistrationId) {
  const surface = useContext(SurfaceContext)
  return surface?.registrationId === registrationId ? surface : null
}
