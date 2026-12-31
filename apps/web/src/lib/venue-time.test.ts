import { expect, test } from 'vitest'
import {
  editedTimestamp,
  hoursWallTimes,
  venueInput,
  venueTimestamp,
} from './venue-time'
import { formatTournamentDateLong } from '@/components/tournaments/tournament-display'

const zone = 'America/New_York'

test('fractional API milliseconds do not break venue inputs or round into the next minute', () => {
  expect(venueInput(Date.parse('2027-01-01T15:30:59.999Z') + 0.5, zone)).toBe(
    '2027-01-01T10:30',
  )
})

test.each([
  ['2027-03-13T10:30', '2027-03-13T15:30Z'],
  ['2027-03-14T10:30', '2027-03-14T14:30Z'],
  ['2027-11-07T10:30', '2027-11-07T15:30Z'],
])('a remote organizer can edit and display %s in venue time', (wall, utc) => {
  const instant = venueTimestamp(wall, zone)
  expect(instant).toBe(Date.parse(utc))
  expect(venueInput(instant, zone)).toBe(wall)
  expect(formatTournamentDateLong(instant, zone)).toMatch(
    /10:30 AM .*America\/New_York/,
  )
  expect(venueTimestamp(wall, 'Asia/Tokyo')).not.toBe(instant)
})

test.each(['2027-03-14T02:30', '2027-11-07T01:30'])(
  'rejects skipped or repeated venue time %s',
  (wall) => {
    expect(() => venueTimestamp(wall, zone)).toThrow('skipped or repeated')
  },
)

test('a ticket edit preserves an untouched repeated time including seconds but rejects a new ambiguous time', () => {
  const second = Date.parse('2027-11-07T06:30:29Z')
  expect(editedTimestamp('2027-11-07T01:30', zone, second)).toBe(second)
  expect(() =>
    editedTimestamp('2027-11-07T01:30', zone, second, 'UTC'),
  ).toThrow('repeated')
  expect(() => editedTimestamp('2027-03-14T02:10', zone, second)).toThrow(
    'skipped',
  )
})

test('hours need a day a date field can hold', () => {
  const at = (day: string) =>
    hoursWallTimes({ day, opens: '18:00', lastStart: '02:00' })
  expect(at('2027-12-31')).toEqual({
    opensAt: '2027-12-31T18:00',
    closesAt: '2028-01-01T02:00',
    overnight: true,
  })
  expect(at('')).toBeNull()
  expect(at('20271-03-06')).toBeNull()
  expect(at('9999-12-31')).toBeNull()
})
