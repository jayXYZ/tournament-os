import type { OnDemandHours } from '@paper-pairings/shared/event-start'

// Calendar arithmetic without a Temporal polyfill, which added 160 kB to every
// page that touched a venue time. A wall time is a clock reading with no zone,
// held as the epoch milliseconds the same reading has in UTC.
const DAY = 86_400_000

// Reads a date or datetime field. Undefined for a reading that doesn't exist
// (February 30) or a year outside 0001 to 9999, which a field can't hold.
export function parseWallTime(value: string) {
  if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d{1,3})?)?)?$/.test(value))
    return undefined
  const wall = Date.parse(value.length === 10 ? value : `${value}Z`)
  // Date rolls an impossible day into the next month.
  return inFieldRange(wall) &&
    new Date(wall).toISOString().startsWith(value.slice(0, 16))
    ? wall
    : undefined
}

export function inFieldRange(wall: number) {
  const year = new Date(wall).getUTCFullYear()
  return year >= 1 && year <= 9999
}

export function formatWallTime(wall: number) {
  return new Date(wall).toISOString().slice(0, -':00.000Z'.length)
}

// The day this many days after another, or '' when either can't be held.
export function addDays(day: string, days: number) {
  const wall = parseWallTime(day)
  if (wall === undefined) return ''
  const moved = wall + days * DAY
  return inFieldRange(moved) ? formatWallTime(moved).slice(0, 10) : ''
}

export function daysBetween(from: string, to: string) {
  return (parseWallTime(to)! - parseWallTime(from)!) / DAY
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>()

// Throws for a zone this browser doesn't know.
export function wallTimeAt(instant: number, timeZone: string) {
  let formatter = offsetFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
    })
    offsetFormatters.set(timeZone, formatter)
  }
  // "GMT", "GMT-05:00", or "GMT-04:56:02" before standard time.
  const name = formatter
    .formatToParts(instant)
    .find(({ type }) => type === 'timeZoneName')!.value
  const [, sign, hours = 0, minutes = 0, seconds = 0] =
    /^GMT(?:([+-])(\d\d):(\d\d)(?::(\d\d))?)?$/.exec(name)!
  const offset =
    (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000
  return instant + (sign === '-' ? -offset : offset)
}

export function venueInput(timestamp: number, timeZone: string) {
  // Match Date's truncation of fractional API milliseconds for display.
  return formatWallTime(wallTimeAt(Math.trunc(timestamp), timeZone))
}

// Undefined when the zone's clocks skip or repeat this wall time, or when this
// browser doesn't know the zone. Never silently move an event through a gap or
// pick a side of a fold.
function onlyInstantAt(wall: number, timeZone: string) {
  try {
    // The offsets a day either side cover both sides of a clock change.
    const instants = new Set(
      [wall - DAY, wall + DAY].map(
        (near) => wall - (wallTimeAt(near, timeZone) - near),
      ),
    )
    const matches = [...instants].filter(
      (instant) => wallTimeAt(instant, timeZone) === wall,
    )
    return matches.length === 1 ? matches[0] : undefined
  } catch {
    return undefined
  }
}

export function venueTimestamp(value: string, timeZone: string) {
  const wall = parseWallTime(value)
  const instant = wall === undefined ? undefined : onlyInstantAt(wall, timeZone)
  if (instant === undefined)
    throw new Error(
      `Choose a valid time in ${timeZone}. Avoid times skipped or repeated when the clocks change.`,
    )
  return instant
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
  if (!opens || !lastStart) return null
  const overnight = lastStart <= opens
  const lastDay = addDays(day, overnight ? 1 : 0)
  if (!lastDay) return null
  return {
    opensAt: `${day}T${opens}`,
    closesAt: `${lastDay}T${lastStart}`,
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
