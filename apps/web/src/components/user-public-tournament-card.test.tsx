// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { UserPublicTournamentCard } from './user-public-tournament-card'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const query = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({ useQuery: query }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}))

test('profile placement and round history follow separate permissions, including an open log', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const event = {
    tournamentId: 'event' as Id<'tournaments'>,
    tournamentPublicCode: 'ABC123',
    tournamentName: 'Open',
    format: 'standard',
    startDate: 0,
    timeZone: 'America/New_York',
    venue: {
      name: 'Union Hall',
      street: '4 Test St',
      city: 'Rye',
      region: 'NY',
      country: 'US',
      postalCode: '10580',
    },
  } as const
  try {
    act(() =>
      root.render(
        <UserPublicTournamentCard
          publicCode="123"
          result={{ ...event, registrationStatus: null, matchesVisible: true }}
        />,
      ),
    )
    expect(container.textContent).toContain(
      'Union Hall, 4 Test St, Rye, NY 10580, US',
    )
    expect(container.textContent).not.toMatch(/#|Unranked|pts|Dropped/)
    expect(container.textContent).not.toContain('No standings released')
    act(() => container.querySelector('button')!.click())
    expect(query).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('Loading round results')
    act(() =>
      root.render(
        <UserPublicTournamentCard
          publicCode="123"
          result={{
            ...event,
            registrationStatus: 'dropped',
            finalRank: 5,
            matchWins: 1,
            matchLosses: 1,
            matchDraws: 0,
            matchPoints: 3,
            matchesVisible: false,
          }}
        />,
      ),
    )
    expect(container.textContent).toContain('#5')
    expect(container.textContent).toContain('3 pts')
    expect(container.textContent).toContain('Dropped')
    expect(container.textContent).not.toContain('Loading round results')
    expect(container.querySelector('button')).toBeNull()
    expect(query).toHaveBeenCalledOnce()
    for (const matchesVisible of [true, false]) {
      act(() =>
        root.render(
          <UserPublicTournamentCard
            publicCode="123"
            result={{
              ...event,
              registrationStatus: null,
              matchesVisible,
              standingsPending: true,
            }}
          />,
        ),
      )
      expect(container.textContent).toContain(
        'No standings released for this player yet.',
      )
      expect(container.textContent).not.toMatch(/#|Unranked|pts|Dropped/)
      expect(!!container.querySelector('button')).toBe(matchesVisible)
    }
    expect(query).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
