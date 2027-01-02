import { formatTimer } from "@paper-pairings/shared/timer-utils";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  cancelOutcomeNote,
  describeSession,
  lineCount,
  lineRules,
  missedCheckInText,
  mutationErrorMessage,
  placeInLine,
  seatStatus,
  useMyEntryOrder,
  useMyRegistration,
  useMySeat,
  useSeriesPage,
} from "@paper-pairings/core";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import type {
  EntryOrder,
  MissedCheckIn,
  MySeat,
  PlayerRegistration,
  PlayerTournamentEvent,
  SeriesPage,
} from "@paper-pairings/core";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { ui } from "@/components/player/controls";
import { Sessions } from "@/components/series-sessions";
import { useClientClock } from "@/lib/client-clock";
import { palette } from "@/lib/palette";
import { usePlayerConnection } from "@/lib/player-connection";
import { useAppAuth } from "@/lib/use-app-auth";

// The native twins of the web's components/on-demand: an on-demand event's line,
// the seats it gives out, and what happened to one.

type Series = NonNullable<PlayerTournamentEvent["series"]>;

function useLinePage({ publicCode, inviteCode }: Series): SeriesPage | null {
  const read = useSeriesPage(publicCode, inviteCode, useAppAuth());
  return read.state === "ready" ? read.page : null;
}

// How close the line is to its next session, and the viewer's place in it.
export function LineStatus({ series }: { series: Series }) {
  const line = useLinePage(series)?.line;
  if (!line) return null;
  return (
    <View style={ui.card}>
      <Text accessibilityLiveRegion="polite" style={styles.count}>
        {lineCount(line)}
      </Text>
      {line.place !== null && (
        <Text style={ui.text}>{placeInLine(line.place)}</Text>
      )}
      <Text style={ui.muted}>
        {lineRules(line, "Turn on push notifications so you don’t miss it.")}
      </Text>
    </View>
  );
}

export function LineSessions({
  series,
  closed,
}: {
  series: Series;
  closed: boolean;
}) {
  const router = useRouter();
  const now = useClientClock();
  const page = useLinePage(series);
  const rows = (page?.sessions ?? []).map((session) => ({
    session,
    ...describeSession(session, now, page?.suspended ?? false),
  }));
  const mine = rows.filter((row) => row.group === "mine");
  const open = (code: string) =>
    router.push({
      pathname: "/tournaments/[code]",
      params: {
        code,
        ...(series.inviteCode && { invite: series.inviteCode }),
      },
    });
  return (
    <>
      {closed && (
        <Text style={ui.muted}>
          This event no longer takes players. Sessions it already created carry
          on.
        </Text>
      )}
      <Sessions title="Your sessions" rows={mine} onOpen={open} />
      <Sessions
        title={mine.length > 0 ? "Other sessions" : "Sessions"}
        rows={rows.filter((row) => row.group !== "mine")}
        onOpen={open}
      />
    </>
  );
}

// The seat an on-demand event gave the viewer: check in, wait for the others, or
// go and play.
export function SeatCard({
  seat,
  here = false,
}: {
  seat: MySeat;
  // Shown on the session's own page, which needs no link to itself.
  here?: boolean;
}) {
  const router = useRouter();
  const { checkIn, name, publicCode } = seat;
  const playing = seat.lifecycle === "in_progress";
  const due = !!checkIn && !checkIn.done;
  const title = playing
    ? `You’re playing in ${name}`
    : `You have a seat in ${name}`;
  useEffect(() => {
    if (due)
      AccessibilityInfo.announceForAccessibility(
        `You have a seat in ${name}. Check in to keep it.`,
      );
  }, [due, name]);
  return (
    <View style={[ui.card, styles.seat]}>
      <Text accessibilityRole="header" style={ui.title}>
        {title}
      </Text>
      {due ? (
        <CheckIn seat={seat} by={checkIn.by} />
      ) : (
        !playing && (
          <Text accessibilityLiveRegion="polite" style={ui.text}>
            {seatStatus(seat)}
          </Text>
        )
      )}
      {!here && (
        <Button
          label={
            playing
              ? "Open my player view"
              : "Session details, or give up your seat"
          }
          variant={playing ? "primary" : "outline"}
          onPress={() =>
            router.push({
              pathname: "/tournaments/[code]",
              params: { code: publicCode },
            })
          }
        />
      )}
    </View>
  );
}

