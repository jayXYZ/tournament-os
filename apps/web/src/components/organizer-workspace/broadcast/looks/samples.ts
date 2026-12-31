import type {
  CommentaryData,
  MatchData,
  TemplateData,
} from '@paper-pairings/broadcast-renderer'
import type { TemplateKind } from '@paper-pairings/shared/broadcast-look'

// Stand-in data for the editors. The long set is what a real event brings
// sooner or later: names that fill a line, three-digit life and overtime.
export const SAMPLES = {
  typical: 'Typical',
  long: 'Long names',
  empty: 'Between matches',
} as const
export type SampleName = keyof typeof SAMPLES

const LONG = 'Bartholomew Montgomery-Featherstonehaugh III'
const palette = 'dark'
const clock = { kind: 'paused', remainingMs: 1_527_000 } as const
const event = 'Harvest Open'
const commentators = ['Ada Lovelace', 'Grace Hopper']

const matches: Record<SampleName, MatchData> = {
  typical: {
    palette,
    event,
    commentators,
    match: {
      round: 'Round 7',
      bestOf: 3,
      clock,
      extensionMs: null,
      players: [
        {
          name: 'Alan Turing',
          deck: 'Izzet Phoenix',
          record: '5-1',
          life: 17,
          gamesWon: 1,
        },
        {
          name: 'Barbara Liskov',
          deck: 'Golgari Midrange',
          record: '5-0-1',
          life: 20,
          gamesWon: 0,
        },
      ],
    },
  },
  long: {
    palette,
    event: 'Harvest Open Regional Championship Qualifier 2026',
    commentators: [...commentators, LONG, 'Edsger Dijkstra'],
    match: {
      round: 'Quarterfinals',
      bestOf: 5,
      clock: { kind: 'paused', remainingMs: -605_000 },
      extensionMs: 300_000,
      players: [
        {
          name: LONG,
          deck: 'Four-Color Omnath Elementals',
          record: '10-10-10',
          life: 124,
          gamesWon: 2,
        },
        {
          name: '山田 太郎',
          deck: 'Temur Underworld Breach Combo',
          record: '10-10-10',
          life: -13,
          gamesWon: 3,
        },
      ],
    },
  },
  empty: { palette, event, commentators: [], match: null },
}

const talking = (names: Array<string>): CommentaryData['commentators'] =>
  names.map((name, index) => ({
    name,
    detail: index % 2 ? 'they/them' : '@handle',
  }))
const commentary: Record<SampleName, CommentaryData> = {
  typical: {
    palette,
    event,
    round: 'Round 7',
    layout: 'bar',
    commentators: talking(commentators),
  },
  long: {
    palette,
    event: matches.long.event,
    round: 'Quarterfinals',
    layout: 'bar',
    commentators: talking(matches.long.commentators),
  },
  empty: {
    palette,
    event,
    round: null,
    layout: 'bar',
    commentators: talking(['Ada Lovelace']),
  },
}

export function sampleFor(kind: TemplateKind, name: SampleName): TemplateData {
  switch (kind) {
    case 'match':
      return { kind, data: matches[name] }
    case 'commentary':
      return { kind, data: commentary[name] }
    case 'timer':
      return {
        kind,
        data: {
          palette,
          label: name === 'long' ? 'Quarterfinals' : 'Round 7',
          clock: matches[name].match?.clock ?? clock,
        },
      }
    case 'card':
      return {
        kind,
        data: {
          palette,
          card: {
            name:
              name === 'long'
                ? 'Asmoranomardicadaistinaculdacar'
                : 'Lightning Bolt',
            // Its name stands in for the picture.
            image: '',
          },
        },
      }
  }
}
