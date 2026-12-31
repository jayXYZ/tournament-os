import { Temporal } from '@js-temporal/polyfill'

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

// An instant on a calendar day at the venue. The server takes the whole day
// around it, and no zone skips or repeats noon.
export function venueDayTimestamp(day: string, timeZone: string) {
  return venueTimestamp(`${day}T12:00`, timeZone)
}

export function venueDay(timestamp: number, timeZone: string) {
  return venueInput(timestamp, timeZone).slice(0, 10)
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
