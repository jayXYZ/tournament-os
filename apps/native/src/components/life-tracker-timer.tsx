import {
  myMatchTimeExtension,
  useMatchDuringReconnect,
  useMyCurrentMatch,
  useMyTournaments,
  usePlayerTournamentAccess,
} from "@paper-pairings/core";
import { useConvexConnectionState } from "convex/react";
import { useEffect, type ReactNode } from "react";

import { RoundTimerPill } from "@/components/round-timer-pill";
import { palette } from "@/lib/palette";
import { useAppAuth } from "@/lib/use-app-auth";

// From Home, find the first active seat with a timer. Opening from Match
// pins the timer to that event, even when registrations overlap.
export function ActiveEventTimer() {
  const { results, status, loadMore } = useMyTournaments({
    lifecycles: ["in_progress"],
  });
  const codes = results
    .filter(
      ({ registration }) =>
        registration.entryStatus === "confirmed" &&
        registration.participationStatus === "active",
    )
    .map(({ tournament }) => tournament.publicCode);
  // Only request the next page once every candidate on this page has
  // resolved without a clock. A page can also contain only inactive seats.
  const more =
    status === "CanLoadMore" ? <NextPage loadMore={loadMore} /> : null;
  return codes.length ? <EventTimer codes={codes}>{more}</EventTimer> : more;
}

function NextPage({ loadMore }: { loadMore: () => void }) {
  useEffect(() => {
    loadMore();
  }, [loadMore]);
  return null;
}

export function EventTimer({
  codes,
  children,
}: {
  codes: string[];
  children?: ReactNode;
}) {
  const access = usePlayerTournamentAccess(codes[0], useAppAuth());
  const event = access.state === "ready" ? access.event.tournament : null;
  // The match screen stays mounted under this tab. Pass the observation it
  // passes, so both share one subscription. It changes on a reconnect, and the
  // last match then holds the clock up until the fresh one loads.
  const { connectionCount } = useConvexConnectionState();
  const current = useMatchDuringReconnect(
    useMyCurrentMatch(
      event?.roundTimer ? event._id : null,
      Math.max(1, connectionCount),
    ),
    access.state === "ready" ? access.registration._id : null,
    connectionCount,
  );
  if (access.state === "loading") return null;
  if (!event?.roundTimer) {
    return codes.length > 1 ? (
      <EventTimer codes={codes.slice(1)}>{children}</EventTimer>
    ) : (
      children
    );
  }
  if (
    access.state !== "ready" ||
    !current ||
    current.myRegistrationId !== access.registration._id ||
    current.myRegistrationStatus !== "active"
  )
    return null;

  return (
    <RoundTimerPill
      timer={event.roundTimer}
      extension={myMatchTimeExtension(current)}
      style={{
        alignSelf: "center",
        backgroundColor: palette.background,
        borderRadius: 18,
        paddingHorizontal: 14,
        paddingVertical: 6,
      }}
      textStyle={{ fontSize: 19, textAlign: "center" }}
    />
  );
}
