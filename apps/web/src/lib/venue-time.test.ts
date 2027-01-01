import { Temporal } from '@js-temporal/polyfill'
import { expect, test } from 'vitest'
import {
  addDays,
  editedTimestamp,
  hoursWallTimes,
  parseWallTime,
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

test.each([
  '2027-02-30',
  '2027-01-01T24:00',
  '0000-01-01',
  '20277-03-06T10:00',
])('refuses %s, which no field can hold', (value) => {
  expect(parseWallTime(value)).toBeUndefined()
  expect(() => venueTimestamp(value, zone)).toThrow('Choose a valid time')
})

test('a zone this browser does not know gets the same message', () => {
  expect(() => venueTimestamp('2027-01-01T10:00', 'Mars/Olympus')).toThrow(
    'Choose a valid time in Mars/Olympus',
  )
})

test('days roll over months, leap years and clock changes, up to the last year', () => {
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  expect(addDays('2027-03-13', 7)).toBe('2027-03-20')
  expect(addDays('2027-12-31', 1)).toBe('2028-01-01')
  expect(addDays('9999-12-30', 7)).toBe('')
})

// The app once shipped this polyfill for the same arithmetic. It stays as the
// reference for zones with unusual clock changes.
test.each([
  'UTC',
  'America/New_York',
  'America/St_Johns',
  // Changes by half an hour.
  'Australia/Lord_Howe',
  'Asia/Kathmandu',
  // Winter time is the exception to its standard time.
  'Europe/Dublin',
  // Skipped December 30, 2011.
  'Pacific/Apia',
  // Changes around Ramadan.
  'Africa/Casablanca',
])('matches Temporal around clock changes in %s', (timeZone) => {
  const day = 86_400_000
  const hour = 3_600_000
  const changes = [
    // Before standard time, offsets had seconds.
    Date.parse('1850-06-01T12:00Z'),
    Date.parse('2027-06-01T12:00Z'),
  ]
  // 2011 has Samoa's skipped day.
  for (const year of [2011, 2026, 2027]) {
    let at = Temporal.PlainDate.from(`${year}-01-01`).toZonedDateTime(timeZone)
    for (;;) {
      const next = at.getTimeZoneTransition('next')
      if (!next || next.year > year) break
      changes.push(next.epochMilliseconds)
      at = next
    }
  }
  for (const change of changes) {
    for (
      let step = change - 1.5 * day;
      step < change + 1.5 * day;
      step += hour / 2
    ) {
      const expected = Temporal.Instant.fromEpochMilliseconds(step)
        .toZonedDateTimeISO(timeZone)
        .toPlainDateTime()
      expect(venueInput(step, timeZone)).toBe(
        expected.toString({ smallestUnit: 'minute' }),
      )
      const wall = new Date(step).toISOString().slice(0, 16)
      let instant: number | undefined
      try {
        instant = Temporal.PlainDateTime.from(wall).toZonedDateTime(timeZone, {
          disambiguation: 'reject',
        }).epochMilliseconds
      } catch {
        // Skipped or repeated.
      }
      if (instant === undefined)
        expect(() => venueTimestamp(wall, timeZone)).toThrow('repeated')
      else expect(venueTimestamp(wall, timeZone)).toBe(instant)
    }
  }
})
