// An on-demand event (CONTEXT.md "On-demand Event") runs on one day but starts
// whenever it fills. The bounds are that day in the event's time zone, both
// inclusive. While the event waits, its startDate is closesAt: the latest it
// could begin, which keeps "upcoming" searches and date filters honest. The
// real start replaces it when play begins.
export type OnDemandDay = { opensAt: number; closesAt: number };

type MaybeWaiting = { lifecycle: string; onDemand?: OnDemandDay };

// The day an on-demand event is still waiting on, or null once it has started,
// ended or never waited at all.
export function onDemandDay(event: MaybeWaiting): OnDemandDay | null {
  return event.lifecycle === "setup" || event.lifecycle === "registration"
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

export function formatOnDemandDay(
  day: Pick<OnDemandDay, "opensAt">,
  timeZone: string,
  style: "short" | "long",
) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: style,
    month: style,
    day: "numeric",
    ...(style === "long" && { year: "numeric" }),
  }).format(day.opensAt);
}

// What stands in for a start time until an on-demand event starts. Null once
// startDate is a real start. One cancelled before it started keeps showing its
// day, so it never reads as due at 11:59 PM.
export function onDemandStartLabel(
  event: { startDate: number; onDemand?: OnDemandDay; timeZone: string },
  style: "short" | "long",
) {
  return event.onDemand && event.startDate === event.onDemand.closesAt
    ? `On demand · ${formatOnDemandDay(event.onDemand, event.timeZone, style)}`
    : null;
}