function CheckIn({ seat, by }: { seat: MySeat; by: number | undefined }) {
  const { subject } = usePlayerConnection();
  const write = useLivePlayerWrite(subject);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit() {
    setBusy(true);
    setError(undefined);
    try {
      await write(api.tournaments.player.checkInSelf, {
        tournamentId: seat.tournamentId,
      });
    } catch (cause) {
      setError(mutationErrorMessage(cause, "Could not check you in."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Text style={ui.text}>
        {by === undefined ? (
          "Check in to keep it."
        ) : (
          <>
            Check in within <Countdown by={by} /> or it goes to the next player
            in line.
          </>
        )}
      </Text>
      <Button label="Check in" busy={busy} onPress={() => void submit()} />
      {error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
    </>
  );
}

// On its own, so a tick renders nothing else.
function Countdown({ by }: { by: number }) {
  const now = useClientClock({ resolutionMs: 1000 });
  return (
    <Text style={styles.countdown}>{formatTimer(Math.max(by - now, 0))}</Text>
  );
}

// A session's own page before it starts, for a player with a seat in it.
export function SessionSeat({
  tournament,
}: {
  tournament: PlayerTournamentEvent["tournament"];
}) {
  const seat = useMySeat(tournament._id);
  const registration = useMyRegistration(tournament._id);
  const paid = (tournament.entryFeeCents ?? 0) > 0;
  const now = useClientClock({ round: "up", enabled: paid });
  const order = useMyEntryOrder(paid ? tournament._id : null, now);
  if (!seat || !registration) return null;
  return (
    <>
      <SeatCard seat={seat} here />
      <LeaveEntry
        key={registration.admissionRevision}
        label="Give up my seat"
        keep="Keep my seat"
        tournamentId={tournament._id}
        registration={registration}
        order={paid ? order : null}
      />
    </>
  );
}

// Leaves the line, or gives up a seat in a session that hasn't started. The
// server refuses if the money outcome shown here has since changed.
export function LeaveEntry({
  label,
  keep,
  tournamentId,
  registration,
  order,
}: {
  label: string;
  keep: string;
  tournamentId: PlayerTournamentEvent["tournament"]["_id"];
  registration: PlayerRegistration;
  // Undefined while it loads, null when nothing was paid.
  order: EntryOrder | null | undefined;
}) {
  const { subject } = usePlayerConnection();
  const write = useLivePlayerWrite(subject);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const outcome = order?.cancelOutcome;
  async function leave() {
    setBusy(true);
    setError(undefined);
    try {
      await write(api.tournaments.registrations.cancelMyRegistration, {
        tournamentId,
        expectedRevision: registration.admissionRevision,
        ...(order &&
          outcome && {
            expectedCancellation: { orderId: order.orderId, outcome },
          }),
      });
    } catch (cause) {
      setError(
        mutationErrorMessage(
          cause,
          "Could not do that. Check what happens to your payment and try again.",
        ),
      );
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={ui.stack}>
      {outcome && (
        <Text style={ui.muted}>
          {cancelOutcomeNote(
            outcome,
            "Cancelling refunds the entry cost only. Fees are not refunded on a repeat drop.",
          )}
        </Text>
      )}
      {confirming && (
        <Button
          label={keep}
          disabled={busy}
          onPress={() => setConfirming(false)}
        />
      )}
      <Button
        label={confirming ? `Confirm: ${label.toLowerCase()}` : label}
        variant="outline"
        busy={busy || order === undefined}
        onPress={() => (confirming ? void leave() : setConfirming(true))}
      />
      {error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

// Why the viewer's seat is gone. Stays until they join again.
export function MissedSeat({
  missed,
  canRejoin,
}: {
  missed: MissedCheckIn;
  canRejoin: boolean;
}) {
  return (
    <View style={ui.card}>
      <Text accessibilityRole="alert" style={ui.text}>
        {missedCheckInText(missed, canRejoin)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  count: {
    color: palette.foreground,
    fontSize: 19,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  seat: { borderWidth: 1, borderColor: palette.foreground },
  countdown: { fontWeight: "700", fontVariant: ["tabular-nums"] },
});
