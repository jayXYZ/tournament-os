import { Temporal } from '@js-temporal/polyfill'
import type { OnDemandHours } from '@paper-pairings/shared/event-start'

export function venueInput(timestamp: number, timeZone: string) {
  // Match Date's truncation of fractional API milliseconds for display.
  return Temporal.Instant.fromEpochMilliseconds(Math.trunc(timestamp))
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' })
}

export function venueTimestamp(value: string, timeZone: string) {
  try {
    // Never silently move an event through a gap or pick a side of a fold.
    return Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone, {
      disambiguation: 'reject',
    }).epochMilliseconds
  } catch {
    throw new Error(
      `Choose a valid time in ${timeZone}. Avoid times skipped or repeated when the clocks change.`,
    )
  }
}

// Keep the stored instant (including seconds and the side of a DST fold)
// when an edit hasn't changed the displayed wall time or zone.
export function editedTimestamp(
  value: string,
  zone: string,
  saved?: number,
  savedZone = zone,
) {
  return saved !== undefined &&
    zone === savedZone &&
    value === venueInput(saved, zone)
    ? saved
    : venueTimestamp(value, zone)
}

// An on-demand event's hours as a form holds them, in wall times at the venue.
export type VenueHours = { day: string; opens: string; lastStart: string }

export function venueHours(hours: OnDemandHours, timeZone: string): VenueHours {
  const [day, opens] = venueInput(hours.opensAt, timeZone).split('T')
  const [, lastStart] = venueInput(hours.closesAt, timeZone).split('T')
  return { day, opens, lastStart }
}

// A last start no later than the opening time falls on the next day. Null until
// all three are filled in, with a year a date field can hold (a browser lets
// someone type a longer one).
export function hoursWallTimes({ day, opens, lastStart }: VenueHours) {
  if (!/^\d{4}-/.test(day) || !opens || !lastStart) return null
  const overnight = lastStart <= opens
  const lastDay = Temporal.PlainDate.from(day).add({ days: overnight ? 1 : 0 })
  if (lastDay.year > 9999) return null
  return {
    opensAt: `${day}T${opens}`,
    closesAt: `${lastDay.toString()}T${lastStart}`,
    overnight,
  }
}

export function editedHours(
  value: VenueHours,
  zone: string,
  saved?: Partial<OnDemandHours>,
  savedZone = zone,
): OnDemandHours {
  const wall = hoursWallTimes(value)
  if (!wall)
    throw new Error('Choose a valid day, an opening time and a last start.')
  return {
    opensAt: editedTimestamp(wall.opensAt, zone, saved?.opensAt, savedZone),
    closesAt: editedTimestamp(wall.closesAt, zone, saved?.closesAt, savedZone),
  }
}
