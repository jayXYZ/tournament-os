// An on-demand event (CONTEXT.md "On-demand Event") runs on one day but starts
// whenever it fills. The bounds are that day in the event's time zone, both
// inclusive. While the event waits, its startDate is closesAt: the latest it
// could begin, which keeps "upcoming" searches and date filters honest. The
// real start replaces it when play begins.
export type OnDemandDay = {
  opensAt: number;
  closesAt: number;
};

type MaybeWaiting = {
  lifecycle: string;
  onDemand?: OnDemandDay;
  draftStarted?: boolean;
};

// The day an on-demand event is still waiting on, or null once it has started,
// ended or never waited at all. Seating the first draft starts a draft event,
// before its lifecycle leaves registration.
export function onDemandDay(event: MaybeWaiting): OnDemandDay | null {
  return !event.draftStarted &&
    (event.lifecycle === "setup" || event.lifecycle === "registration")
    ? (event.onDemand ?? null)
    : null;
}

export function awaitsOnDemandStart(event: MaybeWaiting) {
  return onDemandDay(event) !== null;
}

// Players register on the day itself, so a card hold never outlives its bank's
// limit and a convention pass is checked against a real date.
export function onDemandRegistration(
  event: MaybeWaiting,
  now: number,
): "early" | "open" | "over" {
  const day = onDemandDay(event);
  if (!day) return "open";
  return now < day.opensAt ? "early" : now > day.closesAt ? "over" : "open";
}

// Whether a player could take a seat right now.
export function hasOpenSeat(
  event: MaybeWaiting & { playerCapacity: number },
  registered: number,
  now: number,
) {
  return (
    event.lifecycle === "registration" &&
    !event.draftStarted &&
    onDemandRegistration(event, now) === "open" &&
    registered < event.playerCapacity
  );
}

// An instant to show the day from. Midnight can fall on the day before where
// the device's time zone rules differ from the server's.
export function onDemandMidday({ opensAt, closesAt }: OnDemandDay) {
  return Math.trunc((opensAt + closesAt) / 2);
}

export function formatOnDemandDay(
  day: OnDemandDay,
  timeZone: string,
  style: "short" | "long",
) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: style,
    month: style,
    day: "numeric",
    ...(style === "long" && { year: "numeric" }),
  }).format(onDemandMidday(day));
}

// The day of an on-demand event that never started, or null once startDate is
// a real start. One cancelled while waiting keeps its day, so it never reads
// as due at 11:59 PM.
export function unstartedOnDemandDay(event: {
  startDate: number;
  onDemand?: OnDemandDay;
}) {
  return event.onDemand && event.startDate === event.onDemand.closesAt
    ? event.onDemand
    : null;
}

// What stands in for a start time until an on-demand event starts.
export function onDemandStartLabel(
  event: { startDate: number; onDemand?: OnDemandDay; timeZone: string },
  style: "short" | "long",
) {
  const day = unstartedOnDemandDay(event);
  return day && `On demand · ${formatOnDemandDay(day, event.timeZone, style)}`;
}

// No calendar day is longer: a clock change adds an hour, or two at Troll
// station in Antarctica.
export const LONGEST_DAY_MS = 26 * 60 * 60 * 1000;

// Whether an event could start within a searched range, both ends inclusive.
// An on-demand event could start at any point in its day, so a viewer in
// another time zone finds it under each of their own days that it touches.
export function startsWithin(
  event: { startDate: number; onDemand?: OnDemandDay },
  { from = -Infinity, to = Infinity }: { from?: number; to?: number },
) {
  const day = unstartedOnDemandDay(event);
  return (
    (day?.opensAt ?? event.startDate) <= to &&
    (day?.closesAt ?? event.startDate) >= from
  );
}
