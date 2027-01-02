import { useCallback, useEffect, useState } from "react";
import type { MyActiveMatch, MyCurrentMatch } from "./types";

export const ALERT_MS = 6000;

// The part of a Player View that alerts depend on. The website reads only this
// much for each event (getMyAlerts). The phone passes its whole Player View.
type AlertView = Pick<
  MyCurrentMatch,
  "myRegistrationId" | "myRegistrationStatus" | "alerts"
> & {
  tournament: Pick<MyCurrentMatch["tournament"], "lifecycle">;
} & (
    | {
        kind: "match";
        round: Pick<MyActiveMatch["round"], "roundNumber">;
        match: Pick<
          MyActiveMatch["match"],
          "_id" | "tableNumber" | "matchStatus" | "alertsRetired"
        >;
        me: Pick<MyActiveMatch["me"], "isBye">;
      }
    | { kind: Exclude<MyCurrentMatch["kind"], "match"> | "waiting" }
  );

// The live view is the sole foreground alert source. Foreground push must not
// raise another banner. A remount, access gap or reconnect establishes a
// baseline, never a backlog. The caller dismisses the alert after its time.
export function useLiveAlert(
  view: AlertView | undefined,
  active: boolean,
  onMatch: boolean,
) {
  const registration = active ? view?.myRegistrationId : undefined;
  const assignment =
    registration &&
    view?.kind === "match" &&
    view.tournament.lifecycle === "in_progress" &&
    view.myRegistrationStatus === "active" &&
    !view.match.alertsRetired &&
    (view.me.isBye ||
      (view.match.matchStatus === "upcoming" &&
        view.match.tableNumber !== null))
      ? view
      : null;
  // Keep the identity through a result or participation change. Restoring
  // eligibility on this same match is not another publication.
  const match = view?.kind === "match" ? view.match._id : undefined;
  const prefs = view?.alerts;
  const live = view?.tournament.lifecycle === "in_progress";
  const started = !!prefs?.clockStarted;
  const due = !!prefs?.reminder;
  const [last, setLast] = useState({ registration, match, live, started, due });
  const [alert, setAlert] = useState<{
    text: string;
    toast: boolean;
    kind: "tournament" | "round" | "reminder" | "pairing";
  } | null>(null);
  if (
    last.registration !== registration ||
    last.match !== match ||
    last.live !== live ||
    last.started !== started ||
    last.due !== due
  ) {
    setLast({ registration, match, live, started, due });
    const same = registration && registration === last.registration;
    const start =
      same &&
      live &&
      !last.live &&
      view?.myRegistrationStatus === "active" &&
      (prefs?.inApp.tournament ?? true);
    const fresh = same && assignment && assignment.match._id !== last.match;
    const pairing = fresh && (prefs?.inApp.pairing ?? true);
    const reminder =
      same && assignment && due && !last.due && prefs?.inApp.reminder;
    const clock =
      same && assignment && started && !last.started && prefs?.inApp.round;
    if ((pairing || start || reminder || clock) && !quietNow(prefs)) {
      const seat = assignment?.me.isBye
        ? "You have a bye"
        : `Table ${assignment?.match.tableNumber}`;
      const toast = !onMatch;
      if (pairing && assignment)
        setAlert({
          text: `${start ? "Tournament started. " : ""}Round ${assignment.round.roundNumber} · ${seat}`,
          toast,
          kind: "pairing",
        });
      else if (start)
        setAlert({
          text:
            view?.kind === "pairings_pending"
              ? "Tournament started. Waiting for pairings."
              : "Tournament started.",
          toast,
          kind: "tournament",
        });
      else if (reminder)
        setAlert({
          text: "Your match still needs a result.",
          toast: true,
          kind: "reminder",
        });
      else
        setAlert({
          text: "The round clock has started.",
          toast,
          kind: "round",
        });
    } else if (
      !same ||
      last.match !== match ||
      !live ||
      (alert?.kind === "reminder" && !due)
    )
      setAlert(null);
  } else if (
    alert &&
    (!registration ||
      !live ||
      prefs?.inApp[alert.kind] === false ||
      (alert.kind !== "tournament" && !assignment) ||
      (alert.kind !== "reminder" && alert.toast && onMatch))
  )
    setAlert(null);
  const dismiss = useCallback(() => setAlert(null), []);
  return { alert, dismiss };
}

// The same alert with its own six-second timer, for the phone's toast.
export function usePairingAlert(
  view: AlertView | undefined,
  active: boolean,
  onMatch: boolean,
) {
  const { alert, dismiss } = useLiveAlert(view, active, onMatch);
  // A timed dismissal must not remove the action while someone is using
  // it. Access loss, a result or a new assignment still takes precedence.
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  if (!alert?.toast) {
    if (focused) setFocused(false);
    if (hovered) setHovered(false);
  }
  useEffect(() => {
    if (!alert || focused || hovered) return;
    const timer = setTimeout(dismiss, ALERT_MS);
    return () => clearTimeout(timer);
  }, [alert, focused, hovered, dismiss]);
  return { alert, setFocused, setHovered, dismiss };
}

// Keep an open score form mounted only through a reconnect for this seat.
// The alert must still consume the raw observation to establish a baseline.
// A different seat, an access gap or a resolved replacement clears the card.
export function useMatchDuringReconnect(
  view: MyCurrentMatch | undefined,
  registrationId: MyCurrentMatch["myRegistrationId"],
  connectionCount: number,
  reconnecting = false,
) {
  const current = view?.myRegistrationId === registrationId ? view : undefined;
  const [last, setLast] = useState({ connectionCount, current });
  if (
    view === undefined &&
    (reconnecting || last.connectionCount !== connectionCount) &&
    last.current?.myRegistrationId === registrationId
  )
    return last.current;
  if (last.connectionCount !== connectionCount || last.current !== current)
    setLast({ connectionCount, current });
  return current;
}

// Check at the foreground transition only. A quiet alert is never replayed.
function quietNow(prefs: MyCurrentMatch["alerts"]) {
  if (!prefs?.quiet) return false;
  const { from, to } = prefs.quiet;
  try {
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone: prefs.zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
    return from < to
      ? local >= from && local < to
      : local >= from || local < to;
  } catch {
    return true;
  }
}
