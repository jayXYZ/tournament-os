// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { FunctionReference } from 'convex/server'
import type { Root } from 'react-dom/client'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// The event page's Public Results section (tournament-public-results.tsx):
// what it renders for each lifecycle and query answer, and which round it
// asks the server for as the viewer steps between rounds. Convex's useQuery
// is stubbed at its seam and records the arguments of every call.

const state = vi.hoisted(() => {
  const answers: {
    standings: unknown
    matches: (args: { roundId?: string; slice?: number }) => unknown
    calls: Array<{ name: string; args: unknown }>
  } = { standings: undefined, matches: () => undefined, calls: [] }
  return answers
})

vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = {
    useQuery: (query: FunctionReference<'query'>, args: unknown) => {
      const name = getFunctionName(query)
      state.calls.push({ name, args })
      if (name === 'tournaments/publicResults:getPublicStandings') {
        return state.standings
      }
      if (name === 'tournaments/publicResults:getPublicMatches') {
        return state.matches(args as { roundId?: string; slice?: number })
      }
      throw new Error(`Unexpected query ${name}`)
    },
  }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})

const { TournamentPublicResults } = await import('./tournament-public-results')

const roundId = (n: number) => `round-${n}` as Id<'tournamentRounds'>
const matchId = (n: number) => `match-${n}` as Id<'tournamentMatches'>

function player(name: string, gameWins: number | null = null) {
  return {
    name,
    isBye: false,
    gameWins,
    gameLosses: null,
    gameDraws: gameWins === null ? null : 0,
  }
}

function matchesFor(selected: number, roundCount = 2) {
  return {
    phases: [
      {
        phaseOrder: 1,
        phaseName: 'Phase 1',
        phaseType: 'swiss',
        rounds: Array.from({ length: roundCount }, (_, index) => ({
          roundId: roundId(index + 1),
          roundNumber: index + 1,
          roundName: `Round ${index + 1}`,
          roundStatus: index + 1 < roundCount ? 'completed' : 'in_progress',
        })),
      },
    ],
    round: {
      roundId: roundId(selected),
      roundNumber: selected,
      roundName: `Round ${selected}`,
      roundStatus: selected < roundCount ? 'completed' : 'in_progress',
      phaseOrder: 1,
      phaseType: 'swiss',
      slices: 1,
    },
    matches: [
      {
        matchId: matchId(1),
        tableNumber: 1,
        matchStatus: 'completed',
        resultKind: 'played',
        playerReported: true,
        players: [player('Ada', 2), player('Brook', 1)],
      },
      {
        matchId: matchId(2),
        tableNumber: 2,
        matchStatus: 'upcoming',
        resultKind: null,
        playerReported: false,
        players: [player('Cal'), player('Dee')],
      },
      {
        matchId: matchId(3),
        tableNumber: null,
        matchStatus: 'completed',
        resultKind: 'bye',
        playerReported: false,
        players: [
          {
            name: 'Eve',
            isBye: true,
            gameWins: 2,
            gameLosses: 0,
            gameDraws: 0,
          },
        ],
      },
    ],
  }
}

