import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  describeDropConfirmation,
  displayPlayerName,
  formatGameScoreline,
  formatPercent,
  formatRecord,
  matchResultKindLabel,
  mutationErrorMessage,
  standingStatusLabel,
  useLatestStandings,
  useMyMatchHistory,
  type MyCurrentMatch,
  type StandingRow,
} from "@paper-pairings/core";
import { useDropSelf } from "@paper-pairings/core/player-writes";
import { memo, useState, type ReactNode } from "react";
import { FlatList, Modal, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { Action, listWindow, RetryBoundary, ui } from "./controls";

type EventProps = { tournamentId: Id<"tournaments"> };

const Ranking = memo(function Ranking({ row }: { row: StandingRow }) {
  const status = standingStatusLabel(row);
  return (
    <View
      accessible
      style={[
        ui.card,
        row.isMe && { borderWidth: 1, borderColor: palette.primary },
      ]}
    >
      <Text style={ui.text}>
        #{row.rank} · {displayPlayerName(row.name)}
        {row.isMe ? " (you)" : ""}
        {status ? " · " + status : ""}
      </Text>
      <Text style={ui.text}>
        {row.matchPoints} pts ·{" "}
        {formatRecord(row.matchWins, row.matchLosses, row.matchDraws)}
      </Text>
      <View style={ui.row}>
        <Text style={ui.muted}>
          OMW {formatPercent(row.opponentMatchWinPct)}
        </Text>
        <Text style={ui.muted}>GW {formatPercent(row.gameWinPct)}</Text>
        <Text style={ui.muted}>
          OGW {formatPercent(row.opponentGameWinPct)}
        </Text>
      </View>
    </View>
  );
});

const rankingKey = (row: StandingRow) => String(row.rank);
const renderRanking = ({ item }: { item: StandingRow }) => (
  <Ranking row={item} />
);

export function Standings({
  event,
}: {
  event: Parameters<typeof useLatestStandings>[0];
}) {
  const data = useLatestStandings(event);
  const [mine, setMine] = useState(false);
  if (!data)
    return (
      <Text accessibilityLiveRegion="polite" style={[ui.content, ui.muted]}>
        {data === undefined
          ? "Loading standings…"
          : "No standings yet. Check back when results are released."}
      </Text>
    );
  const me = data.rows.find((row) => row.isMe);
  const filtered = mine && me;
  return (
    <FlatList
      contentContainerStyle={ui.content}
      ListHeaderComponent={
        <View style={ui.stack}>
          <Text accessibilityRole="header" style={ui.title}>
            After round {data.roundNumber}
          </Text>
          <Text style={ui.muted}>
            {data.rows.length
              ? "Wins – losses – draws"
              : "No players hold a placement."}
          </Text>
          {me && (
            <Action
              label={filtered ? "Show all players" : "Find my row"}
              onPress={() => setMine(!mine)}
            />
          )}
        </View>
      }
      data={filtered ? [me] : data.rows}
      keyExtractor={rankingKey}
      renderItem={renderRanking}
      windowSize={listWindow}
    />
  );
}

export function History({
  round,
  reporting,
  tournamentId,
  current,
  dropReview,
  findAnother,
}: EventProps & {
  round?: number;
  reporting: boolean;
  current: MyCurrentMatch | undefined;
  // Shown here too, because this is where a player drops.
  findAnother?: ReactNode;
  dropReview: ReturnType<typeof useDropReview>;
}) {
  return (
    <ScrollView contentContainerStyle={ui.content}>
      <Text accessibilityRole="header" style={ui.title}>
        Match history
      </Text>
      <RetryBoundary message="Couldn’t load match history.">
        <MatchLog tournamentId={tournamentId} round={round} />
      </RetryBoundary>
      {current?.myRegistrationStatus === "dropped" && (
        <Text style={ui.muted}>
          You dropped from this event. Your results still count.
        </Text>
      )}
      {current?.myRegistrationStatus === "disqualified" && (
        <Text style={ui.muted}>
          You were disqualified from this event. Your finished matches stay on
          record.
        </Text>
      )}
      {findAnother}
      {/* A drop can concede this match. Wait for the live result or a
          refusal before the player can review that decision. */}
      {reporting ? (
        <Text accessibilityLiveRegion="polite" style={ui.muted}>
          Waiting for your match result before you can drop.
        </Text>
      ) : (
        current && (
          <Drop
            current={current}
            tournamentId={tournamentId}
            dropReview={dropReview}
          />
        )
      )}
    </ScrollView>
  );
}

function MatchLog({ tournamentId, round }: EventProps & { round?: number }) {
  const history = useMyMatchHistory(tournamentId);
  if (!history?.length)
    return (
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        {history === undefined
          ? "Loading history…"
          : "No released matches yet."}
      </Text>
    );
  const ordered =
    round === undefined
      ? history
      : [
          ...history.filter((e) => e.roundNumber === round),
          ...history.filter((e) => e.roundNumber !== round),
        ];
  return ordered.map((entry) => {
    const kind =
      entry.resultKind === "concession"
        ? entry.result === "win"
          ? "Opponent conceded"
          : "You conceded"
        : matchResultKindLabel(entry.resultKind);
    const score = formatGameScoreline(
      entry.myGameWins ?? 0,
      entry.myGameLosses ?? 0,
      entry.myGameDraws ?? 0,
      entry.result,
    );
    return (
      <View key={entry.roundNumber} accessible style={ui.card}>
        <Text style={ui.muted}>
          {entry.roundNumber === round ? "Selected · " : ""}
          {entry.roundName}
        </Text>
        <Text style={ui.text}>
          {entry.missedRound
            ? "Missed round"
            : entry.isBye
              ? "Bye"
              : displayPlayerName(entry.opponentName)}
        </Text>
        <Text style={ui.text}>
          {entry.result === "pending"
            ? "Unreported"
            : score === "Double loss"
              ? score
              : `${{ win: "Win", loss: "Loss", draw: "Draw" }[entry.result]} · ${score}${kind ? " · " + kind : ""}`}
        </Text>
      </View>
    );
  });
}

type Review =
  | { token: string; status: "confirming" | "pending" | "submitted" }
  | { token: string; status: "refused"; message: string };
export function useDropReview() {
  return useState<Review | null>(null);
}

// Keep the notice outside the token-keyed modal. A changed warning must
// never appear under a finger already aiming for Confirm.
function Drop({
  tournamentId,
  current,
  dropReview,
}: EventProps & {
  current: MyCurrentMatch;
  dropReview: ReturnType<typeof useDropReview>;
}) {
  const drop = useDropSelf();
  const [review, setReview] = dropReview;
  const token = current.dropToken;
  const busy = review?.status === "pending" || review?.status === "submitted";
  async function confirm() {
    if (review?.status !== "confirming" || review.token !== token) return;
    const attempt = { token: review.token, status: "pending" as const };
    setReview((active) => (active === review ? attempt : active));
    try {
      await drop({ tournamentId, expectedDropToken: attempt.token });
      setReview((active) =>
        active === attempt ? { ...attempt, status: "submitted" } : active,
      );
    } catch (cause) {
      const message = mutationErrorMessage(
        cause,
        "Could not drop from this event.",
      );
      setReview((active) =>
        active === attempt
          ? { token: attempt.token, status: "refused", message }
          : active,
      );
    }
  }
  if (
    current.myRegistrationStatus === "dropped" ||
    current.myRegistrationStatus === "disqualified"
  )
    return null;
  return (
    <View style={ui.stack}>
      {review?.status === "refused" && review.token === token && (
        <Text accessibilityRole="alert" style={ui.error}>
          {review.message}
        </Text>
      )}
      {token && (
        <Action
          danger
          disabled={busy}
          label={busy ? "Dropping…" : "Drop from event"}
          onPress={() => {
            setReview({ token, status: "confirming" });
          }}
        />
      )}
      <Modal
        key={token}
        visible={
          (review?.status === "confirming" || review?.status === "pending") &&
          review.token === token
        }
        animationType="fade"
        onRequestClose={() => {
          if (!busy) setReview(null);
        }}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }}>
          <ScrollView
            contentContainerStyle={[
              ui.content,
              { flexGrow: 1, justifyContent: "center" },
            ]}
          >
            <Text accessibilityRole="header" style={ui.title}>
              Drop from event?
            </Text>
            <Text style={ui.text}>{describeDropConfirmation(current)}</Text>
            <Action
              primary
              label="Stay in"
              disabled={busy}
              onPress={() => setReview(null)}
            />
            <Action
              danger
              label={busy ? "Dropping…" : "Confirm drop"}
              disabled={busy}
              onPress={confirm}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}
