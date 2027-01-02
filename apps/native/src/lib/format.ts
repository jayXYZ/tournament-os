import { onDemandStartLabel, type OnDemandHours } from "@paper-pairings/shared";

// Native twins of the web's formatters, so an event reads the same on both
// clients: formatCents mirrors apps/web/src/lib/money.ts and
// formatEventDate the web's formatTournamentDateLong
// (components/tournaments/tournament-display.tsx).

// The server counts a prior full cancellation refund even while pending.
export const repeatCancellationWarning =
  "If you pay and cancel again by the refund deadline, only the entry cost is refundable.";

export function formatCents(cents: number) {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

// When an event starts: its time, or the hours of one waiting to fill.
export function formatEventStart(event: {
  startDate: number;
  timeZone: string;
  onDemand?: OnDemandHours;
}) {
  return (
    onDemandStartLabel(event, "long") ??
    formatEventDate(event.startDate, event.timeZone)
  );
}

// Building a formatter is slow, and a list needs one for every card.
const eventDateFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatEventDate(timestamp: number, timeZone: string) {
  let formatter = eventDateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    eventDateFormatters.set(timeZone, formatter);
  }
  return `${formatter.format(timestamp)} (${timeZone})`;
}
