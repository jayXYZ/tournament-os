import { useEffect, useState } from "react";
import type { MyCurrentMatch } from "./types";

// The live Player View is the sole foreground alert source. Foreground push
// must not raise another banner. A remount, access gap or reconnect establishes
// a baseline, never a backlog.
export function usePairingAlert(
  view: MyCurrentMatch | undefined,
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
  const [last, setLast] = useState({ registration, match });
  const [alert, setAlert] = useState<{ text: string; toast: boolean } | null>(
    null,
  );
  if (last.registration !== registration || last.match !== match) {
    setLast({ registration, match });
    if (assignment && last.registration === registration) {
      const seat = assignment.me.isBye
        ? "You have a bye"
        : `Table ${assignment.match.tableNumber}`;
      setAlert({
        text: `Round ${assignment.round.roundNumber} · ${seat}`,
        toast: !onMatch,
      });
    } else setAlert(null);
  } else if (alert && (!assignment || (alert.toast && onMatch))) setAlert(null);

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
    const timer = setTimeout(() => setAlert(null), 6000);
    return () => clearTimeout(timer);
  }, [alert, focused, hovered]);
  return { alert, setFocused, setHovered, dismiss: () => setAlert(null) };
}

// Keep an open score form mounted only through a reconnect for this seat.
// The alert must still consume the raw observation to establish a baseline.
// A different seat, an access gap or a resolved replacement clears the card.
export function useMatchDuringReconnect(
  view: MyCurrentMatch | undefined,
  registrationId: MyCurrentMatch["myRegistrationId"],
  connectionCount: number,
) {
  const current = view?.myRegistrationId === registrationId ? view : undefined;
  const [last, setLast] = useState({ connectionCount, current });
  if (
    view === undefined &&
    last.connectionCount !== connectionCount &&
    last.current?.myRegistrationId === registrationId
  )
    return last.current;
  if (last.connectionCount !== connectionCount || last.current !== current)
    setLast({ connectionCount, current });
  return current;
}
