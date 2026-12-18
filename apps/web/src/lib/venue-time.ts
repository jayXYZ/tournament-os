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
