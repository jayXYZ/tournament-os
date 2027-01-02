import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  formatOpening,
  hasOpenSeat,
  onDemandRegistration,
} from "@paper-pairings/shared/event-start";

import { useViewerAuthGate } from "./auth-readiness";
import type { AppAuthSnapshot } from "./auth-readiness";
import { unopened } from "./join-code";
import type { Unopened } from "./join-code";

export type SeriesPage = NonNullable<FunctionReturnType<typeof api.series.get>>;
export type SeriesSession = SeriesPage["sessions"][number];

// The page of a series (CONTEXT.md "Series"). A private one answers null
// until Convex has verified a viewer it admits, exactly as a join code does.
export function useSeriesPage(
  publicCode: string,
  inviteCode: string | undefined,
  appAuth: AppAuthSnapshot,
): Unopened | { state: "ready"; page: SeriesPage } {
  const gate = useViewerAuthGate(appAuth);
  const page = useQuery(api.series.get, { publicCode, inviteCode });
  return page ? { state: "ready", page } : unopened(page, gate);
}

export const suspendedSessions =
  "This event is suspended and takes no new entries. You can still withdraw from a session until it starts.";

// A session as one viewer sees it: theirs, one with room, or another. The
// note says what its lifecycle alone doesn't. `suspended` is the page's.
export function describeSession(
  session: SeriesSession,
  now: number,
  suspended: boolean,
): { group: "mine" | "open" | "other"; note: string | null } {
  const { entryStatus, lifecycle } = session;
  const live = lifecycle === "upcoming" || lifecycle === "in_progress";
  // Only the viewer's own sessions are listed. None takes players.
  if (live && suspended)
    return {
      group:
        entryStatus === "confirmed" ||
        entryStatus === "waitlisted" ||
        entryStatus === "pending"
          ? "mine"
          : "other",
      note: "Suspended",
    };
  if (live && session.canClaim)
    return { group: "mine", note: "A seat is saved for you" };
  if (live && entryStatus === "confirmed")
    return (session.participationStatus ?? "active") === "active"
      ? {
          group: "mine",
          note:
            lifecycle === "upcoming" && session.forming
              ? session.checkedIn
                ? "You’re checked in"
                : session.checkInBy !== undefined
                  ? "Check in now"
                  : "You have a seat"
              : "You’re registered",
        }
      : { group: "other", note: "You’re no longer playing" };
  if (live && entryStatus === "waitlisted")
    return { group: "mine", note: "On the waitlist" };
  if (live && entryStatus === "pending")
    return {
      group: "mine",
      note: session.awaitingReview ? "Application sent" : "Payment needed",
    };
  if (live && entryStatus === "rejected")
    return { group: "other", note: "Your registration was declined" };
  if (hasOpenSeat(session, session.registeredCount, now) && !session.queueBusy)
    return session.inviteOnly
      ? { group: "other", note: "Invitation only" }
      : { group: "open", note: null };
  if (lifecycle !== "upcoming") return { group: "other", note: null };
  if (session.forming) return { group: "other", note: "Checking in" };
  if (session.registration === "closed")
    return {
      group: "other",
      note: session.registrationOpensAt
        ? `Registration opens ${formatOpening(session.registrationOpensAt, session.timeZone)}`
        : "Registration closed",
    };
  const window = onDemandRegistration(session, now);
  if (window === "open" && session.automaticWaitlist && !session.inviteOnly)
    return {
      group: "open",
      note: session.registrationRequiresApproval
        ? "Applications open"
        : "Waitlist open",
    };
  return {
    group: "other",
    note:
      window === "early"
        ? "Not open yet"
        : window === "over"
          ? "Registration closed"
          : "Full",
  };
}
