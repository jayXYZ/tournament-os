// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { CurrentMatchCard } from './current-match-card'
import type { MyCurrentMatch } from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const names = ['Ada', 'Bo', 'Cy', 'Di', 'Eve', 'Flo', 'Gus', 'Hal']

function render(stage: 'drafting' | 'building', seatNumber: number) {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(
    <CurrentMatchCard
      live
      tournamentId={'event' as Id<'tournaments'>}
      currentMatch={
        {
          kind: 'draft',
          myRegistrationStatus: 'active',
          tournament: { lifecycle: 'upcoming', registration: 'open' },
          draft: {
            stage,
            phaseName: 'Phase 1',
            podNumber: 1,
            seatNumber,
            seats: names.map((name, index) => ({
              seatNumber: index + 1,
              name,
              left: name === 'Hal',
            })),
          },
        } as unknown as MyCurrentMatch
      }
    />,
  )
  return {
    text: host.textContent,
    seats: [...host.querySelectorAll('ol[aria-label="Draft table"] > li')].map(
      (seat) => ({
        text: seat.textContent,
        left: parseFloat((seat as HTMLElement).style.left),
        top: parseFloat((seat as HTMLElement).style.top),
      }),
    ),
  }
}

test.each([1, 4])(
  'the match card turns the table so seat %i is nearest the viewer',
  (mine) => {
    const { seats, text } = render('drafting', mine)
    expect(text).toContain(`Pod 1 · Seat ${mine}`)
    expect(seats).toHaveLength(8)
    expect(seats[mine - 1].text).toBe(`Seat ${mine}You`)
    expect(seats[7].text).toBe('Seat 8Left the event')
    // Nobody sits lower than the viewer, and the seat across is at the top.
    const tops = seats.map((seat) => seat.top)
    expect(tops.indexOf(Math.max(...tops))).toBe(mine - 1)
    expect(tops.indexOf(Math.min(...tops))).toBe((mine + 3) % 8)
    // Seats run clockwise: the next one is on the viewer's left.
    expect(seats[mine % 8].left).toBeLessThan(seats[mine - 1].left)
  },
)

test('the table stays up while decks are built', () => {
  const { seats, text } = render('building', 1)
  expect(text).toContain('Deck building')
  expect(seats).toHaveLength(8)
})
