import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react'
import { renderToString } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { PlayerAlerts } from './player-alerts/player-alerts'
import { TournamentPublicPageContent } from './tournament-public-page'
import type { ReactNode } from 'react'
import type { PrefetchedEvent } from '@/lib/server-prefetch'
import type * as Router from '@tanstack/react-router'

// Runs without a DOM, as the server does.
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({
    userId: 'player',
    user: { email: 'p@example.com' },
    loading: true,
  }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof Router>()),
  useHydrated: () => false,
  useLocation: () => false,
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}))

const useAuth = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: () => Promise.resolve(null),
})

test('rendering on the server opens no socket, which nothing would close', () => {
  const open = vi.fn()
  const client = new ConvexReactClient('https://demo.convex.cloud', {
    webSocketConstructor: open as unknown as typeof WebSocket,
  })
  const event = {
    tournament: {
      _id: 'cup',
      name: 'Cup',
      publicCode: 'CUPCUP',
      format: 'standard',
      lifecycle: 'in_progress',
      registration: 'closed',
      visibility: 'public',
      startDate: 0,
      timeZone: 'UTC',
      playerCapacity: 8,
      roundTimer: { kind: 'running', endsAt: 1, durationMs: 1 },
    },
    publication: { pairings: true, standings: true, standingsOpen: true },
    organizationName: null,
    organizerReviewed: true,
    suspended: false,
    registeredCount: 1,
    convention: { name: 'Con', publicCode: 'CONCON' },
    badgeGate: null,
    series: null,
    joinAccess: { invited: false, canClaim: false },
  } as unknown as PrefetchedEvent['event']
  const html = renderToString(
    <ConvexProviderWithAuth client={client} useAuth={useAuth}>
      <PlayerAlerts />
      <TournamentPublicPageContent
        publicCode="CUPCUP"
        prefetched={{ now: 0, event }}
      />
    </ConvexProviderWithAuth>,
  )
  expect(html).toContain('Cup')
  expect(open).not.toHaveBeenCalled()
  // The client would have used it.
  client.connectionState()
  expect(open).toHaveBeenCalled()
})
