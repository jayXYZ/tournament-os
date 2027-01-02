// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { MoreTab } from './more-tab'
import { StandingsList } from './standings-list'
import type * as Core from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

type Frame = {
  label: string
  tournamentId: Id<'tournaments'>
  current: Core.MyCurrentMatch | undefined
  history: Core.MyMatchHistory
  standings: Core.LatestStandings
}
let frame: Frame
vi.mock('@paper-pairings/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  useMyMatchHistory: () => frame.history,
  useLatestStandings: () => frame.standings,
}))
vi.mock('@paper-pairings/core/player-writes', () => ({
  useDropSelf: () => vi.fn(),
}))
vi.mock('@/components/settings/notifications', () => ({
  EventNotifications: () => null,
}))

test.each(['win', 'loss'] as const)(
  'only the awarded %s carries the DQ marker',
  (result) => {
    const entry = {
      roundNumber: 1,
      roundName: 'Round 1',
      isBye: false,
      opponentName: 'Player 2',
      result,
      myGameWins: result === 'win' ? 2 : 0,
      myGameLosses: result === 'win' ? 0 : 2,
      myGameDraws: 0,
    }
    frame = {
      label: 'DQ',
      tournamentId: 'event' as Id<'tournaments'>,
      current: undefined,
      standings: null,
      history: [
        { ...entry, resultKind: 'played' },
        { ...entry, roundNumber: 2, roundName: 'Round 2', resultKind: 'dq' },
      ],
    }
    const score = result === 'win' ? '2–0' : '0–2'
    const markup = renderToStaticMarkup(
      <MoreTab
        tournamentId={frame.tournamentId}
        publicCode="ABC123"
        collectsDecklists={false}
        myDecklist={null}
        currentMatch={frame.current}
      />,
    )
    const container = document.createElement('div')
    container.innerHTML = markup
    expect(container.textContent).toContain(
      'R1Player 2' + score + (result === 'win' ? 'Win' : 'Loss'),
    )
    expect(container.textContent).toContain('R2Player 2' + score + ' · DQ')
    expect(container.textContent.match(/DQ/g)).toHaveLength(1)
  },
)

if (process.env.PLAYER_PARITY === '1')
  test('render the native replay on web', async () => {
    const frames: Array<Frame> = JSON.parse(
      readFileSync('../native/e2e/adjudication/frames.json', 'utf8'),
    )
    expect(frames).toHaveLength(18)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    try {
      for (frame of frames) {
        await act(() =>
          root.render(
            <div key={frame.label}>
              <MoreTab
                tournamentId={frame.tournamentId}
                publicCode="ABC123"
                collectsDecklists={false}
                myDecklist={null}
                currentMatch={frame.current}
              />
              <StandingsList
                event={{
                  tournament: {
                    _id: frame.tournamentId,
                    publicCode: 'ABC123',
                    lifecycle: 'in_progress',
                  },
                  publication: { standingsOpen: true },
                }}
              />
            </div>,
          ),
        )
        const rows = container.querySelectorAll<HTMLButtonElement>('li button')
        await act(() => rows.forEach((row) => row.click()))
        for (const row of rows) {
          expect(row.getAttribute('aria-expanded')).toBe('true')
          expect(row.textContent).toMatch(/OMW .* · GW .* · OGW /)
        }
        const text = container.textContent
        expect(text).not.toMatch(/Staff only|@/)
        expect(text.includes('No standings yet')).toBe(!frame.standings)
        expect(text.includes('Disqualified')).toBe(
          frame.current?.myRegistrationStatus === 'disqualified',
        )
        expect(text.match(/ · DQ/g) ?? []).toHaveLength(
          frame.history.filter((entry) => entry.resultKind === 'dq').length,
        )
        expect(text.match(/Missed round/g) ?? []).toHaveLength(
          frame.history.filter((entry) => entry.missedRound).length,
        )
        expect(text.includes('Double loss')).toBe(
          frame.history.some(
            (entry) =>
              entry.result === 'loss' &&
              entry.myGameWins === 0 &&
              entry.myGameLosses === 0 &&
              entry.myGameDraws === 0,
          ),
        )
        process.stdout.write(frame.label + ' ' + text + '\n')
        expect(rows).toHaveLength(frame.standings?.rows.length ?? 0)
      }
    } finally {
      await act(() => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })
