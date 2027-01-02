import {
  EventBoundary,
  EventMessage,
  BackToTournaments,
} from "@/components/event-recovery";
import { EventAccess } from "@/components/event-access";
import { usePlayerConnection } from "@/lib/player-connection";
import { ConnectionStatus } from "@/components/connection-status";
import { RegistrationPrivacy } from "@/components/registration-fields";
import { formatVenue } from "@paper-pairings/shared";
import { formatEventStart } from "@/lib/format";
import { observePlayerView } from "@/lib/foreground";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import { useConvexConnectionState } from "convex/react";
import { useAuth } from "@clerk/expo";
import {
  decklistSharingLabel,
  scheduleWarningText,
  describeCurrentMatch,
  myMatchTimeExtension,
  opponentDecklistLink,
  reportAction,
  useMatchDuringReconnect,
  useMyCurrentMatch,
  usePairingAlert,
} from "@paper-pairings/core";
import type {
  PlayerTournamentAccess,
  CurrentMatchDescription,
  OpponentDecklistLink,
  PlayerTournamentEvent,
} from "@paper-pairings/core";
import { useLocalSearchParams, useNavigation, useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  ActivityIndicator,
  Keyboard,
  Pressable,
  useWindowDimensions,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  PublicDecklists,
  OpponentDecklist,
} from "@/components/public-decklists";
import { Badge } from "@/components/badge";
import { DraftTableDiagram } from "@/components/draft-table-diagram";
import { JoinEventView } from "@/components/join-event-view";
import { SessionSeat } from "@/components/on-demand";
import { SeriesLink } from "@/components/series-link";
import {
  ReportResultScoreboard,
  scoreKey,
  useScoreEntry,
} from "@/components/report-result-scoreboard";
import { RoundTimerPill } from "@/components/round-timer-pill";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerShell } from "@/components/unverified-viewer-shell";
import { palette } from "@/lib/palette";
import { usePublishTabTournament } from "@/lib/tab-tournament";
import { useAppAuth } from "@/lib/use-app-auth";
import { RetryBoundary, ui } from "@/components/player/controls";
import { Standings, History, useDropReview } from "@/components/player/results";
import { Deck } from "@/components/player/deck";

export default function TournamentScreen() {
  const { code, invite, decklist } = useLocalSearchParams<{
    code: string;
    invite?: string;
    decklist?: string;
  }>();
  const { userId } = useAuth();
  const { scope } = usePlayerConnection();
  if (!scope)
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  return (
    <EventBoundary
      message="Couldn’t load this tournament. Check your connection and try again."
      key={JSON.stringify([scope, userId, code, invite])}
    >
      <EventScreen
        code={code}
        inviteCode={typeof invite === "string" ? invite : undefined}
        decklist={typeof decklist === "string" ? decklist : undefined}
      />
    </EventBoundary>
  );
}

type Focus = { expectedMatch?: Id<"tournamentMatches">; round?: number };
type EventLinks = { decklist?: string; inviteCode?: string };
export function EventScreen({
  code,
  ...props
}: Focus & EventLinks & { code: string }) {
  return (
    <EventAccess code={code ?? ""} inviteCode={props.inviteCode}>
      {(access) => <EventBody {...props} access={access} />}
    </EventAccess>
  );
}

function EventBody({
  access,
  inviteCode,
  decklist,
  ...focus
}: Focus & EventLinks & { access: PlayerTournamentAccess }) {
  const { live } = usePlayerConnection();
  const appAuth = useAppAuth();

  // Neither is ever played: one only collects entries, the other is the line of
  // an on-demand event, whose sessions are events of their own.
  const played =
    access.state === "ready" &&
    access.event.tournament.format !== "registration only" &&
    !access.event.tournament.onDemand;
  usePublishTabTournament(
    played ? access.event.tournament.publicCode : undefined,
  );

  // Update the header title once the event resolves. Done via setOptions
  // (not a <Stack.Screen> rendered inside the route) — rendering a navigator
  // child mid-stack corrupts react-native-screens, causing duplicate screens,
  // broken back navigation, and white seams during transitions.
  const navigation = useNavigation();
  const tournamentName =
    !live || access.state === "notFound" || access.event === null
      ? undefined
      : access.event.tournament.name;
  useEffect(() => {
    navigation.setOptions({ title: tournamentName ?? "Tournament" });
    return () => navigation.setOptions({ title: "Tournament" });
  }, [navigation, tournamentName]);

  if (
    !live &&
    access.state !== "ready" &&
    !(
      access.state === "notRegistered" &&
      access.event.tournament.registrationFields
    )
  )
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  if (access.state === "loading") {
    return (
      <EventMessage>
        <ActivityIndicator color={palette.mutedForeground} />
        <Text accessibilityLiveRegion="polite" style={ui.muted}>
          Checking tournament access…
        </Text>
      </EventMessage>
    );
  }

  if (access.state === "notFound") {
    // Keep the link mounted through sign-in. Missing and private events
    // share a prompt until the server verifies access.
    return (
      <EventMessage>
        {!appAuth.user ? (
          <>
            <Text accessibilityRole="header" style={ui.title}>
              {decklist
                ? "Sign in to check this decklist"
                : "Sign in to view this event"}
            </Text>
            <Text style={ui.muted}>This event may be private.</Text>
            <SignInButton />
          </>
        ) : (
          <Text accessibilityRole="alert" style={ui.text}>
            Tournament not found. Check which account you’re using or ask the
            organizer for a new link.
          </Text>
        )}
      </EventMessage>
    );
  }

  // Signed out (a deep link can land here without a session).
  if (access.state === "signedOut") {
    if (
      access.event.tournament.format === "registration only" ||
      access.event.publication.decklists?.canView ||
      // Chosen from a series' list, which anyone can read before signing in.
      access.event.tournament.lifecycle === "upcoming"
    ) {
      return (
        <JoinEventView
          event={access.event}
          signedIn={false}
          registration={null}
          inviteCode={inviteCode}
          decklist={decklist}
        />
      );
    }
    return (
      <EventMessage>
        <Text accessibilityRole="header" style={ui.title}>
          Sign in to view this event
        </Text>
        <Text style={ui.muted}>
          Sign in to see your pairings and standings for this tournament.
        </Text>
        <SignInButton />
      </EventMessage>
    );
  }

  // Clerk has a user Convex could not verify (see ViewerAuthGate): offer a
  // handshake restart and sign-out, not the sign-in sheet.
  if (access.state === "unverified") {
    return <UnverifiedViewerShell />;
  }

  // The join panel keeps any invite from a direct event link. A confirmed
  // registration moves the access ladder to ready and opens Player View.
  if (!played) {
    return (
      <JoinEventView
        event={access.event}
        signedIn
        inviteCode={inviteCode}
        decklist={decklist}
        registration={access.registration}
      />
    );
  }

  return (
    <TournamentContent
      {...focus}
      key={access.registration._id}
      decklist={decklist}
      inviteCode={inviteCode}
      hasDeckRecord={!!access.registration.decklistRevision}
      registrationId={access.registration._id}
      event={access.event}
    />
  );
}

// Mounted only in the `ready` access state, so the player subscriptions
// exist only while the viewer holds a confirmed registration — the player
// queries reject anything less (the server's requireRegisteredPlayer).
type Tab = "Match" | "Standings" | "History" | "Deck";

function TournamentContent({
  round,
  expectedMatch,
  decklist,
  inviteCode,
  hasDeckRecord,
  event,
  registrationId,
}: Focus &
  EventLinks & {
    hasDeckRecord: boolean;
    event: PlayerTournamentEvent;
    registrationId: Id<"tournamentRegistrations">;
  }) {
  const { live } = usePlayerConnection();
  // False behind another native tab, where this screen stays mounted.
  const focused = useIsFocused();
  const tournamentId = event.tournament._id;
  // Query retries and tab changes may unmount the action surfaces. Keep
  // drafts and in-flight decisions until this registration is replaced.
  const entry = useScoreEntry();
  const dropReview = useDropReview();
  const [tab, setTab] = useState<Tab>(
    round !== undefined ? "History" : "Match",
  );
  const [visitedDeck, setVisitedDeck] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const { fontScale, width } = useWindowDimensions();
  const collects = event.tournament.decklistRequired;
  const tabs: Tab[] = ["Match", "Standings", "History"];
  if (collects || hasDeckRecord || visitedDeck) tabs.push("Deck");

  // Remeasure native labels after a live type change. Let wider labels
  // claim more room before wrapping, keeping the active panel mounted.
  const tabBar = (
    <View
      key={fontScale}
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        paddingHorizontal: 8,
        gap: 4,
      }}
    >
      {tabs.map((name) => (
        <Pressable
          key={name}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === name }}
          onPress={() => {
            Keyboard.dismiss();
            if (name === "Deck") setVisitedDeck(true);
            setTab(name);
          }}
          style={[
            ui.button,
            {
              paddingHorizontal: 3,
              flexGrow: 1,
              flexBasis: width / fontScale < 375 ? "45%" : "auto",
            },
            tab === name && ui.selected,
          ]}
        >
          <Text style={[ui.buttonText, tab === name && ui.selectedText]}>
            {name}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  const panels = (
    <View style={ui.fill}>
      <RetryBoundary
        scrollable
        onFailure={() =>
          dropReview[1]((review) =>
            review?.status === "confirming" ? null : review,
          )
        }
        message="Couldn’t load your pairing. Check it before reporting or dropping."
        hideFallback={tab !== "Match" && tab !== "History"}
      >
        <Play
          round={round}
          expectedMatch={expectedMatch}
          entry={entry}
          dropReview={dropReview}
          event={event}
          registrationId={registrationId}
          tab={tab}
          focused={focused}
          open={() => {
            Keyboard.dismiss();
            setTab("Match");
          }}
        />
      </RetryBoundary>
      {live && focused && tab === "Standings" && (
        <RetryBoundary scrollable message="Couldn’t load standings.">
          <Standings event={event} />
        </RetryBoundary>
      )}
      {/* A draft lives only in this panel, along with the last saved version
          that it needs offline. Without one, leaving the tab ends its reads. */}
      {((focused && tab === "Deck") || drafting) && (
        <View style={tab === "Deck" ? ui.fill : styles.hidden}>
          <Deck
            tournamentId={tournamentId}
            registrationId={registrationId}
            collects={collects}
            onDraft={setDrafting}
            sharing={
              event.publication.decklists &&
              decklistSharingLabel(
                event.publication.decklists,
                event.tournament.lifecycle,
              )
            }
          />
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
      {!live && <ConnectionStatus />}
      {event.suspended &&
        (event.tournament.lifecycle === "in_progress" ||
          event.tournament.lifecycle === "upcoming") && (
          <Text style={[ui.muted, { padding: 8 }]}>
            {event.tournament.lifecycle === "in_progress"
              ? "This event is suspended. Results cannot be reported."
              : "This event is suspended. To withdraw before it starts, open it on the web."}
          </Text>
        )}
      {tabBar}
      {live && (event.publication.decklists?.canView || decklist) && (
        <View style={{ paddingHorizontal: 8, paddingTop: 4 }}>
          <PublicDecklists
            canView={!!event.publication.decklists?.canView}
            publicCode={event.tournament.publicCode}
            inviteCode={inviteCode}
            code={decklist}
          />
        </View>
      )}
      {panels}
    </SafeAreaView>
  );
}

function PairingAlert({
  current,
  connected,
  focused,
  tab,
  open,
}: {
  current: ReturnType<typeof useMyCurrentMatch>;
  connected: boolean;
  focused: boolean;
  tab: Tab;
  open: () => void;
}) {
  const [active, setActive] = useState(
    () => AppState.currentState === "active",
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (current && connected && focused && active)
      return observePlayerView(current);
  }, [current, connected, focused, active]);
  const { alert, setFocused, setHovered, dismiss } = usePairingAlert(
    current,
    connected && focused && active,
    tab === "Match",
  );
  useEffect(() => {
    if (alert) AccessibilityInfo.announceForAccessibility(alert.text);
  }, [alert]);
  if (!alert?.toast) return null;
  return (
    <View style={styles.pairingToast}>
      <Text style={styles.pairingText}>{alert.text}</Text>
      <Pressable
        accessibilityRole="button"
        style={ui.button}
        onPress={() => {
          dismiss();
          open();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
      >
        <Text style={ui.buttonText}>View match</Text>
      </Pressable>
    </View>
  );
}

function Play({
  round,
  expectedMatch,
  open,
  entry,
  dropReview,
  event,
  registrationId,
  tab,
  focused,
}: Focus & {
  event: PlayerTournamentEvent;
  registrationId: Id<"tournamentRegistrations">;
  tab: Tab;
  focused: boolean;
  open: () => void;
  entry: ReturnType<typeof useScoreEntry>;
  dropReview: ReturnType<typeof useDropReview>;
}) {
  const { live, rechecking } = usePlayerConnection();
  const tournamentId = event.tournament._id;
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState();
  const view = useMyCurrentMatch(tournamentId, Math.max(1, connectionCount));
  const warning = scheduleWarningText(event.convention);
  const current = useMatchDuringReconnect(
    view,
    registrationId,
    connectionCount,
    !live,
  );
  const [score, setScore] = entry;
  const [review, setReview] = dropReview;
  const changedSeat = view && view.myRegistrationId !== registrationId;
  const changedPairing =
    expectedMatch &&
    view &&
    (view.kind !== "match" || view.match._id !== expectedMatch);
  useEffect(() => {
    if (
      !live ||
      !isWebSocketConnected ||
      !view ||
      changedSeat ||
      changedPairing
    ) {
      if (review?.status === "confirming") setReview(null);
      return;
    }
    if (!current) return;
    const action = reportAction(current);
    if (score && (!action || score.key !== scoreKey(action))) {
      setScore(null);
    }
    if (review && review.token !== current.dropToken) {
      setReview(
        review.status === "refused" ||
          !current.dropToken ||
          current.myRegistrationStatus === "dropped"
          ? null
          : {
              token: current.dropToken,
              status: "refused",
              message:
                "Your event changed. Review your current status before dropping.",
            },
      );
    }
  }, [
    current,
    score,
    setScore,
    review,
    setReview,
    live,
    isWebSocketConnected,
    view,
    changedSeat,
    changedPairing,
  ]);
  if (!live || !isWebSocketConnected) {
    // Never carry opponent names, results, timers or access links across a gap.
    return tab === "Match" &&
      current?.kind === "match" &&
      (!expectedMatch || current.match._id === expectedMatch) &&
      current.myRegistrationStatus === "active" &&
      current.match.matchStatus === "upcoming" &&
      current.match.tableNumber != null ? (
      <Text style={[ui.content, ui.muted]}>
        Last seen · {current.round.roundName} · Table{" "}
        {current.match.tableNumber}. Check again before playing.
      </Text>
    ) : null;
  }
  if (changedSeat || changedPairing || (expectedMatch && !view)) {
    if (tab !== "Match" && tab !== "History") return null;
    // An obsolete notification doesn't revoke access to the match log.
    // Keep drop actions unavailable until the player reopens the event.
    if (tab === "History" && !changedSeat && view)
      return focused ? (
        <History
          round={round}
          reporting={!!score?.busy}
          dropReview={dropReview}
          tournamentId={tournamentId}
          current={undefined}
        />
      ) : null;
    if (!view)
      return (
        <Text accessibilityLiveRegion="polite" style={[ui.content, ui.muted]}>
          Checking this pairing…
        </Text>
      );
    return (
      <ScrollView contentContainerStyle={ui.content}>
        <Text accessibilityRole="alert" style={ui.text}>
          {changedSeat
            ? "Your registration changed. Reopen the tournament to check your seat."
            : "This pairing is no longer available. Reopen the tournament to check your current pairing."}
        </Text>
        <BackToTournaments />
      </ScrollView>
    );
  }
  return (
    <>
      <PairingAlert
        current={view}
        // What changed while the app was in the background is a baseline.
        connected={isWebSocketConnected && !rechecking}
        focused={focused}
        tab={tab}
        open={open}
      />
      <View
        style={tab === "Match" || tab === "History" ? ui.fill : styles.hidden}
      >
        <View style={tab === "Match" ? ui.fill : styles.hidden}>
          <ScrollView contentContainerStyle={styles.content}>
            {event.tournament.lifecycle === "upcoming" && (
              <View>
                <Text style={ui.muted}>
                  Starts · {formatEventStart(event.tournament)}
                </Text>
                {event.tournament.venue && (
                  <Text style={ui.muted}>
                    {formatVenue(event.tournament.venue)}
                  </Text>
                )}
              </View>
            )}
            {view && tab === "Match" && warning && (
              <Text
                accessibilityLiveRegion="polite"
                style={styles.cardSubtitle}
              >
                {warning}
              </Text>
            )}
            {view && tab === "Match" && event.tournament.registrationFields && (
              <RegistrationPrivacy
                key={registrationId}
                registrationId={registrationId}
              />
            )}
            <RoundTimerPill
              timer={view === undefined ? null : event.tournament.roundTimer}
              extension={myMatchTimeExtension(current)}
              visible={focused && tab === "Match"}
            />
            {view?.myRegistrationStatus === "dropped" && (
              <Text style={ui.muted}>You dropped from this event.</Text>
            )}
            {view?.myRegistrationStatus === "disqualified" &&
              (view.kind === "match" ||
                view.tournament.lifecycle === "completed" ||
                view.tournament.lifecycle === "cancelled") && (
                <Text style={ui.muted}>
                  You were disqualified from this event.
                </Text>
              )}
            {!view && current && (
              <Text accessibilityLiveRegion="polite" style={ui.text}>
                Refreshing pairing. Previous score entry only.
              </Text>
            )}
            {event.tournament.forming ? (
              view &&
              tab === "Match" && <SessionSeat tournament={event.tournament} />
            ) : review?.status === "pending" ||
              review?.status === "submitted" ? (
              <Text accessibilityLiveRegion="polite" style={ui.muted}>
                Dropping from event…
              </Text>
            ) : (
              <CurrentMatch
                entry={entry}
                refreshing={!view}
                visible={!!view && tab === "Match"}
                decklist={opponentDecklistLink(
                  view,
                  isWebSocketConnected && tab === "Match",
                )}
                current={
                  view ??
                  (current && reportAction(current) ? current : undefined)
                }
                tournamentId={tournamentId}
                registrationId={registrationId}
              />
            )}
            {/* A player who drops or is eliminated can enter another session
                while this one is still being played. */}
            {event.series &&
              (view?.myRegistrationStatus === "dropped" ||
                view?.myRegistrationStatus === "eliminated" ||
                event.tournament.lifecycle === "completed") && (
                <SeriesLink
                  code={event.series.inviteCode ?? event.series.publicCode}
                  label="Find another session"
                />
              )}
          </ScrollView>
        </View>
        {focused && tab === "History" && (
          <History
            round={round}
            reporting={!!score?.busy}
            dropReview={dropReview}
            tournamentId={tournamentId}
            current={view}
          />
        )}
      </View>
    </>
  );
}

// Renders the shared Player View description (see @paper-pairings/core
// player-view.ts) — state branching and copy live in the presenter, this
// component owns only the native styling. While the viewer's match is
// reportable the scoreboard takes the card's place: the current round is the
// report surface, as in the web player controller's design direction. Once
// the result lands the query flips to completed and the card returns with
// the scoreline and its provenance badge.
function CurrentMatch({
  decklist,
  entry,
  visible,
  refreshing,
  current,
  tournamentId,
  registrationId,
}: {
  tournamentId: Id<"tournaments">;
  registrationId: Id<"tournamentRegistrations">;
  entry: ReturnType<typeof useScoreEntry>;
  visible: boolean;
  refreshing: boolean;
  decklist?: OpponentDecklistLink;
  current: ReturnType<typeof useMyCurrentMatch>;
}) {
  const description = describeCurrentMatch(current);

  if (description.kind === "loading") {
    return <Text style={styles.muted}>Loading…</Text>;
  }

  // The presenter carries the report action on the card itself, so the
  // availability rule lives in one place.
  if (description.kind === "card" && description.action) {
    const { action } = description;
    return (
      // Keyed so a re-pair or structure change mid-entry remounts the
      // scoreboard: stepper counts entered for one match must never be
      // submitted against another, or past a new best-of ceiling.
      <ReportResultScoreboard
        key={scoreKey(action)}
        entry={entry}
        visible={visible}
        action={refreshing ? { ...action, opponentName: "Opponent" } : action}
        tournamentId={tournamentId}
        registrationId={registrationId}
        label={refreshing ? "Previous score entry" : description.label}
        title={refreshing ? "Checking access…" : description.title}
        subtitle={refreshing ? null : description.subtitle}
        opponentAction={
          decklist && <OpponentDecklist key={decklist.token} link={decklist} />
        }
        body={refreshing ? null : description.body}
      />
    );
  }

  if (description.kind === "status") {
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{description.title}</Text>
        <Text style={styles.muted}>{description.body}</Text>
      </View>
    );
  }

  if (description.kind === "draft") {
    return (
      <View style={styles.card}>
        <Text style={styles.cardLabel}>{description.label}</Text>
        <Text style={styles.cardTitle}>{description.title}</Text>
        {description.subtitle ? (
          <Text style={styles.cardSubtitle}>{description.subtitle}</Text>
        ) : null}
        <Text style={styles.muted}>{description.body}</Text>
        <DraftTableDiagram table={description.table} />
      </View>
    );
  }

  return <DescriptionCard description={description} />;
}

function DescriptionCard({
  description,
}: {
  description: Extract<CurrentMatchDescription, { kind: "card" }>;
}) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>{description.label}</Text>
      <Text style={styles.cardTitle}>{description.title}</Text>
      {description.subtitle ? (
        <Text style={styles.cardSubtitle}>{description.subtitle}</Text>
      ) : null}
      {description.body ? (
        <Text style={styles.muted}>{description.body}</Text>
      ) : null}
      {description.scoreline ? (
        <View style={styles.resultRow}>
          <Text style={styles.scoreline}>{description.scoreline}</Text>
          {description.badge ? (
            <Badge tone={description.badge.tone}>
              {description.badge.label}
            </Badge>
          ) : null}
        </View>
      ) : null}
      {description.note ? (
        <Text style={styles.muted}>{description.note}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pairingToast: {
    position: "absolute",
    top: 12,
    left: 16,
    right: 16,
    zIndex: 10,
    elevation: 6,
    padding: 12,
    backgroundColor: palette.card,
    borderColor: palette.border,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  pairingText: {
    color: palette.foreground,
    fontWeight: "600",
    fontSize: 16,
    flexGrow: 1,
    flexShrink: 1,
  },
  hidden: { display: "none" },
  container: { flex: 1, backgroundColor: palette.background },
  content: { padding: 20, gap: 12 },
  muted: { color: palette.mutedForeground, fontSize: 15 },
  card: {
    backgroundColor: palette.card,
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  // The card eyebrow; web renders it as CardDescription (muted text).
  cardLabel: {
    color: palette.mutedForeground,
    fontSize: 13,
    fontWeight: "600",
  },
  cardTitle: { color: palette.foreground, fontSize: 20, fontWeight: "700" },
  cardSubtitle: { color: palette.mutedForeground, fontSize: 16 },
  resultRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  scoreline: { color: palette.foreground, fontSize: 17, fontWeight: "600" },
});