const standings = {
  standings: {
    roundNumber: 1,
    roundName: 'Round 1',
    rows: [
      {
        rank: 1,
        name: 'Ada',
        matchPoints: 3,
        matchWins: 1,
        matchLosses: 0,
        matchDraws: 0,
        opponentMatchWinPct: 0.33,
        gameWinPct: 0.667,
        opponentGameWinPct: 0.4,
        playoffStatus: 'not_started',
        eliminatedInRoundNumber: null,
      },
      {
        rank: 2,
        name: 'Brook',
        matchPoints: 0,
        matchWins: 0,
        matchLosses: 1,
        matchDraws: 0,
        opponentMatchWinPct: 1,
        gameWinPct: 0.333,
        opponentGameWinPct: 0.6,
        playoffStatus: 'not_started',
        eliminatedInRoundNumber: null,
      },
    ],
  },
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  state.calls = []
  state.standings = undefined
  state.matches = () => undefined
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function render(
  lifecycle: 'upcoming' | 'in_progress' | 'completed' | 'cancelled',
  publication = { pairings: true, standings: true, standingsOpen: true },
) {
  act(() => {
    root.render(
      <TournamentPublicResults
        publicCode="7K3M9Q"
        inviteCode="ABCDEFGHJK"
        publication={publication}
        lifecycle={lifecycle}
      />,
    )
  })
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim()
const text = () => clean(container.textContent)

function rows() {
  return Array.from(container.querySelectorAll('[role=listitem]')).map((item) =>
    clean(item.textContent),
  )
}

function search(value: string) {
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Find a player"]',
  )!
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    setValue.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function button(label: string) {
  const found = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  )
  if (!found) throw new Error(`${label} button not found`)
  return found
}

describe('before the event starts', () => {
  test('says where results will appear and asks the server for nothing', () => {
    render('upcoming')
    expect(text()).toContain(
      'Pairings and standings appear here when released.',
    )
    expect(state.calls).toEqual([])
  })
})

describe('a finished event', () => {
  const asked = (name: string) =>
    state.calls.filter((call) => call.name.endsWith(name)).at(-1)?.args

  test.each(['completed', 'cancelled'] as const)(
    'that is %s reads its standings once',
    (lifecycle) => {
      const publication = {
        pairings: false,
        standings: true,
        standingsOpen: true,
      }
      state.standings = standings
      render('in_progress', publication)
      render('in_progress', publication)
      expect(asked('getPublicStandings')).toMatchObject({
        publicCode: '7K3M9Q',
      })
      render(lifecycle, publication)
      render(lifecycle, publication)
      expect(asked('getPublicStandings')).toBe('skip')
      expect(text()).toContain('Brook')
    },
  )

  test('reads each round of matches once', () => {
    const publication = {
      pairings: true,
      standings: false,
      standingsOpen: false,
    }
    state.matches = (args) =>
      (args as unknown) === 'skip'
        ? undefined
        : matchesFor(args.roundId === roundId(1) ? 1 : 2)
    render('completed', publication)
    render('completed', publication)
    expect(asked('getPublicMatches')).toBe('skip')
    expect(text()).toContain('2 of 2 rounds')
    act(() => button('Previous round').click())
    expect(
      state.calls.filter(
        ({ args }) => (args as { roundId?: string }).roundId === roundId(1),
      ),
    ).not.toHaveLength(0)
    expect(asked('getPublicMatches')).toBe('skip')
    expect(text()).toContain('1 of 2 rounds')
  })

  test('keeps a round that loads in parts only once all of it is there', () => {
    const publication = {
      pairings: true,
      standings: false,
      standingsOpen: false,
    }
    const whole = matchesFor(2)
    const [ada, cal, eve] = whole.matches
    const sliced = { ...whole, round: { ...whole.round, slices: 2 } }
    let second: unknown
    state.matches = (args) =>
      (args as unknown) === 'skip'
        ? undefined
        : args.slice === 0
          ? { ...sliced, matches: [ada] }
          : second
    render('completed', publication)
    render('completed', publication)
    expect(rows()).toEqual([])
    expect(asked('getPublicMatches')).toMatchObject({ slice: 1 })

    second = { ...sliced, phases: [], matches: [eve, cal] }
    render('completed', publication)
    state.calls = []
    render('completed', publication)
    // Neither part is still subscribed.
    expect(state.calls.map(({ args }) => args)).toEqual(['skip'])
    expect(rows()).toHaveLength(3)

    // Under way again, it goes back to every part and shows no half round.
    second = undefined
    render('in_progress', publication)
    expect(asked('getPublicMatches')).toMatchObject({ slice: 1 })
    expect(rows()).toHaveLength(3)
  })

  test('keeps listening while reviewed standings are still to be released', () => {
    state.standings = { standings: null }
    render('completed')
    render('completed')
    expect(asked('getPublicStandings')).not.toBe('skip')
    state.standings = standings
    render('completed')
    expect(text()).toContain('Final standings')
  })
})

describe('matches', () => {
  test('a live event opens on the latest round, with each match as a score slip', () => {
    state.matches = () => matchesFor(2)
    render('in_progress')

    expect(state.calls.at(-1)).toEqual({
      name: 'tournaments/publicResults:getPublicMatches',
      args: {
        publicCode: '7K3M9Q',
        inviteCode: 'ABCDEFGHJK',
        roundId: undefined,
        slice: 0,
      },
    })
    expect(text()).toContain('Round 2')
    expect(text()).toContain('2 of 2 rounds')
    expect(text()).toContain('In progress')
    expect(rows()).toEqual([
      '1Ada vs BrookAda wins 2–1Player-reported',
      '2Cal vs DeeAwaiting',
      'ByeEve has the byeEve wins 2–0',
    ])
    expect(button('Next round').disabled).toBe(true)
  })

  test('stepping back asks for the earlier round, and forward returns to following the latest', () => {
    state.matches = (args) => matchesFor(args.roundId === roundId(1) ? 1 : 2)
    render('in_progress')

    act(() => button('Previous round').click())
    expect(state.calls.at(-1)?.args).toMatchObject({ roundId: roundId(1) })
    expect(text()).toContain('1 of 2 rounds')
    expect(text()).toContain('Finished')

    act(() => button('Next round').click())
    expect(state.calls.at(-1)?.args).toMatchObject({ roundId: undefined })
    expect(text()).toContain('2 of 2 rounds')
  })

  test('holds the previous round on screen while the next one loads', () => {
    state.matches = (args) =>
      args.roundId === roundId(1) ? undefined : matchesFor(2)
    render('in_progress')

    act(() => button('Previous round').click())
    expect(text()).toContain('Round 2')
    expect(rows()).toHaveLength(3)
  })

  test('the player search narrows the list by name', () => {
    state.matches = () => matchesFor(2)
    render('in_progress')
    search('dee')
    expect(rows()).toEqual(['2Cal vs DeeAwaiting'])
  })

  test('a typed letter draws the matches once, not again before they change', () => {
    const answer = matchesFor(2)
    let drawn = 0
    Object.defineProperty(answer.matches[0], 'tableNumber', {
      get: () => ++drawn,
    })
    state.matches = () => answer
    render('in_progress')
    const once = drawn
    expect(once).toBeGreaterThan(0)
    search('a')
    expect(drawn).toBe(once * 2)
  })

  test('a released round with no matches says so, not that a search missed', () => {
    state.matches = () => ({ ...matchesFor(2), matches: [] })
    render('in_progress')
    expect(text()).toContain('No matches in this round.')
    expect(text()).not.toContain('No players match your search.')
  })

  test('no released round yet says pairings are coming', () => {
    state.matches = () => ({ phases: [], round: null, matches: [] })
    render('in_progress')
    expect(text()).toContain('No pairings yet')
  })

  test('a cancelled event marks its unfinished matches as having no result', () => {
    state.matches = () => matchesFor(2)
    render('cancelled')
    // A cancelled event opens on standings; the matches tab is one click.
    act(() => {
      const tab = Array.from(container.querySelectorAll('[role="tab"]')).find(
        (candidate) => candidate.textContent === 'Matches',
      )!
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(text()).toContain('Not finished')
    expect(rows()).toContain('2Cal vs DeeNo result recorded')
  })

  test('a refused viewer sees nothing here', () => {
    state.matches = () => null
    render('in_progress')
    expect(rows()).toEqual([])
    expect(text()).not.toContain('No pairings yet')
  })
})

describe('standings', () => {
  test('a completed event opens on its final standings', () => {
    state.standings = standings
    render('completed')
    expect(text()).toContain('Final standings')
    expect(text()).toContain('After Round 1')
    const standingRows = Array.from(
      container.querySelectorAll('button[aria-expanded]'),
    ).map((row) => clean(row.textContent))
    expect(standingRows).toEqual(['1 Ada 1–0–0 3', '2 Brook 0–1–0 0'])
  })

  test('a completed event does not call an earlier release final', () => {
    state.standings = { standings: { ...standings.standings, final: false } }
    render('completed')
    expect(text()).toContain('After Round 1')
    expect(text()).not.toContain('Final standings')
  })

  test('before a round completes there are no standings yet', () => {
    state.standings = { standings: null }
    render('completed')
    expect(text()).toContain('No standings yet')
  })

  test('an event cancelled before play promises nothing', () => {
    state.standings = { standings: null }
    state.matches = () => ({ phases: [], round: null, matches: [] })
    render('cancelled')
    expect(text()).toContain('No standings were released before cancellation.')
    expect(text()).not.toContain('No standings yet')
    act(() => {
      const tab = Array.from(container.querySelectorAll('[role="tab"]')).find(
        (candidate) => candidate.textContent === 'Matches',
      )!
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(text()).toContain(
      'The event was cancelled before any pairings were released.',
    )
    expect(text()).not.toContain('No pairings yet')
  })
})

test('an account change drops the loaded matches and skips both restricted queries', () => {
  state.matches = () => matchesFor(2)
  render('in_progress')
  expect(rows()).toHaveLength(3)
  state.calls = []
  render('in_progress', {
    pairings: false,
    standings: false,
    standingsOpen: false,
  })
  expect(text()).toContain('Only registered players')
  expect(rows()).toEqual([])
  expect(state.calls).toEqual([])
})

test('restricted matches leave the last completed standings open', () => {
  state.standings = standings
  render('in_progress', {
    pairings: false,
    standings: true,
    standingsOpen: true,
  })
  expect(text()).toContain('Only registered players can see pairings')
  expect(text()).toContain('After Round')
  expect(
    state.calls.every((call) => call.name.endsWith('getPublicStandings')),
  ).toBe(true)
})

test('a large round loads in parts and reads as one list', () => {
  const whole = matchesFor(2)
  const [ada, cal, eve] = whole.matches
  const sliced = { ...whole, round: { ...whole.round, slices: 2 } }
  let second: unknown
  state.matches = ({ roundId: asked, slice }) =>
    slice === 0
      ? { ...sliced, matches: [ada] }
      : asked === sliced.round.roundId
        ? second
        : null
  render('in_progress')
  // Half a round would read as the whole of it.
  expect(rows()).toEqual([])

  // Withdrawn meanwhile, so this part answers for the round before.
  second = { ...matchesFor(1), phases: [], matches: [cal] }
  render('in_progress')
  expect(rows()).toEqual([])

  second = { ...sliced, phases: [], matches: [eve, cal] }
  render('in_progress')
  expect(rows()).toEqual([
    'ByeEve has the byeEve wins 2–0',
    '1Ada vs BrookAda wins 2–1Player-reported',
    '2Cal vs DeeAwaiting',
  ])
})

test('a withdrawn round goes at once, even while the round before it loads', () => {
  const current = matchesFor(2)
  const inParts = (whole: typeof current) => ({
    ...whole,
    round: { ...whole.round, slices: 2 },
  })
  state.matches = ({ slice }) => ({
    ...inParts(current),
    matches: slice === 0 ? current.matches.slice(0, 1) : [],
  })
  render('in_progress')
  expect(rows()).toHaveLength(1)

  // The same round with a part missing keeps what it showed.
  state.matches = ({ slice }) => (slice === 0 ? inParts(current) : undefined)
  render('in_progress')
  expect(rows().length).toBeGreaterThan(0)
  expect(text()).toContain('Round 2')

  const earlier = inParts(matchesFor(1, 1))
  state.matches = ({ slice }) => (slice === 0 ? earlier : undefined)
  render('in_progress')
  expect(rows()).toEqual([])
  expect(text()).not.toContain('Round 2')
})

test('a completed event with restricted standings opens on the matches', () => {
  state.matches = () => matchesFor(2)
  render('completed', {
    pairings: true,
    standings: false,
    standingsOpen: false,
  })
  expect(text()).toContain('Only registered players can see standings')
  expect(rows()).toHaveLength(3)
  expect(
    state.calls.every((call) => call.name.endsWith('getPublicMatches')),
  ).toBe(true)
})

test.each([
  ['open standings share one query with every player', true, undefined],
  ['a private event keeps the invitation', false, 'ABCDEFGHJK'],
])('%s', (_name, standingsOpen, inviteCode) => {
  state.standings = standings
  render('in_progress', { pairings: false, standings: true, standingsOpen })
  expect(state.calls.at(-1)).toEqual({
    name: 'tournaments/publicResults:getPublicStandings',
    args: { publicCode: '7K3M9Q', inviteCode },
  })
})
