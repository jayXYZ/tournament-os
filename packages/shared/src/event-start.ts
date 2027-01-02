// An on-demand event (CONTEXT.md "On-demand Event") is a line of waiting
// players. It creates a session whenever enough are waiting, within the hours
// its organizer set, both inclusive: when registration opens, and the last
// start. Its startDate is closesAt, which keeps "upcoming" searches and date
// filters honest. Its sessions are ordinary events with their own start.
export type OnDemandHours = {
  opensAt: number;
  closesAt: number;
};

type MaybeWaiting = {
  lifecycle: string;
  onDemand?: OnDemandHours;
};

// The hours an on-demand event is still waiting on, or null once it has ended or
// never waited at all.
export function onDemandHours(event: MaybeWaiting): OnDemandHours | null {
  return event.lifecycle === "setup" || event.lifecycle === "upcoming"
    ? (event.onDemand ?? null)
    : null;
}

export function awaitsOnDemandStart(event: MaybeWaiting) {
  return onDemandHours(event) !== null;
}

// Players register within these hours, so a card hold never outlives its bank's
// limit and a convention pass is checked against a real date.
export function onDemandRegistration(
  event: MaybeWaiting,
  now: number,
): "early" | "open" | "over" {
  const hours = onDemandHours(event);
  if (!hours) return "open";
  return now < hours.opensAt ? "early" : now > hours.closesAt ? "over" : "open";
}

// How long a player has to check in unless the organizer changes it.
export const DEFAULT_CHECK_IN_MINUTES = 5;

// The most players an on-demand event can put in one session. One transaction
// moves them all.
export const MAX_SESSION_PLAYERS = 64;

// Far more than a day of sessions could seat. Only a safeguard: a line is read
// whole to give out seats.
export const MAX_LINE = 500;

// How many players an event can hold at once. A line takes more than one
// session's worth, since playerCapacity is the size of each.
export function entryLimit(event: {
  playerCapacity: number;
  onDemand?: OnDemandHours;
}) {
  return event.onDemand ? MAX_LINE : event.playerCapacity;
}

// Whether a player could enter right now.
export function hasOpenSeat(
  event: MaybeWaiting & {
    registration: "open" | "closed";
    playerCapacity: number;
  },
  registered: number,
  now: number,
) {
  return (
    event.lifecycle === "upcoming" &&
    event.registration === "open" &&
    onDemandRegistration(event, now) === "open" &&
    registered < entryLimit(event)
  );
}

// When an upcoming event will let players register, or null while it does or if
// nobody has set a time: the time its organizer scheduled, or the start of an
// on-demand event's hours.
export function registrationOpening(
  event: MaybeWaiting & {
    registration: "open" | "closed";
    registrationOpensAt?: number;
  },
  now: number,
): number | null {
  if (event.lifecycle !== "upcoming") return null;
  if (event.registration === "closed") return event.registrationOpensAt ?? null;
  return onDemandRegistration(event, now) === "early"
    ? event.onDemand!.opensAt
    : null;
}

// When registration will close by itself, or null once it's closed or if nobody
// set a time. A closed event that is still to open closes after that.
export function registrationClosing(
  event: MaybeWaiting & {
    registration: "open" | "closed";
    registrationOpensAt?: number;
    registrationClosesAt?: number;
  },
): number | null {
  return event.lifecycle === "upcoming" &&
    (event.registration === "open" || event.registrationOpensAt !== undefined)
    ? (event.registrationClosesAt ?? null)
    : null;
}

// What a list or heading says about an upcoming event's registration. "early"
// means it has a time to open.
export type RegistrationStatus = "open" | "early" | "closed";

export function registrationStatus(
  event: Parameters<typeof registrationOpening>[0],
  now: number,
): RegistrationStatus {
  if (registrationOpening(event, now) !== null) return "early";
  return event.lifecycle === "upcoming" &&
    event.registration === "open" &&
    onDemandRegistration(event, now) === "open"
    ? "open"
    : "closed";
}

// Both styles name the day once, or both days when the hours cross midnight. The
// long one also names the zone. Built from parts because Hermes has no
// formatRange. Without a zone, the times are the viewer's own.
export function formatOnDemandHours(
  { opensAt, closesAt }: OnDemandHours,
  timeZone: string | undefined,
  style: "short" | "long",
) {
  const day = (instant: number) => formatDay(instant, timeZone, style);
  const opens = `${day(opensAt)}, ${formatTime(opensAt, timeZone)}`;
  const last = formatTime(closesAt, timeZone, style === "long");
  return day(opensAt) === day(closesAt)
    ? `${opens}–${last}`
    : `${opens} – ${day(closesAt)}, ${last}`;
}

// When registration opens or closes, in full.
export function formatOpening(instant: number, timeZone: string) {
  return `${formatDay(instant, timeZone, "long")} at ${formatTime(instant, timeZone, true)}`;
}

function formatDay(
  instant: number,
  timeZone: string | undefined,
  style: "short" | "long",
) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: style,
    month: style,
    day: "numeric",
    ...(style === "long" && { year: "numeric" }),
  }).format(instant);
}

function formatTime(
  instant: number,
  timeZone: string | undefined,
  named = false,
) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    ...(named && { timeZoneName: "short" }),
  }).format(instant);
}

// The hours of an on-demand event that never started, or null once startDate is
// a real start. One cancelled while waiting keeps its hours, so its last start
// never reads as a start time.
export function unstartedOnDemandHours(event: {
  startDate: number;
  onDemand?: OnDemandHours;
}) {
  return event.onDemand && event.startDate === event.onDemand.closesAt
    ? event.onDemand
    : null;
}

// What stands in for a start time until an on-demand event starts.
export function onDemandStartLabel(
  event: { startDate: number; onDemand?: OnDemandHours; timeZone?: string },
  style: "short" | "long",
) {
  const hours = unstartedOnDemandHours(event);
  return (
    hours && `On demand · ${formatOnDemandHours(hours, event.timeZone, style)}`
  );
}

// No event's hours are longer (model/onDemand.ts): they end by the same time the
// next day. A clock change adds an hour, or two at Troll station in Antarctica.
export const LONGEST_DAY_MS = 26 * 60 * 60 * 1000;

// Whether an event could start within a searched range, both ends inclusive.
// An on-demand event could start at any point in its hours, so a viewer in
// another time zone finds it under each of their own days that it touches.
export function startsWithin(
  event: { startDate: number; onDemand?: OnDemandHours },
  { from = -Infinity, to = Infinity }: { from?: number; to?: number },
) {
  const hours = unstartedOnDemandHours(event);
  return (
    (hours?.opensAt ?? event.startDate) <= to &&
    (hours?.closesAt ?? event.startDate) >= from
  );
}
